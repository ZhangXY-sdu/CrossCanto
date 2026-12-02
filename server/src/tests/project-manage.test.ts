import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { CodexAppServerBridge } from "../codex/client.js";
import { createDuoTeamServer } from "../index.js";

function createControllableMockCodex(dir: string): string {
  const scriptPath = path.join(dir, "mock-codex-pm.mjs");
  const script = `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let threadSeq = 0;
let turnSeq = 0;
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ id: msg.id, result: { userAgent: "mock-codex-pm/0.172.0" } });
    return;
  }
  if (msg.method === "account/read") {
    send({ id: msg.id, result: { account: { type: "chatgpt", planType: "pro" } } });
    return;
  }
  if (msg.method === "account/rateLimits/read") {
    send({ id: msg.id, result: { ordinaryUsageAllowed: true, rateLimits: { planType: "pro", primary: { usedPercent: 5, windowDurationMins: 10080 } } } });
    return;
  }
  if (msg.method === "model/list") {
    send({ id: msg.id, result: { data: [{ id: "gpt-6.2-sol", displayName: "GPT-6.2-Sol", supportedReasoningEfforts: [{ reasoningEffort: "high" }] }] } });
    return;
  }
  if (msg.method === "thread/start") {
    const tid = "thr-pm-" + (++threadSeq);
    send({ id: msg.id, result: { thread: { id: tid }, model: msg.params?.model || "gpt-6.2-sol", cwd: msg.params?.cwd } });
    return;
  }
  if (msg.method === "turn/start") {
    const turnId = "turn-pm-" + (++turnSeq);
    const tid = msg.params.threadId;
    const text = String(msg.params?.input?.[0]?.text ?? "");
    send({ id: msg.id, result: { turn: { id: turnId, status: "inProgress" } } });
    send({ method: "turn/started", params: { threadId: tid, turn: { id: turnId } } });
    if (!text.includes("STAY_RUNNING")) {
      setTimeout(() => {
        send({ method: "item/agentMessage/delta", params: { threadId: tid, delta: "完成：" + tid } });
        send({ method: "turn/completed", params: { threadId: tid, turn: { id: turnId, status: "completed" } } });
      }, 20);
    }
    return;
  }
  if (msg.method === "turn/interrupt") {
    send({ id: msg.id, result: { ok: true } });
    return;
  }
  if (msg.id !== undefined) send({ id: msg.id, result: {} });
});
`;
  fs.writeFileSync(scriptPath, script, "utf8");
  return scriptPath;
}

