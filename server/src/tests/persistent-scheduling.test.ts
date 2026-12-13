import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { CodexAppServerBridge, type ThreadSnapshot } from "../codex/client.js";
import { createDuoTeamServer } from "../index.js";
import { TeamLedger } from "../ledger/store.js";
import {
  analyzeSchedule,
  classifyTaskHorizon,
  computeDownstreamCounts,
  computePersistentSlotCap,
  getStallThresholdMs,
} from "../scheduler/engine.js";
import {
  clampEffortToModel,
  EFFORT_RANK,
  isPersistentEffort,
  normalizeChatGptPlanString,
  resolveSubscriptionProfile,
} from "../scheduler/subscriptions.js";

const MOCK_MODELS_0177 = [
  {
    id: "gpt-6.3-astra",
    displayName: "GPT-6.3-Astra",
    supportedReasoningEfforts: [
      { reasoningEffort: "low" },
      { reasoningEffort: "medium" },
      { reasoningEffort: "high" },
      { reasoningEffort: "xhigh" },
      { reasoningEffort: "max" },
      { reasoningEffort: "ultra" },
      { reasoningEffort: "persistent" },
    ],
    defaultReasoningEffort: "medium",
    isDefault: true,
  },
  {
    id: "gpt-6.2-sol",
    displayName: "GPT-6.2-Sol",
    supportedReasoningEfforts: [
      { reasoningEffort: "low" },
      { reasoningEffort: "medium" },
      { reasoningEffort: "high" },
      { reasoningEffort: "xhigh" },
      { reasoningEffort: "max" },
      { reasoningEffort: "ultra" },
    ],
    defaultReasoningEffort: "low",
  },
  {
    id: "gpt-6-luna",
    displayName: "GPT-6-Luna",
    supportedReasoningEfforts: [
      { reasoningEffort: "low" },
      { reasoningEffort: "medium" },
      { reasoningEffort: "high" },
    ],
    defaultReasoningEffort: "medium",
  },
];

function createMockCodex0177(dir: string, opts: { autoCompleteMs?: number; emitProtocolEvents?: boolean } = {}): string {
  const scriptPath = path.join(dir, `mock-0177-${Math.random().toString(36).slice(2, 7)}.mjs`);
  const autoCompleteMs = opts.autoCompleteMs ?? 0;
  const emitProtocolEvents = Boolean(opts.emitProtocolEvents);
  const script = `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let threadSeq = 0;
let turnSeq = 0;
const MODELS = ${JSON.stringify(MOCK_MODELS_0177)};
const AUTO_COMPLETE_MS = ${autoCompleteMs};
const EMIT_PROTOCOL_EVENTS = ${emitProtocolEvents};
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ id: msg.id, result: { userAgent: "crosscanto/0.177.3 (mock)" } });
    return;
  }
  if (msg.method === "account/read") {
    send({ id: msg.id, result: { account: { type: "chatgpt", planType: "prolite" } } });
    return;
  }
  if (msg.method === "account/rateLimits/read") {
    send({
      id: msg.id,
      result: {
        ordinaryUsageAllowed: true,
        rateLimits: { planType: "prolite", primary: { usedPercent: 20, windowDurationMins: 10080 } },
      },
    });
    return;
  }
  if (msg.method === "model/list") {
    send({ id: msg.id, result: { data: MODELS, nextCursor: null } });
    return;
  }
  if (msg.method === "thread/start") {
    const tid = "thr-0177-" + (++threadSeq);
    send({
      id: msg.id,
      result: {
        thread: { id: tid },
        model: msg.params?.model || "gpt-6.3-astra",
        reasoningEffort: "medium",
        cwd: msg.params?.cwd,
      },
    });
    return;
  }
  if (msg.method === "turn/start") {
    const turnId = "turn-0177-" + (++turnSeq);
    const tid = msg.params.threadId;
    send({ id: msg.id, result: { turn: { id: turnId, status: "inProgress" } } });
    setTimeout(() => {
      send({ method: "turn/started", params: { threadId: tid, turn: { id: turnId } } });
      if (EMIT_PROTOCOL_EVENTS) {
        send({
          method: "thread/tokenUsage/updated",
          params: {
            threadId: tid,
            turnId,
            tokenUsage: {
              total: {
                totalTokens: 145000,
                inputTokens: 110000,
                cachedInputTokens: 45000,
                cacheWriteInputTokens: 0,
                outputTokens: 35000,
                reasoningOutputTokens: 28000,
              },
              last: {
                totalTokens: 145000,
                inputTokens: 110000,
                cachedInputTokens: 45000,
                cacheWriteInputTokens: 0,
                outputTokens: 35000,
                reasoningOutputTokens: 28000,
              },
              modelContextWindow: 1050000,
            },
          },
        });
        send({
          method: "item/fileChange/patchUpdated",
          params: {
            threadId: tid,
            turnId,
            itemId: "fc-1",
            changes: [{ path: "report/marathon_checkpoint.md", kind: { type: "add" }, diff: "+# Checkpoint 1\\n" }],
          },
        });
        send({
          method: "item/completed",
          params: { threadId: tid, turnId, item: { type: "contextCompaction", id: "cmp-1" } },
        });
        send({
          method: "item/started",
          params: { threadId: tid, turnId, item: { type: "sleep", id: "slp-1", durationMs: 600000 } },
        });
        send({
          method: "model/rerouted",
          params: { threadId: tid, turnId, fromModel: "gpt-6.3-astra", toModel: "gpt-6.3-astra", reason: "highRiskCyberActivity" },
        });
      }
      if (AUTO_COMPLETE_MS > 0) {
        setTimeout(() => {
          send({ method: "item/agentMessage/delta", params: { threadId: tid, delta: "完成任务 " + tid } });
          send({ method: "turn/completed", params: { threadId: tid, turn: { id: turnId, status: "completed" } } });
        }, AUTO_COMPLETE_MS);
      }
    }, 20);
    return;
  }
  if (msg.method === "turn/interrupt") {
    send({ id: msg.id, result: {} });
    send({
      method: "turn/completed",
      params: { threadId: msg.params.threadId, turn: { id: msg.params.turnId, status: "interrupted" } },
    });
    return;
  }
  if (msg.id !== undefined) send({ id: msg.id, result: {} });
});
`;
  fs.writeFileSync(scriptPath, script, "utf8");
  return scriptPath;
}

