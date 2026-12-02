import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { CodexAppServerBridge } from "../codex/client.js";
import { createDuoTeamServer } from "../index.js";
import { TeamLedger, type TaskStatus } from "../ledger/store.js";
import { mergeWorktree } from "../ledger/worktree.js";

// 文件信号控制故障顺序，JSONL 记录子进程实际收到的 RPC 及审批回复。
const mockCodex = String.raw`
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const dir = process.argv[2];
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const turns = new Map();
const gates = new Map();
let seq = 0;
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const log = (entry) => fs.appendFileSync(path.join(dir, "rpc.jsonl"), JSON.stringify(entry) + "\n");
const reply = (id, result = {}) => send({ id, result });
const notify = (method, params) => send({ method, params });
const complete = (threadId, status) => notify("turn/completed", {
  threadId, turn: { ...turns.get(threadId), status, ...(status === "failed" && { error: "injected early failure" }) },
});
function consume(file) {
  const target = path.join(dir, file);
  if (!fs.existsSync(target)) return;
  const value = fs.readFileSync(target, "utf8");
  fs.unlinkSync(target);
  return value;
}
function gate(threadId, action, callback) {
  gates.set(threadId + "." + action, callback);
}

setInterval(() => {
  for (const [key, callback] of gates) {
    if (consume(key) === undefined) continue;
    gates.delete(key);
    callback();
  }
}, 5);
rl.on("close", () => process.exit(0));
rl.on("line", (line) => {
  const { id, method, params, result } = JSON.parse(line);
  const threadId = method === "thread/start" ? "thread-" + process.pid + "-" + (++seq) : params?.threadId;
  const approvalReply = typeof id === "string" && id.startsWith("approval-");
  if (method || approvalReply) log({ method: method ?? "approval/reply", threadId, id, result, pid: process.pid });

  switch (method) {
    case "initialize":
      return reply(id, { userAgent: "chaos-mock/1.0" });
    case "account/read":
      return reply(id, { account: { type: "chatgpt", planType: "pro" } });
    case "account/rateLimits/read": {
      const exhausted = fs.existsSync(path.join(dir, "exhausted"));
      return reply(id, { ordinaryUsageAllowed: !exhausted, rateLimits: { primary: { usedPercent: exhausted ? 100 : 15, windowDurationMins: 300 } } });
    }
    case "model/list":
      return reply(id, { data: [] });
    case "thread/start": {
      const mode = consume("next-fault");
      const start = () => reply(id, { thread: { id: threadId }, cwd: params.cwd });
      turns.set(threadId, { id: "turn-" + threadId, mode });
      return mode === "hold-thread-start" ? gate(threadId, "reply", start) : start();
    }
    case "turn/start": {
      const { id: turnId, mode } = turns.get(threadId);
      const start = () => reply(id, { turn: { id: turnId, status: "inProgress" } });
      if (mode === "timeout") return;
      if (mode === "rate-limit") return send({ id, error: { code: 429, message: "429 rate limit exceeded" } });
      if (mode === "fail-before-reply") {
        gate(threadId, "reply", start);
        gate(threadId, "replay-failure", () => complete(threadId, "failed"));
        return complete(threadId, "failed");
      }
      gate(threadId, "complete", () => complete(threadId, "completed"));
      gate(threadId, "kill", () => process.kill(process.pid, "SIGKILL"));
      gate(threadId, "approval", () => send({
        id: "approval-" + threadId,
        method: "item/commandExecution/requestApproval",
        params: { threadId, turnId, itemId: "command-" + threadId, command: "echo test" },
      }));
      return start();
    }
    case "turn/interrupt":
      // 先发通知，检验人工中断标记是否在 RPC 往返之前生效。
      complete(threadId, "interrupted");
      return reply(id);
    default:
      if (method && id !== undefined) throw new Error("Unexpected RPC: " + method);
  }
});
`;