test("Project Management: list summaries, rename, lossless merge (task ID remapping, dedup memory, thread migration) & safe delete", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "duo-team-pm-"));
  const wsDir = path.join(dir, "paper-workspace");
  const orphanDir = path.join(dir, "deleted-later");
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(orphanDir, { recursive: true });

  // Place a real user source file that MUST NEVER be touched by any delete/merge operation
  const userSourceFile = path.join(wsDir, "manuscript.tex");
  fs.writeFileSync(userSourceFile, "\\documentclass{article}\n% Precious user paper\n", "utf8");

  const mockScript = createControllableMockCodex(dir);
  const bridge = new CodexAppServerBridge({
    command: process.execPath,
    args: [mockScript],
    rpcTimeoutMs: 5000,
  });
  const duo = createDuoTeamServer({ dataDir: path.join(dir, "data"), bridge });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "pm-test", version: "0.7.0" }, { capabilities: {} });

  try {
    await Promise.all([duo.server.connect(serverTransport), client.connect(clientTransport)]);

    // 1. Create Primary project A & Isolated project B in the SAME folder (simulating accidental split)
    const projARes = await client.callTool({
      name: "team_project_init",
      arguments: { rootPath: wsDir, name: "论文阶段一" },
    });
    const projA = (projARes.structuredContent as { project: { id: string } }).project;

    const projBRes = await client.callTool({
      name: "team_project_init",
      arguments: { rootPath: wsDir, name: "论文阶段二（误拆）", forceNew: true },
    });
    const projB = (projBRes.structuredContent as { project: { id: string; storageDir: string } }).project;

    // Populate Project A with T1, shared memory, message
    await client.callTool({
      name: "team_task_upsert",
      arguments: { project: projA.id, taskId: "T1", title: "数据清洗", owner: "codex", status: "done" },
    });
    await client.callTool({
      name: "team_memory_add",
      arguments: {
        project: projA.id,
        action: "add",
        category: "decision",
        title: "样本区间",
        content: "2010-2023 A股非金融企业",
        pinned: true,
      },
    });

    // Populate Project B with colliding T1 + dependent T2 + duplicate & unique memory + experiment + custom memory.md + Codex thread
    await client.callTool({
      name: "team_task_upsert",
      arguments: { project: projB.id, taskId: "T1", title: "稳健性回归", owner: "codex", status: "in_review" },
    });
    await client.callTool({
      name: "team_task_upsert",
      arguments: {
        project: projB.id,
        taskId: "T2",
        title: "绘制事件研究图",
        owner: "gemini",
        dependsOn: ["T1"],
        status: "todo",
      },
    });
    await client.callTool({
      name: "team_message_post",
      arguments: {
        project: projB.id,
        taskId: "T1",
        fromAgent: "Codex",
        toAgent: "Gemini",
        kind: "proposal",
        content: "稳健性检验完成，核心系数依然显著",
      },
    });
    // Duplicate of A's memory (must deduplicate!)
    await client.callTool({
      name: "team_memory_add",
      arguments: {
        project: projB.id,
        action: "add",
        category: "decision",
        title: "样本区间",
        content: "2010-2023 A股非金融企业",
      },
    });
    // Unique memory in B (must merge & become FTS5-searchable!)
    await client.callTool({
      name: "team_memory_add",
      arguments: {
        project: projB.id,
        action: "add",
        category: "pitfall",
        title: "聚类标准误避坑",
        content: "必须按公司层面聚类而非行业聚类",
        pinned: true,
      },
    });
    await client.callTool({
      name: "team_memory",
      arguments: {
        project: projB.id,
        action: "append",
        content: "自定义自由笔记：审稿人重点关注安慰剂检验。",
      },
    });
    await client.callTool({
      name: "team_research_log",
      arguments: {
        project: projB.id,
        action: "add",
        title: "安慰剂检验",
        method: "Placebo DID",
        verdict: "robustness",
        metrics: { coef: 0.002, p_value: 0.81 },
      },
    });
    const spawnB = await client.callTool({
      name: "codex_spawn",
      arguments: {
        project: projB.id,
        cwd: wsDir,
        taskId: "T1",
        role: "稳健性回归执行",
        prompt: "运行稳健性检验",
        async: false,
      },
    });
    const threadB = (spawnB.structuredContent as { threadId: string }).threadId;

    // 2. Test action="list" summaries
    const listRes = await client.callTool({
      name: "team_project_manage",
      arguments: { action: "list" },
    });
    const summaries = (listRes.structuredContent as { projects: Array<Record<string, unknown>> }).projects;
    assert.equal(summaries.length, 2);
    const sumB = summaries.find((p) => p.id === projB.id)!;
    assert.equal(sumB.taskCount, 2);
    assert.equal(sumB.memoryCount, 2);
    assert.equal(sumB.experimentCount, 1);
    assert.equal(sumB.isIsolated, true);

    // 3. Test action="rename"
    const renameRes = await client.callTool({
      name: "team_project_manage",
      arguments: { action: "rename", projectId: projA.id, newName: "实证论文主项目" },
    });
    assert.equal((renameRes.structuredContent as { project: { name: string } }).project.name, "实证论文主项目");

    // 4. Test action="merge": merge B -> A (deleteSource=true)
    const mergeRes = await client.callTool({
      name: "team_project_manage",
      arguments: {
        action: "merge",
        sourceProjectId: projB.id,
        targetProjectId: projA.id,
        deleteSource: true,
        purgeSourceFiles: true,
      },
    });
    const mergePayload = mergeRes.structuredContent as {
      result: {
        merged: {
          tasks: number;
          remappedTaskIds: Record<string, string>;
          messages: number;
          memoryItems: number;
          experiments: number;
          memoryDocAppended: boolean;
        };
        sourceDeleted: boolean;
      };
      projects: Array<{ id: string }>;
    };
    assert.equal(mergePayload.result.merged.tasks, 2);
    assert.equal(mergePayload.result.merged.remappedTaskIds["T1"], "T1-m2");
    assert.equal(mergePayload.result.merged.memoryItems, 1, "Duplicate memory item should be deduplicated");
    assert.equal(mergePayload.result.merged.experiments, 1);
    assert.equal(mergePayload.result.merged.memoryDocAppended, true);
    assert.equal(mergePayload.result.sourceDeleted, true);
    assert.equal(mergePayload.projects.length, 1);
    assert.equal(fs.existsSync(projB.storageDir), false, "Isolated source ledger directory should be cleaned");

    // Verify merged tasks, rewritten dependsOn, FTS5 search, custom memory.md prose, and migrated thread
    const boardA = await client.callTool({
      name: "team_board_read",
      arguments: { project: projA.id },
    });
    const boardData = boardA.structuredContent as {
      tasks: Array<{ id: string; title: string; dependsOn: string[] }>;
      messages: Array<{ taskId: string | null; content: string }>;
    };
    assert.equal(boardData.tasks.length, 3);
    const mergedT2 = boardData.tasks.find((t) => t.id === "T2");
    assert.ok(mergedT2, "T2 should be merged into A");
    assert.deepEqual(mergedT2.dependsOn, ["T1-m2"], "T2 dependsOn must be rewritten to remapped T1-m2");
    const migratedMsg = boardData.messages.find((m) => m.content.includes("稳健性检验完成"));
    assert.equal(migratedMsg?.taskId, "T1-m2", "Message taskId must be remapped to T1-m2");

    const ftsRes = await client.callTool({
      name: "team_memory_search",
      arguments: { project: projA.id, query: "聚类标准误" },
    });
    const ftsItems = (ftsRes.structuredContent as { items: Array<{ title: string }> }).items;
    assert.equal(ftsItems.length, 1);

    const memDoc = await client.callTool({
      name: "team_memory",
      arguments: { project: projA.id, action: "read" },
    });
    assert.ok(String((memDoc.structuredContent as { content: string }).content).includes("审稿人重点关注安慰剂检验"));

    // Verify in-memory bridge thread migrated to target project A
    const migratedSnap = bridge.getThread(threadB);
    assert.equal(migratedSnap?.projectId, projA.id);
    assert.equal(migratedSnap?.taskId, "T1-m2");

    // 5. Test safe delete guardrail when a running thread exists + sibling isolated project protection
    const projCRes = await client.callTool({
      name: "team_project_init",
      arguments: { rootPath: wsDir, name: "同目录另一主题", forceNew: true },
    });
    const projC = (projCRes.structuredContent as { project: { id: string; storageDir: string } }).project;

    // Launch a STAY_RUNNING thread on projA
    await client.callTool({
      name: "codex_spawn",
      arguments: {
        project: projA.id,
        cwd: wsDir,
        role: "长跑线程",
        prompt: "STAY_RUNNING",
        async: true,
      },
    });
    await new Promise((r) => setTimeout(r, 60));

    // Delete without forceInterruptRunning MUST fail safely
    const blockedDel = await client.callTool({
      name: "team_project_manage",
      arguments: { action: "delete", projectId: projA.id, purgeFiles: true },
    });
    assert.equal(blockedDel.isError, true, "Deleting project with running thread must be rejected by default");

    // Delete with forceInterruptRunning=true MUST succeed, preserve sibling projC AND preserve userSourceFile!
    const okDel = await client.callTool({
      name: "team_project_manage",
      arguments: {
        action: "delete",
        projectId: projA.id,
        purgeFiles: true,
        forceInterruptRunning: true,
      },
    });
    assert.notEqual(okDel.isError, true);
    assert.equal(fs.existsSync(userSourceFile), true, "User source file MUST NEVER be deleted");
    assert.equal(fs.existsSync(projC.storageDir), true, "Sibling isolated project folder MUST stay intact");

    // 6. Test deleting a project whose workspace folder was already removed from disk
    const orphanRes = await client.callTool({
      name: "team_project_init",
      arguments: { rootPath: orphanDir, name: "已删目录项目" },
    });
    const orphanProj = (orphanRes.structuredContent as { project: { id: string } }).project;
    fs.rmSync(orphanDir, { recursive: true, force: true });
    const listAfterRm = await client.callTool({
      name: "team_project_manage",
      arguments: { action: "list" },
    });
    const orphanSummary = (
      listAfterRm.structuredContent as { projects: Array<{ id: string; rootExists: boolean }> }
    ).projects.find((p) => p.id === orphanProj.id);
    assert.equal(orphanSummary?.rootExists, false);
    const delOrphan = await client.callTool({
      name: "team_project_manage",
      arguments: { action: "delete", projectId: orphanProj.id, purgeFiles: true },
    });
    assert.notEqual(delOrphan.isError, true);
  } finally {
    await client.close().catch(() => undefined);
    await duo.bridge.close();
    duo.ledger.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