test("Codex 0.177 PlanType normalization & persistent effort ranking/clamping", () => {
  assert.equal(normalizeChatGptPlanString("prolite"), "pro");
  assert.equal(normalizeChatGptPlanString("promax"), "pro");
  assert.equal(normalizeChatGptPlanString("self_serve_business_prolite"), "team");
  assert.equal(normalizeChatGptPlanString("edu_pro"), "edu");
  assert.equal(normalizeChatGptPlanString("sci_plus"), "edu");
  assert.equal(normalizeChatGptPlanString("ent26"), "enterprise");
  assert.equal(normalizeChatGptPlanString("hc_consumption"), "enterprise");

  assert.equal(EFFORT_RANK.persistent, 7);
  assert.equal(isPersistentEffort("persistent"), true);
  assert.equal(isPersistentEffort("PERSISTENT"), true);
  assert.equal(isPersistentEffort("ultra"), false);

  const astraEfforts = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
  const solEfforts = ["low", "medium", "high", "xhigh", "max", "ultra"];

  assert.equal(clampEffortToModel("persistent", astraEfforts, "persistent"), "persistent");
  assert.equal(clampEffortToModel("persistent", solEfforts, "persistent"), "ultra");
  assert.equal(clampEffortToModel("persistent", astraEfforts, "max"), "max");

  const proliteProfile = resolveSubscriptionProfile({
    googlePlan: "ultra",
    chatgptPlan: "auto",
    account: { account: { planType: "prolite" } },
    rateLimits: { rateLimits: { planType: "prolite", primary: { usedPercent: 25, windowDurationMins: 10080 } } },
  });
  assert.equal(proliteProfile.chatgpt.detectedTier, "pro");
  assert.equal(proliteProfile.chatgpt.rawPlanType, "prolite");
  assert.equal(proliteProfile.chatgpt.supportsPersistent, true);
  assert.equal(proliteProfile.chatgpt.maxConcurrentPersistent, 2);
});