type Trace = { method: string; threadId?: string; id?: string; pid: number; result?: { decision: string } };
type Dispatch = {
  dispatched: Array<{ taskId: string; threadId: string; claimToken: string }>;
  failed: string[];
  quotaExhausted?: boolean;
};

function fixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "duo-chaos-"));
  const dataDir = path.join(dir, "data");
  const rootPath = path.join(dir, "workspace");
  const script = path.join(dir, "codex.mjs");
  const traceFile = path.join(dir, "rpc.jsonl");
  const cleanup: Array<() => void | Promise<void>> = [];
  t.after(async () => {
    try {
      for (const close of cleanup.reverse()) await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  fs.mkdirSync(rootPath);
  fs.writeFileSync(script, mockCodex);
  fs.writeFileSync(traceFile, "");
  return {
    dir, dataDir, rootPath, cleanup,
    args: [script, dir],
    flag: (key: string, value = "") => fs.writeFileSync(path.join(dir, key), value),
    trace: (method: string): Trace[] => fs.readFileSync(traceFile, "utf8").trim().split("\n")
      .filter(Boolean).map((line) => JSON.parse(line) as Trace).filter((entry) => entry.method === method),
  };
}

type Fixture = ReturnType<typeof fixture>;

async function openServer(f: Fixture, options: { rpcTimeoutMs?: number; approvalTimeoutMs?: number } = {}) {
  const bridge = new CodexAppServerBridge({
    command: process.execPath,
    args: f.args,
    rpcTimeoutMs: options.rpcTimeoutMs ?? 5000,
    env: { DUO_TEAM_APPROVAL_TIMEOUT_MS: String(options.approvalTimeoutMs ?? 600_000) },
  });
  const { server, ledger } = createDuoTeamServer({ dataDir: f.dataDir, bridge });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "chaos-suite", version: "1.0.0" });
  f.cleanup.push(() => ledger.close(), () => bridge.close(), () => server.close(), () => client.close());
  await server.connect(st);
  await client.connect(ct);
  const project = ledger.ensureProject(f.rootPath).id;
  return { client, bridge, ledger, project };
}

async function call<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  assert.ok(result.structuredContent, name);
  return result.structuredContent as T;
}

function dispatch({ client, project }: { client: Client; project: string }) {
  return call<Dispatch>(client, "team_auto_dispatch", { project, limit: 1, useWorktreeForGit: false });
}

async function dispatchOne(server: Pick<ServerFixture, "client" | "project">, taskId: string) {
  const result = await dispatch(server);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.dispatched.map((run) => run.taskId), [taskId]);
  return result.dispatched[0];
}

type ServerFixture = Awaited<ReturnType<typeof openServer>>;

function taskState({ ledger, project }: Pick<ServerFixture, "ledger" | "project">, id: string,
  status: TaskStatus, claimToken: string | null, reworkCount: number) {
  const task = ledger.getTask(project, id);
  assert.ok(task, id);
  assert.deepEqual({ status: task.status, claimToken: task.claimToken, reworkCount: task.reworkCount },
    { status, claimToken, reworkCount }, id);
  if (claimToken === null) {
    assert.equal(task.claimedBy, null);
    assert.equal(task.leaseExpiresAt, null);
  }
  return task;
}

async function until<T>(read: () => T | undefined, description: string): Promise<T> {
  const deadline = performance.now() + 5000;
  do {
    const value = read();
    if (value !== undefined) return value;
    await delay(5);
  } while (performance.now() < deadline);
  assert.fail("等待超时：" + description);
}

function trackDispatch<T>(f: Fixture, pending: Promise<T>): Promise<T> {
  const settle = pending.then(() => undefined, () => undefined);
  f.cleanup.unshift(() => settle);
  return pending;
}

async function finish(f: Fixture, s: ServerFixture, threadId: string) {
  f.flag(threadId + ".complete");
  const [snapshot] = await s.bridge.waitForThreads([threadId], 5000);
  assert.equal(snapshot?.status, "completed");
  const runs = s.ledger.listRuns(s.project);
  assert.deepEqual(runs.filter((run) => run.status === "completed").map((run) => run.threadId), [threadId]);
}

const chaos = { timeout: 20_000 };

if (isMainThread) {
  test("故障 1：SIGKILL 后原子返工并唯一完成，人工中断等待人工处理", chaos, async (t) => {
    const f = fixture(t);
    const s = await openServer(f);
    s.ledger.createTask(s.project, { id: "crash", title: "异常退出" });
    const first = await dispatchOne(s, "crash");
    taskState(s, "crash", "running", first.claimToken, 0);
    f.flag(first.threadId + ".kill");
    const [dead] = await s.bridge.waitForThreads([first.threadId], 5000);
    assert.equal(dead?.status, "interrupted");
    assert.match(dead?.lastError ?? "", /signal=SIGKILL/);
    taskState(s, "crash", "rework", null, 1);

    const retry = await dispatchOne(s, "crash");
    assert.notEqual(retry.threadId, first.threadId);
    const spawnCount = f.trace("thread/start").length;
    const finalStatus = s.bridge.getThread(retry.threadId)?.status;
    assert.equal(spawnCount, 2);
    assert.equal(finalStatus, "running");
    assert.equal(taskState(s, "crash", "running", retry.claimToken, 1).codexThreadId, retry.threadId);
    await finish(f, s, retry.threadId);

    // Codex 回合完成后，由验收方推进账本任务状态。
    s.ledger.updateTask(s.project, "crash", { status: "done" });
    s.ledger.createTask(s.project, { id: "human", title: "人工停止" });
    const human = await dispatchOne(s, "human");
    const stopped = await call<{ thread: { interruptedByUser: boolean; status: string } }>(
      s.client, "codex_control", { action: "interrupt", threadId: human.threadId });
    assert.equal(stopped.thread.interruptedByUser, true);
    assert.equal(stopped.thread.status, "interrupted");
    taskState(s, "human", "awaiting_human", null, 0);
    assert.deepEqual((await dispatch(s)).dispatched, []);
    assert.equal(f.trace("thread/start").length, 3);
  });

  test("故障 2：回复前失败不能重新绑定，旧回合重放不能回收新认领", chaos, async (t) => {
    const f = fixture(t);
    const s = await openServer(f);
    s.ledger.createTask(s.project, { id: "race", title: "过期事件" });
    f.flag("next-fault", "fail-before-reply");
    const pending = trackDispatch(f, dispatch(s));
    const stale = await until(() => s.bridge.listThreads().find((run) => run.status === "failed"), "先于回复的失败通知");
    const recovered = taskState(s, "race", "rework", null, 1);
    assert.equal(recovered.codexThreadId, null);
    f.flag(stale.threadId + ".reply");
    const result = await pending;
    assert.deepEqual(result.dispatched, []);
    assert.equal(result.failed.length, 1);
    assert.match(result.failed[0], /injected early failure/);
    assert.deepEqual(taskState(s, "race", "rework", null, 1), recovered);

    const retry = await dispatchOne(s, "race");
    const current = taskState(s, "race", "running", retry.claimToken, 1);
    let replayed = false;
    const unlisten = s.bridge.addThreadListener((snap) => {
      if (snap.threadId === stale.threadId && snap.status === "failed") replayed = true;
    });
    try {
      f.flag(stale.threadId + ".replay-failure");
      await until(() => replayed || undefined, "旧回合失败通知重放");
    } finally {
      unlisten();
    }
    assert.deepEqual(taskState(s, "race", "running", retry.claimToken, 1), current);
    await finish(f, s, retry.threadId);
  });

  test("故障 3：MCP 冷启回收旧线程，保留本实例尚在启动的重试", chaos, async (t) => {
    const f = fixture(t);
    const reader = new TeamLedger(f.dataDir);
    f.cleanup.push(() => reader.close());
    const project = reader.ensureProject(f.rootPath).id;
    reader.createTask(project, { id: "R1", title: "重启恢复" });

    // 独立 MCP 进程被硬杀，确保没有走 bridge.close() 的正常回收。
    const launcher = path.join(f.dir, "mcp.mjs");
    const stdio = import.meta.resolve("@modelcontextprotocol/sdk/server/stdio.js");
    fs.writeFileSync(launcher, `
      import { StdioServerTransport } from ${JSON.stringify(stdio)};
      import { createDuoTeamServer } from ${JSON.stringify(new URL("../index.js", import.meta.url).href)};
      import { CodexAppServerBridge } from ${JSON.stringify(new URL("../codex/client.js", import.meta.url).href)};
      const [dataDir, ...args] = process.argv.slice(2);
      const bridge = new CodexAppServerBridge({ command: process.execPath, args });
      await createDuoTeamServer({ dataDir, bridge }).server.connect(new StdioServerTransport());
    `);
    const transport = new StdioClientTransport({
      command: process.execPath, args: [launcher, f.dataDir, ...f.args], stderr: "inherit",
    });
    const client = new Client({ name: "chaos-cold-start", version: "1.0.0" });
    f.cleanup.push(() => client.close());
    await client.connect(transport);
    const original = await dispatchOne({ client, project }, "R1");
    const observed = { ledger: reader, project };
    assert.equal(taskState(observed, "R1", "running", original.claimToken, 0).codexThreadId, original.threadId);
    const closed = new Promise<void>((resolve) => { client.onclose = resolve; });
    const pid = transport.pid;
    assert.ok(pid);
    process.kill(pid, "SIGKILL");
    await closed;
    taskState(observed, "R1", "running", original.claimToken, 0);

    const restarted = await openServer(f);
    assert.equal(restarted.project, project);
    assert.equal(taskState(restarted, "R1", "rework", null, 0).codexThreadId, original.threadId);
    f.flag("next-fault", "hold-thread-start");
    const pending = trackDispatch(f, dispatchOne(restarted, "R1"));
    const startup = await until(() => f.trace("thread/start")[1], "新实例执行 thread/start");
    assert.ok(startup.threadId);
    const inFlight = reader.getTask(project, "R1");
    assert.ok(inFlight?.claimToken && inFlight.leaseExpiresAt);
    assert.ok(Date.parse(inFlight.leaseExpiresAt) > Date.now());
    assert.equal(inFlight.status, "running");
    assert.equal(inFlight.codexThreadId, original.threadId);
    assert.deepEqual(restarted.bridge.listThreads(), []);
    await call(restarted.client, "team_schedule_plan", { project });
    assert.deepEqual(reader.getTask(project, "R1"), inFlight);

    f.flag(startup.threadId + ".reply");
    const retry = await pending;
    assert.equal(retry.threadId, startup.threadId);
    assert.equal(retry.claimToken, inFlight.claimToken);
    assert.equal(taskState(restarted, "R1", "running", retry.claimToken, 0).codexThreadId, retry.threadId);
    await finish(f, restarted, retry.threadId);
    assert.equal(f.trace("thread/start").length, 2);
  });

  test("故障 4：turn/start 丢包超时回滚到 todo，重新连接后可以完成", chaos, async (t) => {
    const f = fixture(t);
    const s = await openServer(f, { rpcTimeoutMs: 300 });
    s.ledger.createTask(s.project, { id: "rpc", title: "启动超时" });
    f.flag("next-fault", "timeout");
    const result = await dispatch(s);
    assert.deepEqual(result.dispatched, []);
    assert.equal(result.failed.length, 1);
    assert.match(result.failed[0], /RPC timeout \(300ms\) for turn\/start/);
    assert.equal(taskState(s, "rpc", "todo", null, 0).codexThreadId, null);
    assert.equal(f.trace("turn/start").length, 1);

    await s.bridge.reconnect();
    const retry = await dispatchOne(s, "rpc");
    await finish(f, s, retry.threadId);
    const attempts = f.trace("turn/start");
    assert.equal(attempts.length, 2);
    assert.notEqual(attempts[0].pid, attempts[1].pid);
  });

  test("故障 5：额度预检和 429 分别熔断，阻止后续派发", chaos, async (t) => {
    await t.test("额度用尽时零线程", async (sub) => {
      const f = fixture(sub);
      f.flag("exhausted");
      const s = await openServer(f);
      s.ledger.createTask(s.project, { id: "quota", title: "额度用尽" });
      const result = await dispatch(s);
      assert.equal(result.quotaExhausted, true);
      assert.deepEqual(result.dispatched, []);
      assert.equal(f.trace("account/rateLimits/read").length, 1);
      assert.equal(f.trace("thread/start").length, 0);
      assert.deepEqual(s.ledger.listRuns(s.project), []);
      taskState(s, "quota", "todo", null, 0);
    });

    await t.test("429 覆盖已缓存的健康额度", async (sub) => {
      const f = fixture(sub);
      const s = await openServer(f);
      s.ledger.createTask(s.project, { id: "limited", title: "触发限流" });
      f.flag("next-fault", "rate-limit");
      const failure = await dispatch(s);
      assert.deepEqual(failure.dispatched, []);
      assert.equal(failure.failed.length, 1);
      assert.match(failure.failed[0], /429 rate limit exceeded/);
      assert.equal(s.bridge.listThreads()[0]?.rateLimited, true);
      taskState(s, "limited", "awaiting_human", null, 0);

      s.ledger.createTask(s.project, { id: "blocked", title: "下一轮就绪任务" });
      const reads = f.trace("account/rateLimits/read").length;
      const blocked = await dispatch(s);
      assert.equal(blocked.quotaExhausted, true);
      assert.deepEqual(blocked.dispatched, []);
      assert.equal(f.trace("account/rateLimits/read").length, reads);
      assert.equal(f.trace("thread/start").length, 1);
      taskState(s, "blocked", "todo", null, 0);
    });
  });

  test("故障 6：双连接并发认领、加锁及写入 SQLite", chaos, async (t) => {
    const f = fixture(t);
    const ledger = new TeamLedger(f.dataDir);
    f.cleanup.push(() => ledger.close());
    const project = ledger.ensureProject(f.rootPath).id;
    const ids = Array.from({ length: 6 }, (_, i) => "task-" + i);
    for (const id of ids) ledger.createTask(project, { id, title: id });

    const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    const rounds = 32;
    const writers = ["writer-a", "writer-b"];
    const results = await Promise.all(writers.map((writer) => {
      const data: WriteLoad = { dataDir: f.dataDir, project, writer, rounds, barrier };
      const worker = new Worker(new URL(import.meta.url), { workerData: data });
      f.cleanup.push(async () => { await worker.terminate(); });
      return new Promise<Claim[]>((resolve, reject) => {
        let claims: Claim[] | undefined;
        worker.once("message", (message: Claim[]) => { claims = message; });
        worker.once("error", reject);
        worker.once("exit", (code) => {
          if (code === 0 && claims) resolve(claims);
          else reject(new Error(writer + " exited with code " + code));
        });
      });
    }));

    const claims = results.flat();
    assert.deepEqual(claims.map(({ id }) => id).sort(), ids);
    assert.equal(new Set(claims.map(({ token }) => token)).size, 6);
    for (const { id, token } of claims) taskState({ ledger, project }, id, "running", token, 0);
    const expected = writers.flatMap((writer) => Array.from({ length: rounds }, (_, i) => writer + "-" + i)).sort();
    assert.deepEqual(ledger.listMessages(project).map((row) => row.content).sort(), expected);
    assert.deepEqual(ledger.searchMemoryItems(project).map((row) => row.content).sort(), expected);
    assert.deepEqual(ledger.getSwarmState(project).fileLocks.map((lock) => lock.relPath).sort(), expected);
  });

  test("故障 7：脏主分支拦截，冲突回滚，解决后真实合并", chaos, (t) => {
    const { dir, rootPath } = fixture(t);
    const worktree = path.join(dir, "branch");
    const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    const write = (cwd: string, name: string, value: string) => fs.writeFileSync(path.join(cwd, name), value + "\n");
    const conflicts = ["alpha.txt", "beta.txt"];
    git(rootPath, "init", "-q", "-b", "main");
    git(rootPath, "config", "--local", "user.name", "Chaos Suite");
    git(rootPath, "config", "--local", "user.email", "chaos@example.invalid");
    git(rootPath, "config", "--local", "commit.gpgsign", "false");
    git(rootPath, "config", "--local", "core.hooksPath", path.join(dir, "disabled-hooks"));
    for (const file of conflicts) write(rootPath, file, "base");
    git(rootPath, "add", ".");
    git(rootPath, "commit", "-qm", "base");
    git(rootPath, "worktree", "add", "-qb", "duo-team/chaos", worktree);
    for (const file of conflicts) write(worktree, file, "branch");
    write(worktree, "deliverable.txt", "branch deliverable");
    git(worktree, "add", ".");
    git(worktree, "commit", "-qm", "branch changes");
    for (const file of conflicts) write(rootPath, file, "main");
    git(rootPath, "commit", "-qam", "main changes");
    const head = git(rootPath, "rev-parse", "HEAD");
    const merge = () => mergeWorktree(rootPath, [], { branch: "duo-team/chaos" });
    const mergeHead = path.join(rootPath, ".git", "MERGE_HEAD");

    write(rootPath, "alpha.txt", "uncommitted");
    const dirty = git(rootPath, "status", "--porcelain=v1");
    assert.match(dirty, /M alpha\.txt/);
    const refused = merge();
    assert.equal(refused.merged, false);
    assert.match(refused.message, /主工作区.*未提交改动/);
    assert.equal(git(rootPath, "status", "--porcelain=v1"), dirty);
    assert.equal(fs.readFileSync(path.join(rootPath, "alpha.txt"), "utf8"), "uncommitted\n");
    assert.equal(git(rootPath, "rev-parse", "HEAD"), head);
    assert.equal(fs.existsSync(mergeHead), false);
    git(rootPath, "restore", "alpha.txt");

    const aborted = merge();
    assert.equal(aborted.merged, false);
    assert.deepEqual(aborted.conflicts, conflicts);
    assert.equal(fs.existsSync(mergeHead), false);
    assert.equal(git(rootPath, "status", "--porcelain=v1"), "");
    assert.equal(git(rootPath, "rev-parse", "HEAD"), head);
    for (const file of conflicts) assert.equal(fs.readFileSync(path.join(rootPath, file), "utf8"), "main\n");
    assert.equal(fs.existsSync(path.join(rootPath, "deliverable.txt")), false);

    git(worktree, "merge", "--no-edit", "-X", "ours", "main");
    const merged = merge();
    assert.equal(merged.merged, true);
    assert.deepEqual(merged.conflicts, []);
    assert.equal(merged.commitHash, git(rootPath, "rev-parse", "--short", "HEAD"));
    assert.equal(git(rootPath, "rev-parse", "HEAD^1"), head);
    assert.equal(git(rootPath, "rev-parse", "HEAD^2"), git(worktree, "rev-parse", "HEAD"));
    assert.equal(git(rootPath, "status", "--porcelain=v1"), "");
    assert.equal(fs.readFileSync(path.join(rootPath, "deliverable.txt"), "utf8"), "branch deliverable\n");
  });

  test("故障 8：审批超时取消，及时批准可继续，审批中崩溃清空待批", chaos, async (t) => {
    const f = fixture(t);
    const s = await openServer(f, { approvalTimeoutMs: 200 });
    async function requestApproval(taskId: string) {
      s.ledger.createTask(s.project, { id: taskId, title: taskId });
      const run = await dispatchOne(s, taskId);
      f.flag(run.threadId + ".approval");
      const pending = await until(() => s.bridge.listPendingApprovals().find((a) => a.threadId === run.threadId),
        taskId + " 已进入审批");
      assert.equal(s.bridge.getThread(run.threadId)?.status, "waiting_approval");
      return { ...run, pending };
    }
    const replies = (id: string | number) => f.trace("approval/reply").filter((x) => x.id === id);
    const waitForInterruption = (threadId: string) => until(() => {
      const snap = s.bridge.getThread(threadId);
      return snap?.status === "interrupted" ? snap : undefined;
    }, "线程中断：" + threadId);

    const timed = await requestApproval("expired");
    const interrupted = await waitForInterruption(timed.threadId);
    assert.deepEqual(interrupted.pendingApprovals, []);
    assert.deepEqual(s.bridge.listPendingApprovals(), []);
    taskState(s, "expired", "awaiting_human", null, 0);
    assert.ok(s.ledger.listMessages(s.project, { taskId: "expired" }).some((m) => m.content.includes("审批超时")));
    assert.equal((await until(() => replies(timed.pending.requestId)[0], "取消审批回复")).result?.decision, "cancel");

    const approved = await requestApproval("approved");
    const release = await call<{ ok: boolean }>(s.client, "codex_control", {
      action: "approve", approvalId: approved.pending.id,
    });
    assert.equal(release.ok, true);
    assert.equal((await until(() => replies(approved.pending.requestId)[0], "批准审批回复")).result?.decision, "accept");
    // 保持回合存活跨越原审批期限，防止完成事件替看门狗清掉审批。
    await delay(225);
    assert.equal(s.bridge.getThread(approved.threadId)?.status, "running");
    assert.deepEqual(s.bridge.listPendingApprovals(), []);
    assert.equal(replies(approved.pending.requestId).length, 1);
    taskState(s, "approved", "running", approved.claimToken, 0);
    await finish(f, s, approved.threadId);
    s.ledger.updateTask(s.project, "approved", { status: "done" });

    const crashed = await requestApproval("approval-crash");
    const child = f.trace("turn/start").find((entry) => entry.threadId === crashed.threadId);
    assert.ok(child);
    process.kill(child.pid, "SIGKILL");
    const dead = await waitForInterruption(crashed.threadId);
    assert.match(dead.lastError ?? "", /signal=SIGKILL/);
    assert.deepEqual(dead.pendingApprovals, []);
    assert.deepEqual(s.bridge.listPendingApprovals(), []);
    taskState(s, "approval-crash", "rework", null, 1);
    assert.deepEqual(replies(crashed.pending.requestId), []);
  });
}