test("Adaptive scheduler: gpt-6.3-astra priority, marathon persistent guardrails, effort/sleep-aware stall watchdog, fan-out ordering", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crosscanto-sched-"));
  const ws = path.join(dir, "ws");
  fs.mkdirSync(ws, { recursive: true });
  const ledger = new TeamLedger(path.join(dir, "data"));

  try {
    ledger.updateGlobalSettings({ googlePlan: "ultra", chatgptPlan: "auto", lockCodexModel: false, maxParallelCodex: 4 });
    const proj = ledger.ensureProject(ws);
    ledger.updateProject(proj.id, { lockCodexModel: false, maxParallelCodex: 4 });

    const tMarathon = ledger.createTask(proj.id, {
      id: "T-MARATHON",
      title: "通宵端到端重构与全量复现管线",
      description: "持续自主迁移全部模块并完整跑通测试",
      owner: "codex",
      reviewer: "gemini",
    });
    const tCrit = ledger.createTask(proj.id, {
      id: "T-CRIT",
      title: "核心系统架构与计量识别推导",
      owner: "codex",
      reviewer: "gemini",
    });
    const tDown1 = ledger.createTask(proj.id, {
      id: "T-DOWN-1",
      title: "下游回归分析",
      owner: "codex",
      reviewer: "gemini",
      dependsOn: ["T-CRIT"],
    });
    const tDown2 = ledger.createTask(proj.id, {
      id: "T-DOWN-2",
      title: "下游论文汇总",
      owner: "gemini",
      reviewer: "codex",
      dependsOn: ["T-DOWN-1"],
    });
    const tLight = ledger.createTask(proj.id, {
      id: "T-LIGHT",
      title: "简单格式化输出列表",
      owner: "codex",
      reviewer: "gemini",
    });

    assert.equal(classifyTaskHorizon(tMarathon), "marathon");
    assert.equal(classifyTaskHorizon(tCrit), "standard");

    const tasks = [tMarathon, tCrit, tDown1, tDown2, tLight];
    const fanOut = computeDownstreamCounts(tasks);
    assert.equal(fanOut.get("T-CRIT"), 2);
    assert.equal(fanOut.get("T-DOWN-1"), 1);
    assert.equal(fanOut.get("T-MARATHON"), 0);

    const avail = MOCK_MODELS_0177.map((m) => ({
      id: m.id,
      efforts: m.supportedReasoningEfforts.map((e) => e.reasoningEffort),
    }));

    const proProfile = resolveSubscriptionProfile({
      googlePlan: "ultra",
      chatgptPlan: "pro",
      rateLimits: { rateLimits: { planType: "prolite", primary: { usedPercent: 20, windowDurationMins: 10080 } } },
    });
    assert.deepEqual(computePersistentSlotCap(4, proProfile), { slotCap: 2, fastLaneReserved: 2 });

    const nowMs = Date.parse("2026-12-13T12:00:00.000Z");
    const makeThread = (patch: Partial<ThreadSnapshot>): ThreadSnapshot => ({
      threadId: "t-1",
      projectId: proj.id,
      role: "Worker",
      taskId: null,
      cwd: ws,
      model: "gpt-6.3-astra",
      effort: "medium",
      sandbox: "workspace-write",
      approvalPolicy: "on-request",
      status: "running",
      activeTurnId: "turn-1",
      lastTurnStatus: null,
      lastError: null,
      reasoningSummary: "",
      latestOutput: "",
      plan: [],
      subAgents: [],
      activities: [],
      inspectedImages: [],
      producedArtifacts: [],
      pendingApprovals: [],
      startedAt: new Date(nowMs - 2 * 60 * 60 * 1000).toISOString(),
      lastHeartbeatAt: new Date(nowMs - 30_000).toISOString(),
      sleepingUntil: null,
      compactionCount: 0,
      tokenUsage: null,
      updatedAt: new Date(nowMs - 30_000).toISOString(),
      ...patch,
    });

    assert.equal(getStallThresholdMs("medium"), 5 * 60 * 1000);
    assert.equal(getStallThresholdMs("high"), 8 * 60 * 1000);
    assert.equal(getStallThresholdMs("ultra"), 20 * 60 * 1000);
    assert.equal(getStallThresholdMs("persistent"), 60 * 60 * 1000);

    // 1) Medium thread idle 7m -> stalled; persistent thread idle 35m -> healthy (long_running_active);
    //    sleeping persistent thread idle 90m -> healthy; awake persistent thread idle 65m -> stalled
    const threads: ThreadSnapshot[] = [
      makeThread({ threadId: "t-med-stalled", effort: "medium", lastHeartbeatAt: new Date(nowMs - 7 * 60_000).toISOString() }),
      makeThread({ threadId: "t-pers-ok", effort: "persistent", lastHeartbeatAt: new Date(nowMs - 35 * 60_000).toISOString(), compactionCount: 2 }),
      makeThread({
        threadId: "t-pers-sleep",
        effort: "persistent",
        lastHeartbeatAt: new Date(nowMs - 90 * 60_000).toISOString(),
        sleepingUntil: new Date(nowMs + 10 * 60_000).toISOString(),
      }),
      makeThread({ threadId: "t-pers-stalled", effort: "persistent", lastHeartbeatAt: new Date(nowMs - 65 * 60_000).toISOString() }),
    ];

    const schedHealthy = analyzeSchedule({
      project: ledger.getProject(proj.id),
      globalSettings: ledger.getGlobalSettings(),
      tasks,
      activeThreads: [threads[1]], // 1 active persistent -> 1 slot left out of 2
      availableModels: avail,
      quotaRemainingPercent: 80,
      subscriptionProfile: proProfile,
      nowMs,
    });

    assert.deepEqual(schedHealthy.stalledThreadIds, []);
    assert.equal(schedHealthy.healthScore, 100, "Healthy long_running_active alert must not penalize healthScore");
    assert.ok(schedHealthy.alerts.some((a) => a.code === "long_running_active" && a.targetId === "t-pers-ok"));

    // Routing checks: T-CRIT should be first (critical path + 2 downstream tasks) and routed to gpt-6.3-astra
    assert.equal(schedHealthy.recommendations[0]?.taskId, "T-CRIT");
    assert.equal(schedHealthy.recommendations[0]?.recommendedModel, "gpt-6.3-astra");
    assert.equal(schedHealthy.recommendations[0]?.recommendedEffort, "xhigh");

    const marathonRec = schedHealthy.recommendations.find((r) => r.taskId === "T-MARATHON");
    assert.equal(marathonRec?.recommendedModel, "gpt-6.3-astra");
    assert.equal(marathonRec?.recommendedEffort, "persistent");
    assert.equal(marathonRec?.isPersistent, true);

    const lightRec = schedHealthy.recommendations.find((r) => r.taskId === "T-LIGHT");
    assert.equal(lightRec?.recommendedModel, "gpt-6-luna");

    // Stall watchdog matrix check
    const schedStall = analyzeSchedule({
      project: ledger.getProject(proj.id),
      globalSettings: ledger.getGlobalSettings(),
      tasks,
      activeThreads: threads,
      availableModels: avail,
      quotaRemainingPercent: 80,
      subscriptionProfile: proProfile,
      nowMs,
    });
    assert.deepEqual(schedStall.stalledThreadIds.sort(), ["t-med-stalled", "t-pers-stalled"]);

    // Low quota (<35%) must block auto-persistent even on Pro!
    const schedLowQuota = analyzeSchedule({
      project: ledger.getProject(proj.id),
      globalSettings: ledger.getGlobalSettings(),
      tasks,
      activeThreads: [],
      availableModels: avail,
      quotaRemainingPercent: 25,
      subscriptionProfile: proProfile,
      nowMs,
    });
    const lowQuotaMarathon = schedLowQuota.recommendations.find((r) => r.taskId === "T-MARATHON");
    assert.equal(lowQuotaMarathon?.recommendedModel, "gpt-6.3-astra");
    assert.notEqual(lowQuotaMarathon?.recommendedEffort, "persistent");
    assert.equal(lowQuotaMarathon?.isPersistent, false);
  } finally {
    ledger.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("TeamLedger claimReadyTasks honors caller priority order and renewTaskLease supports 72h rolling renewal", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crosscanto-lease-"));
  const ws = path.join(dir, "ws");
  fs.mkdirSync(ws, { recursive: true });
  const ledger = new TeamLedger(path.join(dir, "data"));

  try {
    const proj = ledger.ensureProject(ws);
    ledger.createTask(proj.id, { id: "T-OLD", title: "旧低优任务", owner: "codex" });
    ledger.createTask(proj.id, { id: "T-NEW-HIGH", title: "新关键高优任务", owner: "codex" });

    // Caller asks for T-NEW-HIGH first with limit=1
    const claimed = ledger.claimReadyTasks(proj.id, {
      owner: "codex",
      limit: 1,
      claimedBy: "srv-test",
      leaseMs: 48 * 60 * 60 * 1000,
      taskIds: ["T-NEW-HIGH", "T-OLD"],
    });
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].task.id, "T-NEW-HIGH");

    const initialLeaseMs = Date.parse(claimed[0].task.leaseExpiresAt!);
    assert.ok(initialLeaseMs - Date.now() > 47 * 60 * 60 * 1000, "48h lease should be persisted beyond old 24h cap");

    // Wrong token must fail renewal
    assert.equal(ledger.renewTaskLease(proj.id, "T-NEW-HIGH", "wrong-token", 72 * 60 * 60 * 1000), false);
    // Correct token extends lease to ~72h
    assert.equal(ledger.renewTaskLease(proj.id, "T-NEW-HIGH", claimed[0].claimToken, 72 * 60 * 60 * 1000), true);

    const refreshed = ledger.getTask(proj.id, "T-NEW-HIGH")!;
    assert.ok(Date.parse(refreshed.leaseExpiresAt!) > initialLeaseMs + 20 * 60 * 60 * 1000);
  } finally {
    ledger.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Codex 0.177.3 protocol telemetry (sleep/compaction/tokenUsage/patchUpdated/reroute) & persistent auto-async spawn", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crosscanto-proto-"));
  const ws = path.join(dir, "ws");
  fs.mkdirSync(ws, { recursive: true });
  const mockScript = createMockCodex0177(dir, { autoCompleteMs: 0, emitProtocolEvents: true });
  const bridge = new CodexAppServerBridge({ command: process.execPath, args: [mockScript] });
  const { server, ledger } = createDuoTeamServer({ dataDir: path.join(dir, "data"), bridge });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });

  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const initRes = await client.callTool({ name: "team_project_init", arguments: { rootPath: ws, name: "ProtoTest" } });
    const projectId = (initRes.structuredContent as { project: { id: string } }).project.id;

    // Spawn with effort="persistent" and OMIT async -> MUST return immediately (auto-async) instead of hanging 180s!
    const t0 = Date.now();
    const spawnRes = await client.callTool({
      name: "codex_spawn",
      arguments: {
        project: projectId,
        prompt: "执行长程持续重构任务",
        role: "Marathon Worker",
        model: "gpt-6.3-astra",
        effort: "persistent",
      },
    });
    const elapsedSpawn = Date.now() - t0;
    assert.ok(elapsedSpawn < 5000, `persistent codex_spawn should auto-async immediately, took ${elapsedSpawn}ms`);
    const sc = spawnRes.structuredContent as Record<string, unknown>;
    assert.equal(sc.isPersistent, true);
    assert.equal(sc.persistentAutoAsync, true);
    assert.equal(sc.recommendedPollSec, 120);
    const threadId = String(sc.threadId);

    // Wait briefly for mock 0.177 protocol notifications to stream in
    await new Promise((r) => setTimeout(r, 120));

    const waitRes = await client.callTool({
      name: "codex_wait",
      arguments: { threadIds: [threadId], timeoutMs: 0 },
    });
    const waitSc = waitRes.structuredContent as {
      hasPersistentRunning: boolean;
      recommendedPollSec: number;
      threads: ThreadSnapshot[];
      progressSummary: Array<{
        compactionCount: number;
        sleepingUntil: string | null;
        tokenUsage: { totalTokens: number; modelContextWindow: number | null } | null;
        artifactCount: number;
      }>;
    };

    assert.equal(waitSc.hasPersistentRunning, true);
    assert.equal(waitSc.recommendedPollSec, 120);
    const snap = waitSc.threads[0];
    assert.equal(snap.compactionCount, 1);
    assert.ok(snap.sleepingUntil, "sleep item must populate sleepingUntil");
    assert.equal(snap.tokenUsage?.totalTokens, 145000);
    assert.equal(snap.tokenUsage?.modelContextWindow, 1050000);
    assert.ok(snap.producedArtifacts.some((a) => a.name === "marathon_checkpoint.md"), "patchUpdated must track produced artifacts");
    assert.ok(snap.activities.some((a) => a.type === "sleep"));
    assert.ok(snap.activities.some((a) => a.type === "compaction"));
    assert.ok(snap.activities.some((a) => a.type === "reroute"));
  } finally {
    await bridge.close();
    ledger.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("E2E team_auto_dispatch: enforces persistent slot cap, reserves fast lane, and dispatches by priority", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crosscanto-dispatch-"));
  const ws = path.join(dir, "ws");
  fs.mkdirSync(ws, { recursive: true });
  const mockScript = createMockCodex0177(dir, { autoCompleteMs: 0, emitProtocolEvents: false });
  const bridge = new CodexAppServerBridge({ command: process.execPath, args: [mockScript] });
  const { server, ledger } = createDuoTeamServer({ dataDir: path.join(dir, "data"), bridge });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });

  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    ledger.updateGlobalSettings({
      googlePlan: "ultra",
      chatgptPlan: "auto",
      lockCodexModel: false,
      maxParallelCodex: 4,
    });
    const initRes = await client.callTool({ name: "team_project_init", arguments: { rootPath: ws, name: "DispatchTest" } });
    const projectId = (initRes.structuredContent as { project: { id: string } }).project.id;
    ledger.updateProject(projectId, { lockCodexModel: false, maxParallelCodex: 4 });

    // Create 3 marathon tasks + 1 fast-lane task with downstream dependents
    ledger.createTask(projectId, { id: "M1", title: "通宵端到端重构模块 A", owner: "codex" });
    ledger.createTask(projectId, { id: "M2", title: "通宵全量迁移模块 B", owner: "codex" });
    ledger.createTask(projectId, { id: "M3", title: "长时间全量基准复现 C", owner: "codex" });
    ledger.createTask(projectId, { id: "F1", title: "快速修复接口契约", owner: "codex" });
    ledger.createTask(projectId, { id: "F2", title: "下游集成测试", owner: "codex", dependsOn: ["F1"] });
    ledger.createTask(projectId, { id: "F3", title: "最终发布文档", owner: "gemini", dependsOn: ["F2"] });

    // Also test explicit user-locked persistent cap enforcement: lock effort=persistent on M3?
    // Even in adaptive mode (Pro, maxParallel=4 -> slotCap=2, fastLaneReserved=2):
    // M1 & M2 get persistent, M3 falls back to non-persistent or if locked persistent gets deferred!
    // Let's verify adaptive mode dispatches M1 & M2 as persistent, F1 as fast lane, and M3 cleanly capped (non-persistent fallback)!
    const dispatchRes = await client.callTool({
      name: "team_auto_dispatch",
      arguments: { project: projectId, useWorktreeForGit: false },
    });
    const sc = dispatchRes.structuredContent as {
      dispatched: Array<{ taskId: string; model: string | null; effort: string | null }>;
      deferredPersistent: Array<{ taskId: string }>;
    };

    const persistentDispatched = sc.dispatched.filter((d) => d.effort === "persistent");
    assert.equal(persistentDispatched.length, 2, "Pro tier with maxParallel=4 must cap concurrent persistent at 2");
    assert.ok(persistentDispatched.every((d) => d.model === "gpt-6.3-astra"));
    assert.ok(sc.dispatched.some((d) => d.taskId === "F1" && d.effort !== "persistent"), "Fast-lane task F1 must dispatch immediately");

    // Now test explicit user lock = persistent: remaining ready task should be deferred because 2/2 persistent slots are already full!
    ledger.updateProject(projectId, { lockCodexModel: true, defaultCodexModel: "gpt-6.3-astra", defaultCodexEffort: "persistent", maxParallelCodex: 6 });
    ledger.createTask(projectId, { id: "M4", title: "额外锁模长程任务", owner: "codex" });

    const secondRes = await client.callTool({
      name: "team_auto_dispatch",
      arguments: { project: projectId, useWorktreeForGit: false },
    });
    const sc2 = secondRes.structuredContent as {
      dispatched: Array<{ taskId: string }>;
      deferredPersistent: Array<{ taskId: string; reason: string }>;
    };
    assert.equal(sc2.dispatched.length, 0);
    assert.equal(sc2.deferredPersistent.length, 1);
    assert.equal(sc2.deferredPersistent[0].taskId, "M4");
  } finally {
    await bridge.close();
    ledger.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