type WriteLoad = { dataDir: string; project: string; writer: string; rounds: number; barrier: SharedArrayBuffer };
type Claim = { id: string; token: string };

if (!isMainThread) {
  const { dataDir, project, writer, rounds, barrier } = workerData as WriteLoad;
  const ledger = new TeamLedger(dataDir);
  const claims: Claim[] = [];
  try {
    assert.equal(ledger.listTasks(project).length, 6);
    // 两个 Worker 各自拥有 SQLite 连接，统一起跑。
    const ready = new Int32Array(barrier);
    if (Atomics.add(ready, 0, 1) === 0) {
      assert.notEqual(Atomics.wait(ready, 0, 1, 5000), "timed-out", "另一个写入连接未就绪");
    } else {
      Atomics.notify(ready, 0);
    }
    for (let i = 0; i < rounds; i++) {
      const rows = ledger.claimReadyTasks(project, { owner: "codex", limit: 1, claimedBy: writer });
      claims.push(...rows.map(({ task, claimToken }) => ({ id: task.id, token: claimToken })));
      const key = writer + "-" + i;
      const lock = ledger.claimFileLocks(project, writer, "codex", [key]);
      assert.equal(lock.ok, true);
      assert.deepEqual(lock.claimed.map((item) => item.relPath), [key]);
      ledger.addMemoryItem(project, { category: "decision", title: key, content: key });
      ledger.postMessage(project, { fromAgent: writer, toAgent: "Team", kind: "system", content: key });
    }
  } finally {
    ledger.close();
  }
  parentPort!.postMessage(claims);
}
