import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CodexAppServerBridge,
  isRateLimitError,
  type ApprovalDecision,
  type ApprovalPolicyMode,
  type SandboxModeType,
  type ThreadSnapshot,
} from "./codex/client.js";
import { cancelUpgradeJob, checkCodexUpdate, getUpgradeJobState, startCodexUpgradeAsync } from "./codex/updater.js";
import {
  TeamLedger,
  type CitationStatus,
  type CollaborationMode,
  type CustomWorkflowStage,
  type ExperimentVerdict,
  type MemoryCategory,
  type MessageKind,
  type RoleModelMap,
  type TaskStatus,
  type TeamLanguage,
} from "./ledger/store.js";
import { previewArtifactFile, scanWorkspaceDeliverables } from "./ledger/preview.js";
import {
  cleanupWorktree,
  getWorktreeDiff,
  listWorktreesStatus,
  mergeWorktree,
} from "./ledger/worktree.js";
import {
  buildProjectTree,
  buildSmartProjectMap,
  inspectWorkspaceChanges,
  probeLocalToolchain,
} from "./ledger/workspace.js";
import { analyzeSchedule, buildSelfHealPrompt } from "./scheduler/engine.js";
import {
  isPersistentEffort,
  resolveSubscriptionProfile,
  type ChatGptPlanTier,
  type GooglePlanTier,
} from "./scheduler/subscriptions.js";
import { formatSwarmBoardDigest, syncSwarmOverviewPlan, type SwarmMemberStatus } from "./swarm/bridge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = "ui://duo-team/workbench.html";
const CODEX_RATE_LIMIT_REASON = "Codex 账户触发限流或额度耗尽，已暂停自动派发。";
// Dynamic string validation so future GPT reasoning tiers work without code updates
const EFFORT_SCHEMA = z.string().trim().min(1).max(32);
const ROLE_MODELS_SCHEMA = z
  .object({
    planner: z.object({ model: z.string().nullable(), effort: EFFORT_SCHEMA.nullable() }).optional(),
    executor: z.object({ model: z.string().nullable(), effort: EFFORT_SCHEMA.nullable() }).optional(),
    reviewer: z.object({ model: z.string().nullable(), effort: EFFORT_SCHEMA.nullable() }).optional(),
  })
  .optional();

function parseArgs(argv: string[]): { dataDir: string } {
  let dataDir = path.join(os.homedir(), ".gemini", "config", "duo-team-data");
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--data-dir" && argv[i + 1]) {
      dataDir = argv[++i];
    } else if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length);
    }
  }
  return { dataDir };
}

function loadWorkbenchHtml(): string {
  const envOverride = process.env.DUO_TEAM_UI_HTML;
  const candidates = [
    envOverride,
    path.resolve(__dirname, "../ui/workbench.html"),
    path.resolve(__dirname, "../../dist/ui/workbench.html"),
  ].filter((p): p is string => Boolean(p));

  for (const file of candidates) {
    if (fs.existsSync(file)) {
      return fs.readFileSync(file, "utf8");
    }
  }
  return `<!doctype html><html><body style="font-family:system-ui;padding:24px"><h2>Duo-Team Workbench UI 未构建</h2><p>请在 duo-team 目录运行 <code>npm run build:ui</code>。</p></body></html>`;
}

function resolveProjectId(
  ledger: TeamLedger,
  projectIdOrPath?: string,
  opts?: { cwd?: string }
): string {
  if (projectIdOrPath && projectIdOrPath.trim()) {
    const found = ledger.getProject(projectIdOrPath);
    if (found) return found.id;
    if (fs.existsSync(projectIdOrPath) && fs.statSync(projectIdOrPath).isDirectory()) {
      return ledger.ensureProject(projectIdOrPath).id;
    }
    throw new Error(`找不到项目: ${projectIdOrPath}。请先调用 team_project_init 或传入有效的项目目录路径。`);
  }

  if (opts?.cwd && opts.cwd.trim()) {
    const matched = ledger.findProjectByPath(opts.cwd);
    if (matched) return matched.id;
    if (fs.existsSync(opts.cwd) && fs.statSync(opts.cwd).isDirectory()) {
      return ledger.ensureProject(opts.cwd).id;
    }
  }

  const projects = ledger.listProjects();
  if (projects.length === 1) return projects[0].id;
  if (projects.length > 1) {
    const listText = projects
      .slice(0, 8)
      .map((p) => `- ${p.id}「${p.name}」(${p.rootPath})`)
      .join("\n");
    throw new Error(
      `当前已注册 ${projects.length} 个项目，为防止跨项目串台，调用此工具时必须明确传入 project 参数（项目 ID 或目录路径），或先调用 team_project_init 创建/绑定独立项目。\n已注册项目：\n${listText}`
    );
  }
  throw new Error("尚未注册任何 Duo-Team 项目。请先调用 team_project_init 指定项目目录。");
}

function summarizeText(obj: unknown): string {
  return JSON.stringify(obj, null, 2);
}

function buildLanguageDeveloperInstructions(
  language: TeamLanguage,
  extra?: string | null,
  persistentMode = false
): string | undefined {
  const parts: string[] = [];
  if (language === "zh-CN") {
    parts.push(
      "请全程使用简体中文进行回复、思考摘要、计划制定、代码/研究评审、辩论论证以及与主控代理（Gemini）和用户的协作交流（代码标识符、终端命令与原始英文文献引文可保留原样）。如果你派生了 Codex 子代理，也请要求子代理使用简体中文汇报。"
    );
  } else if (language === "en") {
    parts.push("Communicate all plans, reasoning summaries, reviews, debate arguments, and collaboration notes in clear English.");
  }
  if (persistentMode) {
    parts.push(
      "【Persistent 持久长程协作协议】当前处于长程自主推理模式（可持续工作数小时至数十小时）：1) 先制定并持续更新结构化计划步骤（turn/plan），便于工作台实时观测进度；2) 每完成一个阶段即把中间产出、代码改动与关键结论落盘保存，防止长程上下文压缩丢失细节；3) 结束前务必自行运行验证命令/测试确认全部验收标准通过；4) 除非遇到不可逆破坏或关键口径分歧，否则自主闭环推进，减少无谓中断。"
    );
  }
  if (extra && extra.trim()) parts.push(extra.trim());
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

export function createDuoTeamServer(options: {
  dataDir: string;
  bridge?: CodexAppServerBridge;
  ledger?: TeamLedger;
}) {
  const ledger = options.ledger ?? new TeamLedger(options.dataDir);
  const threadProjectMap = new Map<string, string>();
  const lastRunPersistAt = new Map<string, number>();
  const lastRunStatus = new Map<string, string>();
  const lastLeaseRenewAt = new Map<string, number>();
  const lastPersistentMilestoneAt = new Map<string, number>();
  const lastPersistentArtifactCount = new Map<string, number>();
  const lastPersistentCompactionCount = new Map<string, number>();
  const projectEventSeq = new Map<string, number>();
  const serverInstanceId = `srv-${randomUUID().slice(0, 8)}`;
  const inFlightTaskIds = new Set<string>();
  let inFlightSpawns = 0;
  let quotaCircuitOpenUntil = 0;
  let quotaCircuitReason = "";

  // Cache live Codex account/models/rateLimits for 60s so opening the workbench shows real models immediately
  let codexStatusCache: { at: number; data: Awaited<ReturnType<CodexAppServerBridge["getStatus"]>> } | null = null;
  let toolchainCache: ReturnType<typeof probeLocalToolchain> | null = null;

  function openQuotaCircuit(reason: string, until = Date.now() + 60_000) {
    quotaCircuitOpenUntil = Math.max(quotaCircuitOpenUntil, until);
    quotaCircuitReason = reason;
    codexStatusCache = null;
  }

  function quotaRejected(reason: string) {
    return {
      content: [{ type: "text" as const, text: reason }],
      structuredContent: { dispatched: [], failed: [], quotaExhausted: true, reason },
    };
  }

  function recoverThreadTask(
    pid: string, taskId: string, claimToken: string,
    opts: Parameters<TeamLedger["recoverTaskFromThreadFailure"]>[3]
  ) {
    const result = ledger.recoverTaskFromThreadFailure(pid, taskId, claimToken, opts);
    if (!result.recovered) return;
    ledger.postMessage(pid, {
      taskId,
      fromAgent: "Scheduler (智能调度)",
      toAgent: "Team",
      kind: "system",
      content: `任务 ${taskId}${opts.reason}，${result.nextStatus === "rework" ? "已转入返工" : "等待人工处理"}。`,
    });
  }

  const handleThreadUpdate = (snap: ThreadSnapshot) => {
    if (snap.rateLimited) openQuotaCircuit(CODEX_RATE_LIMIT_REASON);
    const pid = snap.projectId ?? threadProjectMap.get(snap.threadId);
    if (!pid) return;
    threadProjectMap.set(snap.threadId, pid);
    ledger.bumpRevision(pid);

    if (snap.taskId && snap.claimToken && (snap.status === "interrupted" || snap.status === "failed")) {
      recoverThreadTask(pid, snap.taskId, snap.claimToken, {
        reason: snap.rateLimited ? "触发 Codex 额度熔断" : snap.interruptedByUser ? "已被人工中断" : "的 Codex 执行异常退出",
        interruptedByUser: snap.interruptedByUser,
        rateLimited: snap.rateLimited,
        incrementRework: !snap.interruptedByUser && !snap.rateLimited,
      });
    }

    const now = Date.now();
    // Auto-renew SQLite task lease while thread is alive (prevents 24h-72h persistent runs from losing claim)
    if (snap.taskId && snap.claimToken && (snap.status === "running" || snap.status === "waiting_approval")) {
      const prevRenew = lastLeaseRenewAt.get(snap.threadId) ?? 0;
      if (now - prevRenew >= 60_000) {
        lastLeaseRenewAt.set(snap.threadId, now);
        const renewMs = isPersistentEffort(snap.effort) ? 6 * 60 * 60 * 1000 : 30 * 60 * 1000;
        try {
          ledger.renewTaskLease(pid, snap.taskId, snap.claimToken, renewMs);
        } catch {
          // ignore if ledger was closed or project deleted
        }
      }
    }

    // Throttle SQLite run persistence to 1200ms per thread, flushing immediately on status transitions
    const prevStatus = lastRunStatus.get(snap.threadId);
    const prevAt = lastRunPersistAt.get(snap.threadId) ?? 0;
    const statusChanged = prevStatus !== snap.status;
    if (!statusChanged && now - prevAt < 1200) return;

    lastRunStatus.set(snap.threadId, snap.status);
    lastRunPersistAt.set(snap.threadId, now);
    ledger.saveRun(pid, {
      threadId: snap.threadId,
      taskId: snap.taskId,
      role: snap.role,
      model: snap.model,
      effort: snap.effort,
      cwd: snap.cwd,
      status: snap.status,
      lastSummary: snap.reasoningSummary.slice(-1500),
      finalOutput: snap.latestOutput.slice(-8000),
      updatedAt: snap.updatedAt,
    });

    // Event-driven GPT -> Swarm auto-enqueue on terminal, approval, or persistent milestone transitions
    const isTerminalOrApproval =
      statusChanged && (snap.status === "completed" || snap.status === "failed" || snap.status === "waiting_approval");
    let isPersistentMilestone = false;
    if (!isTerminalOrApproval && snap.status === "running" && isPersistentEffort(snap.effort)) {
      const prevArtCount = lastPersistentArtifactCount.get(snap.threadId) ?? 0;
      const prevCompCount = lastPersistentCompactionCount.get(snap.threadId) ?? 0;
      const curArtCount = snap.producedArtifacts.length;
      const curCompCount = snap.compactionCount ?? 0;
      const prevMs = lastPersistentMilestoneAt.get(snap.threadId) ?? 0;
      if ((curArtCount > prevArtCount || curCompCount > prevCompCount) && now - prevMs >= 10 * 60 * 1000) {
        isPersistentMilestone = true;
        lastPersistentMilestoneAt.set(snap.threadId, now);
        lastPersistentArtifactCount.set(snap.threadId, curArtCount);
        lastPersistentCompactionCount.set(snap.threadId, curCompCount);
      } else {
        if (curArtCount > prevArtCount) lastPersistentArtifactCount.set(snap.threadId, curArtCount);
        if (curCompCount > prevCompCount) lastPersistentCompactionCount.set(snap.threadId, curCompCount);
      }
    }

    if (isTerminalOrApproval || isPersistentMilestone) {
      projectEventSeq.set(pid, (projectEventSeq.get(pid) ?? 0) + 1);
      try {
        const swarm = ledger.getSwarmState(pid);
        const proj = ledger.getProject(pid);
        if (proj) {
          const target = `@${swarm.coordinatorName || "coordinator"}`;
          const summary = isPersistentMilestone
            ? `[长程进度 ∞] GPT「${snap.role}」持续运行中 · 产出 ${snap.producedArtifacts.length} 个文件 · 上下文压缩 ${snap.compactionCount ?? 0} 次 · 最新步骤：${(snap.activities[snap.activities.length - 1]?.title ?? "推进中").slice(0, 140)}`
            : snap.status === "waiting_approval"
              ? `[待审批] GPT「${snap.role}」请求人工审批：${snap.pendingApprovals[0]?.summary ?? "命令/文件修改"}`
              : snap.status === "failed"
                ? `[执行失败] GPT「${snap.role}」：${(snap.lastError || snap.latestOutput || "未知错误").slice(0, 240)}`
                : `[已完成] GPT「${snap.role}」：${(snap.latestOutput || snap.reasoningSummary || "任务已完成").replace(/\s+/g, " ").trim().slice(0, 260)}`;
          const artifacts = snap.producedArtifacts.map((a) => path.relative(proj.rootPath, a.path) || a.name).slice(0, 12);
          ledger.recordSwarmRelay(pid, {
            direction: "gpt_to_swarm",
            fromMember: `GPT (${snap.role})`,
            toTarget: target,
            summary,
            artifacts,
            threadId: snap.threadId,
            markRead: false,
          });
        }
      } catch {
        // ignore if project was deleted mid-turn
      }
    }
  };

  const bridge = options.bridge ?? new CodexAppServerBridge();
  bridge.addThreadListener(handleThreadUpdate);
  bridge.addApprovalTimeoutListener(({ approvalId, threadId, taskId, claimToken, summary }) => {
    const pid = bridge.getThread(threadId)?.projectId ?? threadProjectMap.get(threadId);
    if (!pid || !taskId || !claimToken) return;
    recoverThreadTask(pid, taskId, claimToken, { reason: `审批超时（${approvalId}，${summary}）`, approvalTimedOut: true });
  });

  // Periodic background lease heartbeat keeper for long-running / sleeping persistent threads
  setInterval(() => {
    try {
      const now = Date.now();
      for (const t of bridge.listThreads()) {
        if (t.status !== "running" && t.status !== "waiting_approval") continue;
        if (!t.taskId || !t.claimToken) continue;
        const pid = t.projectId ?? threadProjectMap.get(t.threadId);
        if (!pid) continue;
        const prevRenew = lastLeaseRenewAt.get(t.threadId) ?? 0;
        if (now - prevRenew < 55_000) continue;
        lastLeaseRenewAt.set(t.threadId, now);
        const renewMs = isPersistentEffort(t.effort) ? 6 * 60 * 60 * 1000 : 30 * 60 * 1000;
        ledger.renewTaskLease(pid, t.taskId, t.claimToken, renewMs);
      }
    } catch {
      // ignore if ledger was closed
    }
  }, 60_000).unref();

  function activeThreads() {
    return bridge.listThreads().filter((thread) => thread.status === "running" || thread.status === "waiting_approval");
  }

  function reconcileProject(pid: string) {
    const projectKey = `${pid}:`;
    const recovered = ledger.reconcileOrphanedTasks(pid, {
      serverInstanceId,
      liveThreadIds: activeThreads().map((thread) => thread.threadId),
      inFlightTaskIds: [...inFlightTaskIds]
        .filter((key) => key.startsWith(projectKey))
        .map((key) => key.slice(projectKey.length, key.lastIndexOf(":"))),
    });
    if (recovered.length === 0) return;
    ledger.postMessage(pid, {
      fromAgent: "Scheduler (冷启对账)",
      toAgent: "Team",
      kind: "system",
      content: `对账恢复 ${recovered.length} 个任务：${recovered.map((task) => task.id).join("、")}。`,
    });
  }

  for (const project of ledger.listProjects()) reconcileProject(project.id);

  async function getLiveCodexStatus(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && codexStatusCache && now - codexStatusCache.at < 60_000) {
      return {
        ...codexStatusCache.data,
        connected: bridge.isConnected(),
        activeThreads: bridge.listThreads(),
        pendingApprovals: bridge.listPendingApprovals(),
      };
    }
    const fresh = await bridge.getStatus();
    if (fresh.connected && quotaCircuitOpenUntil <= now) {
      codexStatusCache = { at: now, data: fresh };
    }
    return fresh;
  }

  const server = new McpServer({
    name: "duo-team",
    version: "0.10.0",
  });

  // 1. Native MCP App HTML resource
  server.registerResource(
    "duo-team-workbench",
    APP_URI,
    {
      title: "CrossCanto · 交鸣 Visual Workbench",
      description: "CrossCanto (formerly Duo-Team): Different minds. Better outcomes. Embedded Multi-Gemini × Multi-GPT workbench with DAG scheduler, interactive Flow Graph, AI Research Ledger, Git Worktree Safe Merge, and Project Manager.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: false } },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: "text/html;profile=mcp-app",
          text: loadWorkbenchHtml(),
        },
      ],
    })
  );

  async function buildDashboardPayload(projectIdOrPath?: string, forceRefreshCodex = false, reconcileTasks = false) {
    const projects = ledger.listProjects();
    let activeProject = projectIdOrPath ? ledger.getProject(projectIdOrPath) : null;
    if (!activeProject && projectIdOrPath && fs.existsSync(projectIdOrPath) && fs.statSync(projectIdOrPath).isDirectory()) {
      activeProject = ledger.ensureProject(projectIdOrPath);
    }
    if (!activeProject && projects.length > 0) {
      activeProject = projects[0];
    }
    if (activeProject && reconcileTasks) reconcileProject(activeProject.id);

    const codexStatus = await getLiveCodexStatus(forceRefreshCodex).catch((err) => ({
      connected: false,
      account: null,
      rateLimits: null,
      models: [],
      activeThreads: bridge.listThreads(),
      pendingApprovals: bridge.listPendingApprovals(),
      errors: [err instanceof Error ? err.message : String(err)],
      rateLimitReadRejected: false,
    }));

    const globalSettings = ledger.getGlobalSettings();
    const normalizedModels = (codexStatus.models ?? [])
      .map((m) => {
        const obj = m as Record<string, unknown>;
        const id = String(obj.id ?? obj.model ?? obj.slug ?? "");
        const rawEff = Array.isArray(obj.supportedReasoningEfforts) ? obj.supportedReasoningEfforts : [];
        const efforts = rawEff
          .map((e) => (typeof e === "string" ? e : String((e as Record<string, unknown>)?.reasoningEffort ?? "")))
          .filter(Boolean);
        return id ? { id, efforts } : null;
      })
      .filter((x): x is { id: string; efforts: string[] } => Boolean(x));

    const subscriptionProfile = resolveSubscriptionProfile({
      googlePlan: globalSettings.googlePlan,
      chatgptPlan: globalSettings.chatgptPlan,
      account: codexStatus.account,
      rateLimits: codexStatus.rateLimits,
    });
    const quotaRemaining = subscriptionProfile.chatgpt.quota.effectiveRemainingPercent;

    const resolveThreadProjectId = (t: ThreadSnapshot): string | null => {
      if (t.projectId) return t.projectId;
      const mapped = threadProjectMap.get(t.threadId);
      if (mapped) return mapped;
      if (t.cwd) {
        const matched = ledger.findProjectByPath(t.cwd);
        if (matched) return matched.id;
      }
      return null;
    };

    if (!activeProject) {
      const schedule = analyzeSchedule({
        project: null,
        globalSettings,
        tasks: [],
        activeThreads: codexStatus.activeThreads,
        availableModels: normalizedModels,
        quotaRemainingPercent: quotaRemaining,
        subscriptionProfile,
      });
      return {
        projects: [],
        activeProject: null,
        globalSettings,
        subscriptionProfile,
        tasks: [],
        messages: [],
        runs: [],
        memory: { path: "", content: "" },
        memoryItems: [],
        pinnedFiles: [],
        workflowPresets: [],
        experiments: [],
        worktrees: { isGit: false, baseBranch: "", mainDirtyFiles: 0, worktrees: [] },
        unreadSwarmEventCount: 0,
        schedule,
        codex: {
          ...codexStatus,
          otherProjectsThreads: [],
          otherProjectsApprovalCount: 0,
        },
      };
    }

    const projectNameMap = new Map(projects.map((p) => [p.id, p.name]));
    const projectThreads: ThreadSnapshot[] = [];
    const otherProjectsThreads: Array<{ threadId: string; projectId: string | null; projectName: string; role: string; status: string }> = [];
    for (const t of codexStatus.activeThreads) {
      const ownerPid = resolveThreadProjectId(t);
      if (ownerPid === activeProject.id) {
        projectThreads.push(t);
      } else {
        otherProjectsThreads.push({
          threadId: t.threadId,
          projectId: ownerPid,
          projectName: (ownerPid && projectNameMap.get(ownerPid)) || path.basename(t.cwd || "") || "未归属项目",
          role: t.role,
          status: t.status,
        });
      }
    }
    const projectThreadIds = new Set(projectThreads.map((t) => t.threadId));
    const projectApprovals = codexStatus.pendingApprovals.filter((a) => projectThreadIds.has(a.threadId));
    const otherProjectsApprovalCount = codexStatus.pendingApprovals.length - projectApprovals.length;

    const tasks = ledger.listTasks(activeProject.id);
    const schedule = analyzeSchedule({
      project: activeProject,
      globalSettings,
      tasks,
      activeThreads: projectThreads,
      availableModels: normalizedModels,
      quotaRemainingPercent: quotaRemaining,
      subscriptionProfile,
    });

    return {
      revision: ledger.getRevision(activeProject.id),
      projects,
      activeProject,
      globalSettings,
      subscriptionProfile,
      tasks,
      messages: ledger.listMessages(activeProject.id, { limit: 150 }),
      runs: ledger.listRuns(activeProject.id).map((r) => ({
        ...r,
        finalOutput: r.finalOutput.slice(0, 600),
      })),
      memory: ledger.readMemory(activeProject.id),
      memoryItems: ledger.searchMemoryItems(activeProject.id, { limit: 100 }),
      pinnedFiles: ledger.listPinnedFiles(activeProject.id),
      workflowPresets: ledger.listWorkflowPresets(activeProject.id),
      experiments: ledger.listExperiments(activeProject.id, { limit: 30 }),
      worktrees: listWorktreesStatus(activeProject.rootPath, tasks),
      swarm: ledger.getSwarmState(activeProject.id),
      unreadSwarmEventCount: ledger.listUnreadSwarmRelays(activeProject.id, "gpt_to_swarm").length,
      schedule,
      codex: {
        ...codexStatus,
        activeThreads: projectThreads,
        pendingApprovals: projectApprovals,
        otherProjectsThreads,
        otherProjectsApprovalCount,
      },
    };
  }

  // 2. Open Visual Workbench (aux_pane + global sidebar entrypoints)
  server.registerTool(
    "open_workbench",
    {
      title: "CrossCanto · 交鸣 Workbench",
      description:
        "Open or refresh the interactive CrossCanto (交鸣, formerly Duo-Team) visual workbench: task board/DAG, Swarm-style Flow Graph, GPT model & reasoning controls, debate feed, live Codex squad monitor, AI Research Ledger, Project Manager, shared memory, and subscription quota.",
      inputSchema: {
        project: z.string().optional().describe("Optional project ID or workspace absolute path."),
        tab: z.enum(["board", "feed", "workers", "models", "artifacts", "graph"]).optional().describe("Initial UI tab to focus."),
        refreshCodex: z.boolean().optional().describe("If true, force-refresh live Codex models and subscription quota."),
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "CrossCanto · 交鸣" },
            { type: "global", title: "CrossCanto · 交鸣" },
          ],
        },
      },
    },
    async ({ project, tab, refreshCodex }) => {
      const payload = await buildDashboardPayload(project, Boolean(refreshCodex));
      const cfg = ledger.resolveCodexConfig({ projectId: payload.activeProject?.id });
      const modelNote = cfg.model ? ` · GPT模型: ${cfg.model}${cfg.effort ? ` (${cfg.effort})` : ""}${cfg.enforcedByUserLock ? " [已锁定]" : ""}` : "";
      const summary = payload.activeProject
        ? `CrossCanto（交鸣）工作台已打开 · 项目「${payload.activeProject.name}」(${payload.activeProject.mode})${modelNote} · ${payload.tasks.length} 个任务 · ${payload.codex.activeThreads.length} 个活跃 Codex 线程`
        : `CrossCanto（交鸣）工作台已打开${modelNote}（尚未绑定项目，可在界面或对话中初始化项目目录）。`;
      return {
        content: [{ type: "text", text: summary }],
        structuredContent: { ...payload, initialTab: tab ?? "board" },
      };
    }
  );

  // 3. Codex Runtime Tools
  server.registerTool(
    "codex_status",
    {
      title: "Check Codex Status, Subscription Profile, Model Lock & Quota",
      description:
        "Inspect local Codex CLI status via official codex app-server across any ChatGPT subscription tier (Plus, Pro, Team, Edu, Enterprise, Go): login account, auto-detected plan tier, primary & secondary rate limit windows, resolved Google × ChatGPT subscription pairing profile, available models/reasoning efforts, user model lock, active threads, and pending approvals.",
      inputSchema: {},
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async () => {
      const status = await getLiveCodexStatus(true);
      const globalSettings = ledger.getGlobalSettings();
      const subscriptionProfile = resolveSubscriptionProfile({
        googlePlan: globalSettings.googlePlan,
        chatgptPlan: globalSettings.chatgptPlan,
        account: status.account,
        rateLimits: status.rateLimits,
      });
      const result = { ...status, userModelSettings: globalSettings, subscriptionProfile };
      return {
        content: [{ type: "text", text: summarizeText(result) }],
        structuredContent: result,
      };
    }
  );

  server.registerTool(
    "codex_spawn",
    {
      title: "Spawn Codex Agent Thread",
      description:
        "Launch a new Codex thread via official codex app-server using the user's ChatGPT Pro subscription. Honors the user's manually configured GPT model, reasoning effort, per-role presets, and model lock setting from the Duo-Team Workbench.",
      inputSchema: {
        prompt: z.string().min(1).describe("Clear instructions for Codex, including context/file paths and expected deliverables."),
        cwd: z.string().optional().describe("Working directory. Defaults to the active project root (or task worktree if createWorktree=true)."),
        project: z.string().optional().describe("Project ID or absolute path to register this Codex run under."),
        taskId: z.string().optional().describe("Optional task ID in the project ledger to attach this thread to."),
        role: z.string().optional().describe("Role title, e.g. 'Architect', 'Econometrics Coder', 'Devil Advocate Reviewer'."),
        model: z.string().optional().describe("Optional model slug (overridden automatically if user locked a GPT model in Duo-Team settings)."),
        effort: EFFORT_SCHEMA.optional().describe("Optional reasoning effort level."),
        sandbox: z.enum(["read-only", "workspace-write", "danger-full-access"]).optional().describe("Codex sandbox mode. Default: workspace-write."),
        approvalPolicy: z.enum(["on-request", "untrusted", "never"]).optional().describe("Approval policy. Default: user setting."),
        approvalsReviewer: z.enum(["user", "auto_review"]).optional().describe("Route approvals to user (bridge/UI) or Codex auto_review."),
        createWorktree: z.boolean().optional().describe("For Git coding tasks, create an isolated git worktree for this task before launching Codex."),
        async: z.boolean().optional().describe("If true, return immediately with threadId so you can run multiple Codex workers or Gemini subagents in parallel. Default: false."),
        waitMs: z.number().int().min(1000).max(600000).optional().describe("Max wait milliseconds when async=false (default 180000)."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      let projectId: string | null = null;
      let effectiveCwd = args.cwd;

      if (args.project || effectiveCwd || ledger.listProjects().length > 0) {
        projectId = resolveProjectId(ledger, args.project, { cwd: effectiveCwd });
        const proj = ledger.getProject(projectId)!;
        if (!effectiveCwd) effectiveCwd = proj.rootPath;
        if (args.createWorktree) {
          if (args.taskId) {
            const wt = ledger.ensureWorktree(projectId, args.taskId);
            effectiveCwd = wt.worktreePath;
          } else {
            throw new Error("开启 createWorktree 时必须同时传入 taskId 以绑定隔离分支目录。");
          }
        }
      }

      if (!effectiveCwd) {
        throw new Error("请提供 cwd 或先调用 team_project_init 初始化项目。");
      }

      const resolvedCfg = ledger.resolveCodexConfig({
        projectId,
        role: args.role,
        requestedModel: args.model,
        requestedEffort: args.effort,
        requestedApprovalPolicy: args.approvalPolicy as ApprovalPolicyMode | undefined,
      });

      const currentlyRunningThreads = bridge.listThreads().filter((t) => t.status === "running" || t.status === "waiting_approval");
      const currentlyRunning = currentlyRunningThreads.length;
      if (currentlyRunning + inFlightSpawns + 1 > resolvedCfg.maxParallelCodex) {
        throw new Error(
          `超出最大并行 Subagent 上限（当前全局运行 ${currentlyRunning + inFlightSpawns}/${resolvedCfg.maxParallelCodex} 个）。请等待已有线程完成或在工作台调大最大并行数。`
        );
      }

      const isPersistent = isPersistentEffort(resolvedCfg.effort);
      const persistentAutoAsync = isPersistent && args.async === undefined;
      const effectiveAsync = args.async ?? (isPersistent ? true : false);
      const activePersistentCount = currentlyRunningThreads.filter((t) => isPersistentEffort(t.effort)).length;
      const persistentAdvisory =
        isPersistent && activePersistentCount >= Math.max(1, resolvedCfg.maxParallelCodex - 1) && resolvedCfg.maxParallelCodex >= 2
          ? `提示：已有 ${activePersistentCount} 路 persistent 长程线程运行中，新增持久线程可能会压缩快速评审/短任务通道，请注意订阅额度消耗。`
          : undefined;

      inFlightSpawns += 1;
      let snap: ThreadSnapshot;
      try {
        snap = await bridge.spawnTask({
          prompt: args.prompt,
          cwd: path.resolve(effectiveCwd),
          projectId,
          role: args.role ?? "Codex Worker",
          taskId: args.taskId,
          model: resolvedCfg.model,
          effort: resolvedCfg.effort,
          sandbox: (args.sandbox ?? "workspace-write") as SandboxModeType,
          approvalPolicy: resolvedCfg.approvalPolicy,
          approvalsReviewer: args.approvalsReviewer,
          developerInstructions: buildLanguageDeveloperInstructions(resolvedCfg.language, undefined, isPersistent),
          async: effectiveAsync,
          waitMs: args.waitMs ?? 180_000,
        });
      } finally {
        inFlightSpawns = Math.max(0, inFlightSpawns - 1);
      }

      if (projectId) {
        threadProjectMap.set(snap.threadId, projectId);
        ledger.saveRun(projectId, {
          threadId: snap.threadId,
          taskId: snap.taskId,
          role: snap.role,
          model: snap.model,
          effort: snap.effort,
          cwd: snap.cwd,
          status: snap.status,
          lastSummary: snap.reasoningSummary.slice(-1500),
          finalOutput: snap.latestOutput.slice(-8000),
          updatedAt: snap.updatedAt,
        });
        if (args.taskId) {
          const task = ledger.getTask(projectId, args.taskId);
          if (task) {
            ledger.updateTask(projectId, args.taskId, {
              codexThreadId: snap.threadId,
              status: snap.status === "completed" ? "in_review" : snap.status === "waiting_approval" ? "awaiting_human" : "running",
            });
          }
        }
      }

      const responsePayload = {
        ...snap,
        appliedModelConfig: resolvedCfg,
        ...(isPersistent
          ? {
              isPersistent: true,
              persistentAutoAsync,
              recommendedPollSec: 120,
              ...(persistentAdvisory ? { advisory: persistentAdvisory } : {}),
            }
          : {}),
      };
      return {
        content: [{ type: "text", text: summarizeText(responsePayload) }],
        structuredContent: responsePayload as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "codex_spawn_batch",
    {
      title: "Spawn Multiple Codex Subagents in Parallel",
      description:
        "Launch 1 to 8 independent Codex subagent threads concurrently in one call (each with its own role, prompt, optional model/effort override, sandbox, and optional isolated Git worktree). Enforces the user's maxParallelCodex limit, model lock, and Chinese collaboration language preference.",
      inputSchema: {
        project: z.string().optional().describe("Project ID or absolute path."),
        cwd: z.string().optional().describe("Default working directory if a subagent omits cwd."),
        waitAll: z.boolean().optional().describe("If true, wait for all launched subagents to finish before returning (default false = async parallel)."),
        waitMs: z.number().int().min(1000).max(600000).optional(),
        agents: z
          .array(
            z.object({
              role: z.string().min(1).describe("Distinct subagent role name, e.g. '分支A-计量分析', '独立审稿'."),
              prompt: z.string().min(1),
              taskId: z.string().optional(),
              cwd: z.string().optional(),
              model: z.string().optional(),
              effort: EFFORT_SCHEMA.optional(),
              sandbox: z.enum(["read-only", "workspace-write", "danger-full-access"]).optional(),
              createWorktree: z.boolean().optional(),
              respectLock: z.boolean().optional().describe("Defaults to true; UI manual squad launcher can pass false to honor explicit per-slot model picks."),
            })
          )
          .min(1)
          .max(8),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      let projectId: string | null = null;
      let baseCwd = args.cwd;
      const firstAgentCwd = args.agents.find((a) => a.cwd)?.cwd;
      if (args.project || baseCwd || firstAgentCwd || ledger.listProjects().length > 0) {
        projectId = resolveProjectId(ledger, args.project, { cwd: baseCwd ?? firstAgentCwd });
        const proj = ledger.getProject(projectId)!;
        if (!baseCwd) baseCwd = proj.rootPath;
      }

      const globalCfg = ledger.getGlobalSettings();
      const activeProj = projectId ? ledger.getProject(projectId) : null;
      const maxParallel = activeProj?.maxParallelCodex ?? globalCfg.maxParallelCodex;
      const currentlyRunning = bridge.listThreads().filter((t) => t.status === "running" || t.status === "waiting_approval").length;
      if (currentlyRunning + inFlightSpawns + args.agents.length > maxParallel) {
        throw new Error(
          `超出最大并行 Subagent 上限（当前运行 ${currentlyRunning + inFlightSpawns} 个 + 新开 ${args.agents.length} 个 > 上限 ${maxParallel} 个）。可在工作台「模型与策略」中调大最大并行数。`
        );
      }

      inFlightSpawns += args.agents.length;
      let settled: PromiseSettledResult<ThreadSnapshot>[];
      try {
        settled = await Promise.allSettled(
          args.agents.map(async (item) => {
            let itemCwd = item.cwd ?? baseCwd;
            const itemProjectId =
              item.cwd && !args.project
                ? resolveProjectId(ledger, undefined, { cwd: item.cwd })
                : projectId;
            if (item.createWorktree && itemProjectId && item.taskId) {
              const wt = ledger.ensureWorktree(itemProjectId, item.taskId);
              itemCwd = wt.worktreePath;
            }
            if (!itemCwd) throw new Error(`Subagent「${item.role}」缺少工作目录 cwd。`);

            const resolvedCfg = ledger.resolveCodexConfig({
              projectId: itemProjectId,
              role: item.role,
              requestedModel: item.model,
              requestedEffort: item.effort,
            });
            const effectiveModel = item.respectLock === false && item.model ? item.model : resolvedCfg.model;
            const effectiveEffort = item.respectLock === false && item.effort ? item.effort : resolvedCfg.effort;
            const itemPersistent = isPersistentEffort(effectiveEffort);

            const snap = await bridge.spawnTask({
              prompt: item.prompt,
              cwd: path.resolve(itemCwd),
              projectId: itemProjectId,
              role: item.role,
              taskId: item.taskId,
              model: effectiveModel,
              effort: effectiveEffort,
              sandbox: (item.sandbox ?? "workspace-write") as SandboxModeType,
              approvalPolicy: resolvedCfg.approvalPolicy,
              developerInstructions: buildLanguageDeveloperInstructions(resolvedCfg.language, undefined, itemPersistent),
              async: true,
            });

            if (itemProjectId) {
              threadProjectMap.set(snap.threadId, itemProjectId);
              ledger.saveRun(itemProjectId, {
                threadId: snap.threadId,
                taskId: snap.taskId,
                role: snap.role,
                model: snap.model,
                effort: snap.effort,
                cwd: snap.cwd,
                status: snap.status,
                lastSummary: snap.reasoningSummary.slice(-1500),
                finalOutput: snap.latestOutput.slice(-8000),
                updatedAt: snap.updatedAt,
              });
              if (item.taskId && ledger.getTask(itemProjectId, item.taskId)) {
                ledger.updateTask(itemProjectId, item.taskId, {
                  codexThreadId: snap.threadId,
                  status: "running",
                });
              }
            }
            return snap;
          })
        );
      } finally {
        inFlightSpawns = Math.max(0, inFlightSpawns - args.agents.length);
      }

      const launched: ThreadSnapshot[] = [];
      const failed: Array<{ role: string; error: string }> = [];
      settled.forEach((r, idx) => {
        if (r.status === "fulfilled") launched.push(r.value);
        else failed.push({ role: args.agents[idx].role, error: r.reason instanceof Error ? r.reason.message : String(r.reason) });
      });

      const finalThreads =
        args.waitAll && launched.length > 0
          ? await bridge.waitForThreads(
              launched.map((s) => s.threadId),
              args.waitMs ?? 180_000
            )
          : launched;

      const payload = { count: finalThreads.length, threads: finalThreads, failed };
      return {
        content: [{ type: "text", text: summarizeText(payload) }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "codex_broadcast",
    {
      title: "Broadcast Message or Interrupt Project Codex Subagents",
      description: "Send a steering/follow-up instruction to multiple or all active Codex subagents in the target project, or interrupt all running subagents in that project without affecting other projects.",
      inputSchema: {
        action: z.enum(["message", "interrupt_all"]),
        project: z.string().optional().describe("Project ID or path to scope the broadcast/interrupt strictly to that project's threads."),
        text: z.string().optional().describe("Required when action='message'."),
        threadIds: z.array(z.string()).optional().describe("Optional explicit subset of thread IDs."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ action, project, text, threadIds }) => {
      let scopedIds = threadIds;
      if (!scopedIds && project) {
        const pid = resolveProjectId(ledger, project);
        scopedIds = bridge
          .listThreads()
          .filter((t) => (t.projectId ?? threadProjectMap.get(t.threadId) ?? ledger.findProjectByPath(t.cwd)?.id ?? null) === pid)
          .map((t) => t.threadId);
      }

      if (action === "interrupt_all") {
        let interrupted: ThreadSnapshot[];
        if (scopedIds) {
          const runningSet = new Set(
            bridge
              .listThreads()
              .filter((t) => scopedIds!.includes(t.threadId) && (t.status === "running" || t.status === "waiting_approval"))
              .map((t) => t.threadId)
          );
          const settled = await Promise.all([...runningSet].map((id) => bridge.interrupt(id)));
          interrupted = settled.filter((s): s is ThreadSnapshot => Boolean(s));
        } else {
          interrupted = await bridge.interruptAll();
        }
        const payload = { interruptedCount: interrupted.length, threads: interrupted };
        return {
          content: [{ type: "text", text: summarizeText(payload) }],
          structuredContent: payload as unknown as Record<string, unknown>,
        };
      }
      if (!text || !text.trim()) throw new Error("广播消息时必须提供 text 内容");
      const deliveries = await bridge.broadcastMessage(text.trim(), scopedIds);
      const payload = { deliveries };
      return {
        content: [{ type: "text", text: summarizeText(payload) }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "codex_wait",
    {
      title: "Wait or Poll Codex Threads",
      description: "Check or wait for one or more Codex threads to complete or request approval, returning their latest outputs, reasoning summaries, plans, and tool activities.",
      inputSchema: {
        threadIds: z.array(z.string()).min(1).describe("Codex thread IDs to monitor."),
        timeoutMs: z.number().int().min(0).max(600000).optional().describe("Max wait time in ms (0 = immediate poll; default 60000)."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ threadIds, timeoutMs }) => {
      const snapshots = await bridge.waitForThreads(threadIds, timeoutMs ?? 60_000);
      const now = Date.now();
      const hasPersistentRunning = snapshots.some(
        (t) => isPersistentEffort(t.effort) && (t.status === "running" || t.status === "waiting_approval")
      );
      const progressSummary = snapshots.map((t) => {
        const startMs = t.startedAt ? Date.parse(t.startedAt) : NaN;
        const elapsedMs = Number.isFinite(startMs) ? Math.max(0, now - startMs) : null;
        return {
          threadId: t.threadId,
          role: t.role,
          status: t.status,
          model: t.model,
          effort: t.effort,
          isPersistent: isPersistentEffort(t.effort),
          elapsedMs,
          sleepingUntil: t.sleepingUntil ?? null,
          compactionCount: t.compactionCount ?? 0,
          tokenUsage: t.tokenUsage ?? null,
          planCompleted: t.plan.filter((p) => p.status === "completed").length,
          planTotal: t.plan.length,
          artifactCount: t.producedArtifacts.length,
          latestActivity: t.activities[t.activities.length - 1]?.title ?? null,
        };
      });
      const payload = {
        threads: snapshots,
        hasPersistentRunning,
        recommendedPollSec: hasPersistentRunning ? 120 : 15,
        progressSummary,
      };
      return {
        content: [{ type: "text", text: summarizeText(payload) }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "codex_message",
    {
      title: "Message or Steer Codex Thread",
      description:
        "Send a follow-up turn, rework request, challenge, or mid-flight steer to an existing Codex thread. Automatically uses turn/steer if the thread is actively running, or thread/resume + turn/start if idle or restarted.",
      inputSchema: {
        threadId: z.string().min(1).describe("Existing Codex thread ID."),
        text: z.string().min(1).describe("Follow-up instruction, review feedback, debate rebuttal, or mid-turn correction."),
        project: z.string().optional().describe("Optional project ID to preserve strict project ownership when resuming historical threads."),
        cwd: z.string().optional(),
        model: z.string().optional(),
        effort: EFFORT_SCHEMA.optional(),
        steerIfRunning: z.boolean().optional().describe("Use turn/steer when thread is actively running (default true)."),
        async: z.boolean().optional().describe("Return immediately without waiting for completion (default false)."),
        waitMs: z.number().int().min(1000).max(600000).optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      let resolvedPid: string | null = null;
      if (args.project) {
        try {
          resolvedPid = resolveProjectId(ledger, args.project);
        } catch {
          // ignore
        }
      }
      if (!resolvedPid) {
        resolvedPid = threadProjectMap.get(args.threadId) ?? ledger.findProjectByThreadId(args.threadId)?.id ?? null;
      }
      const existingThread = bridge.getThread(args.threadId);
      const effectiveEffort = args.effort ?? existingThread?.effort ?? undefined;
      const isPersistentMsg = isPersistentEffort(effectiveEffort);
      const effectiveAsync = args.async ?? (isPersistentMsg ? true : false);
      const snap = await bridge.sendMessage(args.threadId, {
        text: args.text,
        projectId: resolvedPid,
        cwd: args.cwd,
        model: args.model,
        effort: args.effort,
        steerIfRunning: args.steerIfRunning ?? true,
        async: effectiveAsync,
        waitMs: args.waitMs ?? 180_000,
      });
      if (resolvedPid) {
        threadProjectMap.set(snap.threadId, resolvedPid);
      }
      return {
        content: [{ type: "text", text: summarizeText(snap) }],
        structuredContent: snap as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "codex_control",
    {
      title: "Control Codex Thread or Approval",
      description: "Interrupt a running Codex thread, or approve/decline a pending Codex command/file approval request.",
      inputSchema: {
        action: z.enum(["interrupt", "approve", "approve_session", "decline", "cancel"]),
        threadId: z.string().optional().describe("Required when action='interrupt'."),
        approvalId: z.string().optional().describe("Required for approve/approve_session/decline/cancel."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ action, threadId, approvalId }) => {
      if (action === "interrupt") {
        if (!threadId) throw new Error("interrupt 需要提供 threadId");
        const snap = await bridge.interrupt(threadId);
        return {
          content: [{ type: "text", text: summarizeText({ interrupted: Boolean(snap), thread: snap }) }],
          structuredContent: { interrupted: Boolean(snap), thread: snap },
        };
      }
      if (!approvalId) throw new Error(`${action} 需要提供 approvalId`);
      const map: Record<string, ApprovalDecision> = {
        approve: "accept",
        approve_session: "acceptForSession",
        decline: "decline",
        cancel: "cancel",
      };
      const res = await bridge.resolveApproval(approvalId, map[action]);
      return {
        content: [{ type: "text", text: summarizeText(res) }],
        structuredContent: res as unknown as Record<string, unknown>,
      };
    }
  );

  // 4. Shared Project Brain & Ledger Tools
  server.registerTool(
    "team_project_init",
    {
      title: "Initialize or Reuse Duo-Team Project",
      description:
        "Bind a workspace directory to its Duo-Team project ledger. Different directories are automatically isolated. Inside the SAME directory, existing projects & shared memory are REUSED by default across collaboration stages so memory is never fragmented; ONLY pass forceNew=true when intentionally separating two totally unrelated topics in the same folder (e.g. a PPT contest vs. a research paper).",
      inputSchema: {
        rootPath: z.string().min(1).describe("Absolute path of the real project folder (code, paper, research data, etc.)."),
        name: z.string().optional().describe("Project display name when creating a new project (reuses existing project in the same folder unless forceNew=true)."),
        forceNew: z.boolean().optional().describe("Set true ONLY when intentionally creating a separate isolated ledger for an unrelated topic inside a folder that already has a project. Never set true just for a new phase/stage of the same project."),
        mode: z.enum(["plan_execute", "co_create", "parallel_research", "debate", "autonomous_team", "custom"]).optional(),
        defaultCodexModel: z.string().nullable().optional(),
        defaultCodexEffort: EFFORT_SCHEMA.nullable().optional(),
        lockCodexModel: z.boolean().optional(),
        roleModels: ROLE_MODELS_SCHEMA,
        defaultApprovalPolicy: z.enum(["on-request", "untrusted", "never"]).optional(),
        maxReworks: z.number().int().min(0).max(10).optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const resolvedRoot = path.resolve(args.rootPath);
      const existedBefore = ledger.listProjects().some((p) => p.rootPath === resolvedRoot);
      const project = ledger.ensureProject(args.rootPath, {
        name: args.name,
        forceNew: args.forceNew,
        mode: args.mode as CollaborationMode | undefined,
        defaultCodexModel: args.defaultCodexModel,
        defaultCodexEffort: args.defaultCodexEffort,
        lockCodexModel: args.lockCodexModel,
        roleModels: args.roleModels as RoleModelMap | undefined,
        defaultApprovalPolicy: args.defaultApprovalPolicy,
        maxReworks: args.maxReworks,
      });
      const reusedExisting = existedBefore && !args.forceNew;
      const memory = ledger.readMemory(project.id);
      const dashboard = await buildDashboardPayload(project.id, false);
      return {
        content: [{ type: "text", text: summarizeText({ project, reusedExisting, memoryPath: memory.path }) }],
        structuredContent: { project, reusedExisting, memoryPath: memory.path, dashboard } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_project_manage",
    {
      title: "Manage Duo-Team Projects (List / Rename / Delete / Merge)",
      description:
        "Manage Duo-Team projects in the ledger: list all projects with task/message/memory/run counts, rename a project, safely delete a project (optionally removing only Duo-Team's .duo-team ledger files without touching user code), or losslessly merge two split projects (combining tasks with collision-safe ID remapping, messages, memories, runs, experiments, Swarm logs & workflows).",
      inputSchema: {
        action: z.enum(["list", "rename", "delete", "merge"]),
        projectId: z.string().optional().describe("Target project ID (required for rename/delete)."),
        newName: z.string().optional().describe("New project display name (required for rename)."),
        purgeFiles: z.boolean().optional().describe("For delete: also remove Duo-Team's isolated .duo-team ledger/memory files (never deletes user workspace code). Default false."),
        forceInterruptRunning: z.boolean().optional().describe("For delete: interrupt any running Codex threads belonging to this project before deleting. Default false."),
        sourceProjectId: z.string().optional().describe("For merge: source project ID whose data will be merged into targetProjectId."),
        targetProjectId: z.string().optional().describe("For merge: target project ID that receives all merged tasks, messages, memories, runs & experiments."),
        deleteSource: z.boolean().optional().describe("For merge: remove source project after merging (default true)."),
        purgeSourceFiles: z.boolean().optional().describe("For merge: when deleteSource=true, also clean up source's .duo-team ledger files (default true)."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const liveThreads = bridge.listThreads();
      const countRunningFor = (pid: string) =>
        liveThreads.filter(
          (t) =>
            (t.status === "running" || t.status === "waiting_approval") &&
            (t.projectId === pid || threadProjectMap.get(t.threadId) === pid)
        );

      if (args.action === "list") {
        const summaries = ledger.listProjectSummaries().map((s) => ({
          ...s,
          runningThreadCount: countRunningFor(s.id).length,
        }));
        return {
          content: [{ type: "text", text: summarizeText({ count: summaries.length, projects: summaries }) }],
          structuredContent: { projects: summaries } as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "rename") {
        if (!args.projectId || !args.newName?.trim()) {
          throw new Error("重命名项目需要提供 projectId 与 newName");
        }
        const project = ledger.renameProject(args.projectId, args.newName.trim());
        const dashboard = await buildDashboardPayload(project.id, false);
        const summaries = ledger.listProjectSummaries().map((s) => ({
          ...s,
          runningThreadCount: countRunningFor(s.id).length,
        }));
        return {
          content: [{ type: "text", text: `已将项目重命名为「${project.name}」(${project.id})` }],
          structuredContent: { project, projects: summaries, dashboard } as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "delete") {
        if (!args.projectId) throw new Error("删除项目需要提供 projectId");
        const proj = ledger.getProject(args.projectId);
        if (!proj) throw new Error(`项目不存在: ${args.projectId}`);
        const activeRunning = countRunningFor(proj.id);
        if (activeRunning.length > 0) {
          if (!args.forceInterruptRunning) {
            throw new Error(
              `项目「${proj.name}」当前仍有 ${activeRunning.length} 个运行中/待审批的 Codex 线程（${activeRunning
                .map((t) => t.threadId.slice(0, 8))
                .join(", ")}），请先中止线程或传入 forceInterruptRunning: true。`
            );
          }
          for (const t of activeRunning) {
            await bridge.interrupt(t.threadId).catch(() => undefined);
          }
        }
        for (const [tid, pid] of threadProjectMap.entries()) {
          if (pid === proj.id) threadProjectMap.delete(tid);
        }
        const result = ledger.deleteProject(proj.id, { purgeFiles: Boolean(args.purgeFiles) });
        const remaining = ledger.listProjects();
        const nextProjectId = remaining[0]?.id;
        const dashboard = await buildDashboardPayload(nextProjectId, false);
        const summaries = ledger.listProjectSummaries().map((s) => ({
          ...s,
          runningThreadCount: countRunningFor(s.id).length,
        }));
        return {
          content: [
            {
              type: "text",
              text: `已删除项目「${result.projectName}」(${result.projectId})${result.purgedFiles ? "，并已清理其 .duo-team 账本文件（业务代码完好无损）" : "（保留磁盘上的 .duo-team 目录）"}。`,
            },
          ],
          structuredContent: { result, projects: summaries, dashboard } as unknown as Record<string, unknown>,
        };
      }

      // action === "merge"
      if (!args.sourceProjectId || !args.targetProjectId) {
        throw new Error("合并项目需要提供 sourceProjectId 与 targetProjectId");
      }
      const src = ledger.getProject(args.sourceProjectId);
      const tgt = ledger.getProject(args.targetProjectId);
      if (!src) throw new Error(`源项目不存在: ${args.sourceProjectId}`);
      if (!tgt) throw new Error(`目标项目不存在: ${args.targetProjectId}`);

      const result = ledger.mergeProjects(src.id, tgt.id, {
        deleteSource: args.deleteSource ?? true,
        purgeSourceFiles: args.purgeSourceFiles ?? true,
      });

      // Seamlessly migrate in-memory bridge threads & threadProjectMap from source -> target
      bridge.reassignProjectThreads(src.id, tgt.id, result.merged.remappedTaskIds);
      for (const [tid, pid] of threadProjectMap.entries()) {
        if (pid === src.id) threadProjectMap.set(tid, tgt.id);
      }

      const dashboard = await buildDashboardPayload(tgt.id, false);
      const summaries = ledger.listProjectSummaries().map((s) => ({
        ...s,
        runningThreadCount: countRunningFor(s.id).length,
      }));
      return {
        content: [
          {
            type: "text",
            text: `已将项目「${result.sourceProjectName}」无损合并至「${result.targetProjectName}」（任务 +${result.merged.tasks}、消息 +${result.merged.messages}、记忆 +${result.merged.memoryItems}、运行记录 +${result.merged.runs}、实验 +${result.merged.experiments}）${result.sourceDeleted ? "，并已移除源项目" : "，已保留源项目备份"}。`,
          },
        ],
        structuredContent: { result, projects: summaries, dashboard } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_memory",
    {
      title: "Read or Update Shared Project Memory",
      description: "Read, replace, or append to .duo-team/memory.md shared across Gemini, Codex, and the user.",
      inputSchema: {
        project: z.string().optional(),
        action: z.enum(["read", "replace", "append"]),
        content: z.string().optional().describe("Required for replace/append."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ project, action, content }) => {
      const pid = resolveProjectId(ledger, project);
      const res =
        action === "read"
          ? ledger.readMemory(pid)
          : ledger.writeMemory(pid, content ?? "", action);
      return {
        content: [{ type: "text", text: res.content }],
        structuredContent: res,
      };
    }
  );

  server.registerTool(
    "team_task_upsert",
    {
      title: "Create or Update Team Task",
      description: "Create a new task in the project DAG or update an existing task's status, owner, reviewer, artifacts, verification command, or rework counter.",
      inputSchema: {
        project: z.string().optional(),
        taskId: z.string().optional().describe("Provide to update an existing task; omit to create a new task."),
        title: z.string().optional(),
        description: z.string().optional(),
        owner: z.enum(["gemini", "codex", "human"]).optional(),
        reviewer: z.enum(["gemini", "codex", "human", "none"]).optional(),
        dependsOn: z.array(z.string()).optional(),
        status: z.enum(["todo", "running", "in_review", "rework", "awaiting_human", "done", "blocked"]).optional(),
        acceptanceCriteria: z.string().optional(),
        verifyCommand: z.string().nullable().optional(),
        incrementRework: z.boolean().optional(),
        codexThreadId: z.string().nullable().optional(),
        artifacts: z.array(z.string()).optional(),
        createWorktree: z.boolean().optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const pid = resolveProjectId(ledger, args.project);
      let task = args.taskId && ledger.getTask(pid, args.taskId)
        ? ledger.updateTask(pid, args.taskId, {
            title: args.title,
            description: args.description,
            owner: args.owner,
            reviewer: args.reviewer,
            dependsOn: args.dependsOn,
            status: args.status as TaskStatus | undefined,
            acceptanceCriteria: args.acceptanceCriteria,
            verifyCommand: args.verifyCommand,
            incrementRework: args.incrementRework,
            codexThreadId: args.codexThreadId,
            artifacts: args.artifacts,
          })
        : ledger.createTask(pid, {
            id: args.taskId,
            title: args.title ?? "未命名任务",
            description: args.description,
            owner: args.owner,
            reviewer: args.reviewer,
            dependsOn: args.dependsOn,
            acceptanceCriteria: args.acceptanceCriteria,
            verifyCommand: args.verifyCommand,
            artifacts: args.artifacts,
          });

      if (args.createWorktree) {
        ledger.ensureWorktree(pid, task.id);
        task = ledger.getTask(pid, task.id)!;
      }

      return {
        content: [{ type: "text", text: summarizeText(task) }],
        structuredContent: task as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_message_post",
    {
      title: "Post Cross-Model Team Message",
      description:
        "Record a structured message in the shared cross-model communication feed (plan, challenge, proposal, review, rework, rebuttal, verdict, or human_note). Use `side` ('pro'|'con'|'branch_a'|'branch_b') for side-by-side debate or parallel research comparison.",
      inputSchema: {
        project: z.string().optional(),
        taskId: z.string().nullable().optional(),
        fromAgent: z.string().min(1).describe("e.g. 'Gemini (Architect)', 'Codex (Reviewer)', 'Human'"),
        toAgent: z.string().min(1).describe("e.g. 'Codex', 'Gemini', 'Team', 'Human'"),
        kind: z.enum(["plan", "challenge", "proposal", "review", "rework", "rebuttal", "verdict", "human_note", "system"]),
        round: z.number().int().min(1).optional(),
        side: z.enum(["pro", "con", "branch_a", "branch_b"]).nullable().optional(),
        content: z.string().min(1),
        refs: z.array(z.string()).optional().describe("Referenced file paths or evidence citations."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const pid = resolveProjectId(ledger, args.project);
      const msg = ledger.postMessage(pid, {
        taskId: args.taskId ?? null,
        fromAgent: args.fromAgent,
        toAgent: args.toAgent,
        kind: args.kind as MessageKind,
        round: args.round ?? 1,
        side: args.side ?? null,
        content: args.content,
        refs: args.refs ?? [],
      });
      return {
        content: [{ type: "text", text: summarizeText(msg) }],
        structuredContent: msg as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_verify_task",
    {
      title: "Run Sandboxed Deterministic Task Verification",
      description:
        "Execute the task's deterministic verification command (pytest, Rscript, stata, latexmk, python check, etc.) inside Duo-Team's command risk guard & sandbox (shell=false direct argv, stripped secrets, macOS Seatbelt). High-risk commands are blocked; custom/inline commands require explicit human approval (approveOnce or approveAlways) unless already whitelisted.",
      inputSchema: {
        project: z.string().optional(),
        taskId: z.string().min(1),
        overrideCommand: z.string().optional(),
        approveOnce: z.boolean().optional().describe("Approve a requires_approval command for this single run only."),
        approveAlways: z.boolean().optional().describe("Approve and add a requires_approval command to this project's whitelist."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ project, taskId, overrideCommand, approveOnce, approveAlways }) => {
      const pid = resolveProjectId(ledger, project);
      const result = await ledger.runVerification(pid, taskId, {
        overrideCommand,
        approveOnce,
        approveAlways,
      });
      return {
        content: [{ type: "text", text: summarizeText(result) }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_board_read",
    {
      title: "Read Project Board & State",
      description: "Read the full current state of a Duo-Team project: tasks DAG, messages, persisted runs, user model lock settings, and memory summary.",
      inputSchema: {
        project: z.string().optional(),
        includeCodexStatus: z.boolean().optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ project, includeCodexStatus }) => {
      const payload = await buildDashboardPayload(project, Boolean(includeCodexStatus));
      return {
        content: [{ type: "text", text: summarizeText(payload) }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  // 5. App-Only UI Tools
  server.registerTool(
    "ui_dashboard_state",
    {
      title: "Fetch UI Dashboard State",
      description: "App-only tool to refresh full workbench state (supports incremental knownRevision check to skip unchanged polls).",
      inputSchema: {
        project: z.string().optional(),
        includeCodexStatus: z.boolean().optional(),
        restartCodex: z.boolean().optional().describe("Restart codex app-server to pick up newly upgraded Codex CLI binaries & models."),
        knownRevision: z.number().int().optional().describe("Last revision seen by UI; if unchanged and not forcing Codex refresh, returns minimal { unchanged: true }."),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ project, includeCodexStatus, restartCodex, knownRevision }) => {
      if (restartCodex) {
        codexStatusCache = null;
        await bridge.reconnect().catch(() => undefined);
      }
      if (!includeCodexStatus && !restartCodex && typeof knownRevision === "number") {
        const targetProj = project ? ledger.getProject(project) : ledger.listProjects()[0] ?? null;
        if (targetProj && ledger.getRevision(targetProj.id) === knownRevision) {
          return {
            content: [{ type: "text", text: "unchanged" }],
            structuredContent: { unchanged: true, revision: knownRevision },
          };
        }
      }
      const payload = await buildDashboardPayload(project, Boolean(includeCodexStatus || restartCodex));
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "ui_update_model_config",
    {
      title: "Update Global or Project GPT Model & Subscription Controls",
      description: "App-only tool to configure GPT model, reasoning effort, lock flag, role routing, language, max parallel subagents, subscription tier profiles (Google AI Free/Pro/Ultra/Workspace & ChatGPT Auto/Plus/Pro/Team/Edu/Enterprise/Go), and collaboration mode.",
      inputSchema: {
        projectId: z.string().nullable().optional(),
        mode: z.enum(["plan_execute", "co_create", "parallel_research", "debate", "autonomous_team", "custom"]).optional(),
        defaultCodexModel: z.string().nullable().optional(),
        defaultCodexEffort: EFFORT_SCHEMA.nullable().optional(),
        lockCodexModel: z.boolean().optional(),
        roleModels: ROLE_MODELS_SCHEMA,
        language: z.enum(["zh-CN", "en", "auto"]).optional(),
        maxParallelCodex: z.number().int().min(1).max(8).optional(),
        defaultApprovalPolicy: z.enum(["on-request", "untrusted", "never"]).optional(),
        maxReworks: z.number().int().min(0).max(10).optional(),
        googlePlan: z.enum(["free", "pro", "ultra", "enterprise"]).optional(),
        chatgptPlan: z.enum(["auto", "free", "go", "plus", "pro", "team", "edu", "enterprise"]).optional(),
        applyTierDefaults: z.boolean().optional(),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async (args) => {
      let maxParallel = args.maxParallelCodex;
      let defaultEffort = args.defaultCodexEffort;
      let lockModel = args.lockCodexModel;

      if (args.applyTierDefaults) {
        const curGlobal = ledger.getGlobalSettings();
        const liveCodex = await getLiveCodexStatus(false).catch(() => null);
        const profile = resolveSubscriptionProfile({
          googlePlan: (args.googlePlan as GooglePlanTier | undefined) ?? curGlobal.googlePlan,
          chatgptPlan: (args.chatgptPlan as ChatGptPlanTier | undefined) ?? curGlobal.chatgptPlan,
          account: liveCodex?.account,
          rateLimits: liveCodex?.rateLimits,
        });
        maxParallel = profile.chatgpt.recommendedMaxParallel;
        defaultEffort = profile.chatgpt.defaultEffort;
        if (profile.chatgpt.tier === "plus" || profile.chatgpt.tier === "go" || profile.chatgpt.tier === "free") {
          // Enable adaptive smart routing on tighter tiers so simple tasks conserve quota automatically
          lockModel = false;
        }
      }

      ledger.updateGlobalSettings({
        defaultCodexModel: args.defaultCodexModel,
        defaultCodexEffort: defaultEffort,
        lockCodexModel: lockModel,
        roleModels: args.roleModels as RoleModelMap | undefined,
        language: args.language as TeamLanguage | undefined,
        maxParallelCodex: maxParallel,
        defaultApprovalPolicy: args.defaultApprovalPolicy,
        googlePlan: args.googlePlan as GooglePlanTier | undefined,
        chatgptPlan: args.chatgptPlan as ChatGptPlanTier | undefined,
      });
      if (args.projectId) {
        ledger.updateProject(args.projectId, {
          mode: args.mode as CollaborationMode | undefined,
          defaultCodexModel: args.defaultCodexModel,
          defaultCodexEffort: defaultEffort,
          lockCodexModel: lockModel,
          roleModels: args.roleModels as RoleModelMap | undefined,
          language: args.language as TeamLanguage | undefined,
          maxParallelCodex: maxParallel,
          defaultApprovalPolicy: args.defaultApprovalPolicy,
          maxReworks: args.maxReworks,
        });
      }
      const payload = await buildDashboardPayload(args.projectId ?? undefined, false);
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "ui_human_decision",
    {
      title: "Accept or Request Rework from UI",
      description: "App-only tool for human acceptance or rework feedback.",
      inputSchema: {
        projectId: z.string().min(1),
        taskId: z.string().min(1),
        decision: z.enum(["accept", "rework", "block"]),
        note: z.string().optional(),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ projectId, taskId, decision, note }) => {
      const status: TaskStatus = decision === "accept" ? "done" : decision === "rework" ? "rework" : "blocked";
      ledger.updateTask(projectId, taskId, {
        status,
        incrementRework: decision === "rework",
      });
      ledger.postMessage(projectId, {
        taskId,
        fromAgent: "Human",
        toAgent: "Team",
        kind: decision === "accept" ? "verdict" : "rework",
        content: note?.trim() || (decision === "accept" ? "人工验收通过。" : decision === "rework" ? "人工退回返工。" : "人工暂停阻塞此任务。"),
      });
      const payload = await buildDashboardPayload(projectId, false);
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "ui_check_codex_update",
    {
      title: "Check Codex CLI Update",
      description: "App-only tool to check whether a newer official Codex CLI release is available.",
      inputSchema: {},
      _meta: { ui: { visibility: ["app"] } },
    },
    async () => {
      const check = await checkCodexUpdate();
      return {
        content: [{ type: "text", text: check.message }],
        structuredContent: check as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "ui_upgrade_codex_cli",
    {
      title: "Start or Poll Async Codex CLI Upgrade",
      description: "App-only tool to start non-blocking Codex CLI upgrade or poll live job status/output, auto-reloading models on completion.",
      inputSchema: {
        action: z.enum(["start", "poll"]).optional(),
        projectId: z.string().nullable().optional(),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ action, projectId }) => {
      const job =
        action === "poll"
          ? getUpgradeJobState()
          : await startCodexUpgradeAsync(async () => {
              codexStatusCache = null;
              await bridge.reconnect().catch(() => undefined);
            });
      const dashboard =
        job.status === "succeeded"
          ? await buildDashboardPayload(projectId ?? undefined, true)
          : null;
      return {
        content: [{ type: "text", text: job.message || job.status }],
        structuredContent: {
          job,
          dashboard,
        } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_schedule_plan",
    {
      title: "Analyze DAG Waves, Critical Path, Stalls & Adaptive Routing",
      description:
        "Intelligent scheduler analysis inspired by Orkestra, Gas Town, and Symphony: detects dependency cycles, computes parallel DAG waves and critical path, flags stalled threads or exhausted rework loops, and generates adaptive model/effort routing recommendations (strictly honoring user model lock when enabled).",
      inputSchema: {
        project: z.string().optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ project }) => {
      const payload = await buildDashboardPayload(project, false, true);
      return {
        content: [{ type: "text", text: summarizeText(payload.schedule) }],
        structuredContent: payload.schedule as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_auto_dispatch",
    {
      title: "Auto-Dispatch Next Ready DAG Wave to Codex Subagents",
      description:
        "Automatically dispatch all currently ready Codex-owned tasks in the active DAG wave up to maxParallelCodex. Injects shared .duo-team/memory.md context, upstream dependency artifacts, Chinese collaboration rules, optional Git worktree isolation for parallel writes, and honors user model locks or adaptive routing.",
      inputSchema: {
        project: z.string().optional(),
        useWorktreeForGit: z.boolean().optional().describe("Auto-create isolated git worktree per parallel Codex task if project is a git repo (default true when >1 task dispatched)."),
        limit: z.number().int().min(1).max(8).optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ project, useWorktreeForGit, limit }) => {
      const pid = resolveProjectId(ledger, project);
      const proj = ledger.getProject(pid)!;
      reconcileProject(pid);
      if (quotaCircuitOpenUntil > Date.now()) return quotaRejected(quotaCircuitReason);

      const payload = await buildDashboardPayload(pid, true);
      if (quotaCircuitOpenUntil > Date.now()) return quotaRejected(quotaCircuitReason);
      if (payload.codex.rateLimitReadRejected) {
        openQuotaCircuit(CODEX_RATE_LIMIT_REASON);
        return quotaRejected(quotaCircuitReason);
      }
      const quota = payload.subscriptionProfile.chatgpt.quota;
      if (quota.ordinaryUsageAllowed === false || quota.effectiveRemainingPercent === 0) {
        const now = Date.now();
        const resetsAt = Math.max(0, ...[quota.primary, quota.secondary]
          .filter((window) => window?.remainingPercent === 0)
          .map((window) => (window?.resetsAt ?? 0) * 1000));
        openQuotaCircuit("Codex 账户额度已耗尽，已暂停自动派发。", resetsAt > now ? resetsAt : now + 60_000);
        return quotaRejected(quotaCircuitReason);
      }
      const schedule = payload.schedule;

      if (schedule.cycles.length > 0) {
        throw new Error(`存在依赖死锁环（${schedule.cycles.map((c) => c.join("→")).join("; ")}），请先修复任务依赖再调度。`);
      }

      const runningNowThreads = activeThreads();
      const runningNow = runningNowThreads.length;
      const slotsAvailable = Math.max(0, proj.maxParallelCodex - runningNow - inFlightSpawns);
      const maxBatch = Math.min(slotsAvailable, limit ?? slotsAvailable);

      const recMap = new Map(schedule.recommendations.map((r) => [r.taskId, r]));
      const readyCodexTasks = payload.tasks
        .filter((t) => schedule.readyTasks.includes(t.id) && t.owner === "codex")
        .sort((a, b) => (recMap.get(b.id)?.priorityScore ?? 0) - (recMap.get(a.id)?.priorityScore ?? 0));

      if (readyCodexTasks.length === 0) {
        const readyGemini = payload.tasks.filter((t) => schedule.readyTasks.includes(t.id) && t.owner === "gemini").map((t) => t.id);
        const msg = readyGemini.length
          ? `当前波次没有待启动的 Codex 任务；有 ${readyGemini.length} 个 Gemini 就绪任务（${readyGemini.join(", ")}）可由 Antigravity 直接推进。`
          : "当前没有可自动派发的就绪 Codex 任务。";
        return {
          content: [{ type: "text", text: msg }],
          structuredContent: { dispatched: [], failed: [], skippedReason: msg, readyGemini },
        };
      }

      if (maxBatch <= 0) {
        throw new Error(`已达到最大并行 Subagent 上限（当前运行 ${runningNow + inFlightSpawns}/${proj.maxParallelCodex}）。请等待完成或在工作台调大并行上限。`);
      }

      // Apply persistent marathon slot budget & fast-lane reservation BEFORE atomic claim
      const activePersistentNow = runningNowThreads.filter((t) => isPersistentEffort(t.effort)).length;
      const configuredPersistentCap = schedule.persistentSummary.persistentSlotCap;
      // If user explicitly locked persistent on a plan with slotCap=0, allow 1 slot rather than deadlocking all tasks
      const effectivePersistentCap = configuredPersistentCap > 0 ? configuredPersistentCap : 1;
      let persistentSlotsLeft = Math.max(0, effectivePersistentCap - activePersistentNow);
      const taskConfigPlan = new Map<string, ReturnType<TeamLedger["resolveCodexConfig"]>>();
      const eligibleTaskIds: string[] = [];
      const deferredPersistent: Array<{ taskId: string; title: string; reason: string }> = [];

      for (const t of readyCodexTasks) {
        const rec = recMap.get(t.id);
        const resolvedCfg = ledger.resolveCodexConfig({
          projectId: pid,
          role: `${t.title} ${t.description}`,
          requestedModel: rec?.recommendedModel ?? undefined,
          requestedEffort: rec?.recommendedEffort ?? undefined,
        });
        taskConfigPlan.set(t.id, resolvedCfg);
        if (isPersistentEffort(resolvedCfg.effort)) {
          if (persistentSlotsLeft > 0) {
            persistentSlotsLeft -= 1;
            eligibleTaskIds.push(t.id);
          } else {
            deferredPersistent.push({
              taskId: t.id,
              title: t.title,
              reason: `已达长程 persistent 并发上限 (${activePersistentNow}/${effectivePersistentCap})，暂缓派发以保留快车道与额度余量`,
            });
          }
        } else {
          eligibleTaskIds.push(t.id);
        }
      }

      if (eligibleTaskIds.length === 0) {
        const msg = `当前 ${deferredPersistent.length} 个就绪任务均为 persistent 长程任务，已达并发槽位上限 (${activePersistentNow}/${effectivePersistentCap})，暂缓派发以保护快车道与订阅配额。`;
        return {
          content: [{ type: "text", text: msg }],
          structuredContent: { dispatched: [], failed: [], deferredPersistent, skippedReason: msg },
        };
      }

      const pinnedMemories = ledger.searchMemoryItems(pid, { pinnedOnly: true, limit: 12 });
      const pinnedFiles = ledger.listPinnedFiles(pid);
      const projectMap = buildSmartProjectMap(proj.rootPath, 1800);
      const memorySnippet = payload.memory.content.slice(0, 1400);

      const batchHasPersistent = eligibleTaskIds
        .slice(0, maxBatch)
        .some((id) => isPersistentEffort(taskConfigPlan.get(id)?.effort));

      // Atomic SQLite BEGIN IMMEDIATE task claim BEFORE spawning Codex (honors priority order + 6h rolling lease for persistent)
      const claimedBatch = ledger.claimReadyTasks(pid, {
        owner: "codex",
        limit: maxBatch,
        claimedBy: serverInstanceId,
        leaseMs: batchHasPersistent ? 6 * 60 * 60 * 1000 : 30 * 60 * 1000,
        taskIds: eligibleTaskIds,
      });

      if (claimedBatch.length === 0) {
        const msg = "所有就绪 Codex 任务已被并发调度器原子认领，本次未重复派发。";
        return {
          content: [{ type: "text", text: msg }],
          structuredContent: { dispatched: [], failed: [], deferredPersistent, skippedReason: msg, alreadyClaimed: true },
        };
      }

      const wantWorktree = useWorktreeForGit ?? claimedBatch.length > 1;

      inFlightSpawns += claimedBatch.length;
      const settled = await Promise.allSettled(
        claimedBatch.map(async ({ task, claimToken, previousStatus }) => {
          const inFlightKey = `${pid}:${task.id}:${claimToken}`;
          inFlightTaskIds.add(inFlightKey);
          try {
            let cwd = proj.rootPath;
            if (wantWorktree) {
              try {
                const wt = ledger.ensureWorktree(pid, task.id);
                cwd = wt.worktreePath;
              } catch {
                // Non-git project (e.g. academic paper folder) -> run cleanly in project root
              }
            }

            const rec = recMap.get(task.id);
            const resolvedCfg =
              taskConfigPlan.get(task.id) ??
              ledger.resolveCodexConfig({
                projectId: pid,
                role: `${task.title} ${task.description}`,
                requestedModel: rec?.recommendedModel ?? undefined,
                requestedEffort: rec?.recommendedEffort ?? undefined,
              });
            const taskPersistent = isPersistentEffort(resolvedCfg.effort);

            const upstreamRefs = task.dependsOn
              .map((depId) => payload.tasks.find((x) => x.id === depId))
              .filter((x): x is NonNullable<typeof x> => Boolean(x))
              .map((x) => `- ${x.id}「${x.title}」产物：${x.artifacts.length ? x.artifacts.join("、") : "见工作区"}`);

            const pinnedMemLines = pinnedMemories.map((m) => `- [${m.category}] ${m.title}：${m.content}`);
            const pinnedFileLines = pinnedFiles.map((f) => `- ${f.relPath}${f.note ? `（${f.note}）` : ""}`);

            const prompt = [
              `【CrossCanto 智能波次调度 · 任务 ${task.id}${taskPersistent ? " · ∞ Persistent 长程模式" : ""}】`,
              `任务标题：${task.title}`,
              task.description ? `详细要求：${task.description}` : "",
              task.acceptanceCriteria ? `验收标准：${task.acceptanceCriteria}` : "",
              task.verifyCommand ? `自动验收命令：\`${task.verifyCommand}\`（请在交付前自行确认通过）` : "",
              task.artifacts.length ? `预期交付文件：${task.artifacts.join("、")}` : "",
              upstreamRefs.length ? `上游依赖完成情况：\n${upstreamRefs.join("\n")}` : "",
              pinnedFileLines.length ? `用户置顶焦点文件（请优先参考）：\n${pinnedFileLines.join("\n")}` : "",
              pinnedMemLines.length ? `置顶核心记忆与避坑约束：\n${pinnedMemLines.join("\n")}` : "",
              `项目结构与符号地图：\n${projectMap.outline}`,
              memorySnippet ? `共享记忆补充（.duo-team/memory.md）：\n${memorySnippet}` : "",
              "请全程使用简体中文汇报执行过程、关键结论与文件改动清单。",
            ]
              .filter(Boolean)
              .join("\n\n");

            const snap = await bridge.spawnTask({
              prompt,
              cwd,
              projectId: pid,
              role: `${task.id} · ${task.title.slice(0, 24)}`,
              taskId: task.id,
              claimToken,
              model: resolvedCfg.model,
              effort: resolvedCfg.effort,
              sandbox: "workspace-write",
              approvalPolicy: resolvedCfg.approvalPolicy,
              developerInstructions: buildLanguageDeveloperInstructions(resolvedCfg.language, undefined, taskPersistent),
              async: true,
            });

            const bound = ledger.bindTaskThread(pid, task.id, claimToken, snap.threadId);
            if (snap.status === "failed" || snap.status === "interrupted") {
              if (bound) handleThreadUpdate({ ...snap, projectId: pid, taskId: task.id, claimToken });
              throw new Error(snap.lastError ?? "Codex 线程在派发完成前已退出。");
            }
            if (!bound) {
              if (snap.status === "running" || snap.status === "waiting_approval") {
                await bridge.interrupt(snap.threadId).catch(() => undefined);
              }
              throw new Error("认领已失效，线程未绑定到任务。");
            }
            threadProjectMap.set(snap.threadId, pid);
            ledger.saveRun(pid, {
              threadId: snap.threadId,
              taskId: task.id,
              role: snap.role,
              model: snap.model,
              effort: snap.effort,
              cwd: snap.cwd,
              status: snap.status,
              lastSummary: snap.reasoningSummary.slice(-1500),
              finalOutput: snap.latestOutput.slice(-8000),
              updatedAt: snap.updatedAt,
            });
            ledger.postMessage(pid, {
              taskId: task.id,
              fromAgent: "Scheduler (智能调度)",
              toAgent: `Codex (${snap.model ?? "默认"}${snap.effort ? `/${snap.effort}` : ""})`,
              kind: "system",
              content: `已原子认领并派发任务 ${task.id}「${task.title}」\n路由理由：${rec?.reason ?? "默认策略"}`,
            });

            return { taskId: task.id, threadId: snap.threadId, claimToken, model: snap.model, effort: snap.effort, cwd, reason: rec?.reason };
          } catch (err) {
            if (isRateLimitError(err)) {
              openQuotaCircuit(CODEX_RATE_LIMIT_REASON);
              recoverThreadTask(pid, task.id, claimToken, { reason: "触发 Codex 额度熔断", rateLimited: true });
            } else {
              ledger.releaseTaskClaim(pid, task.id, claimToken, previousStatus);
            }
            throw new Error(`任务 ${task.id} 派发失败：${err instanceof Error ? err.message : String(err)}`);
          } finally {
            inFlightSpawns = Math.max(0, inFlightSpawns - 1);
            inFlightTaskIds.delete(inFlightKey);
          }
        })
      );

      const dispatched = settled
        .filter((r): r is PromiseFulfilledResult<{ taskId: string; threadId: string; claimToken: string; model: string | null; effort: string | null; cwd: string; reason: string | undefined }> => r.status === "fulfilled")
        .map((r) => r.value);
      const failed = settled
        .filter((r): r is PromiseRejectedResult => r.status === "rejected")
        .map((r) => (r.reason instanceof Error ? r.reason.message : String(r.reason)));

      const refreshed = await buildDashboardPayload(pid, false);
      return {
        content: [
          {
            type: "text",
            text: `已原子并发派发 ${dispatched.length} 个就绪 Codex 任务${failed.length ? `（${failed.length} 个派发失败）` : ""}${deferredPersistent.length ? `（${deferredPersistent.length} 个长程 persistent 任务已排队保留快车道）` : ""}：\n${summarizeText({ dispatched, failed, deferredPersistent })}`,
          },
        ],
        structuredContent: { dispatched, failed, deferredPersistent, dashboard: refreshed } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_self_heal",
    {
      title: "Verify Task & Auto-Trigger Self-Healing Rework Loop",
      description:
        "Run deterministic task verification (verifyCommand + artifact check). If it fails and reworkCount < maxReworks, automatically feeds structured error telemetry back to the task's Codex thread for self-healing rework; if rework limit is exceeded, escalates to awaiting_human.",
      inputSchema: {
        project: z.string().optional(),
        taskId: z.string().min(1),
        overrideCommand: z.string().optional(),
        approveOnce: z.boolean().optional(),
        approveAlways: z.boolean().optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ project, taskId, overrideCommand, approveOnce, approveAlways }) => {
      const pid = resolveProjectId(ledger, project);
      const task = ledger.getTask(pid, taskId);
      if (!task) throw new Error(`任务不存在: ${taskId}`);

      const verify = await ledger.runVerification(pid, taskId, { overrideCommand, approveOnce, approveAlways });
      if (verify.blocked) {
        ledger.postMessage(pid, {
          taskId,
          fromAgent: "VerifyGuard (安全守卫)",
          toAgent: "Human",
          kind: "challenge",
          content: `任务 ${taskId} 的验收命令已被安全守卫拦截：${verify.riskReason ?? "高危命令"}\n命令：\`${verify.command}\``,
        });
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: `任务 ${taskId} 验收命令被安全守卫拦截：${verify.riskReason}` }],
          structuredContent: { action: "blocked_by_guard", verify, dashboard } as unknown as Record<string, unknown>,
        };
      }

      if (verify.requiresApproval) {
        ledger.postMessage(pid, {
          taskId,
          fromAgent: "VerifyGuard (安全守卫)",
          toAgent: "Human",
          kind: "challenge",
          content: `任务 ${taskId} 的验收命令需人工确认后执行（${verify.riskReason ?? "自定义命令"}）：\`${verify.command}\`\n请在工作台点击「仅本次放行」或「加入项目白名单」。`,
        });
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: `任务 ${taskId} 验收命令等待人工审批：${verify.command}` }],
          structuredContent: { action: "awaiting_verify_approval", verify, dashboard } as unknown as Record<string, unknown>,
        };
      }

      if (verify.passed) {
        ledger.updateTask(pid, taskId, { status: task.reviewer === "none" ? "done" : "in_review" });
        ledger.postMessage(pid, {
          taskId,
          fromAgent: "Verifier (自动验收)",
          toAgent: "Team",
          kind: "review",
          content: `任务 ${taskId} 确定性验收已通过${verify.command ? `（${verify.command}, exit=0）` : ""}，已转入${task.reviewer === "none" ? "已完成" : "独立复核"}。`,
        });
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: `任务 ${taskId} 验收通过！` }],
          structuredContent: { action: "passed", verify, dashboard } as unknown as Record<string, unknown>,
        };
      }

      if (task.reworkCount >= task.maxReworks) {
        ledger.updateTask(pid, taskId, { status: "awaiting_human" });
        ledger.postMessage(pid, {
          taskId,
          fromAgent: "Verifier (自动验收)",
          toAgent: "Human",
          kind: "challenge",
          content: `任务 ${taskId} 验收未通过且已达到最大自动自愈轮数 (${task.reworkCount}/${task.maxReworks})，已暂停并交由你决策。\nstderr: ${verify.stderr.slice(-600)}`,
        });
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: `任务 ${taskId} 已达自愈上限，已升级为等待人工决策。` }],
          structuredContent: { action: "escalated_to_human", verify, dashboard } as unknown as Record<string, unknown>,
        };
      }

      // Auto-trigger self-healing rework
      const healPrompt = buildSelfHealPrompt(task, verify);
      ledger.updateTask(pid, taskId, { status: "rework", incrementRework: true });
      ledger.postMessage(pid, {
        taskId,
        fromAgent: "Verifier (自愈调度)",
        toAgent: task.owner === "codex" ? "Codex" : "Gemini",
        kind: "rework",
        round: task.reworkCount + 1,
        content: healPrompt,
      });

      let thread: ThreadSnapshot | null = null;
      if (task.owner === "codex" && task.codexThreadId) {
        thread = await bridge.sendMessage(task.codexThreadId, {
          text: healPrompt,
          cwd: task.worktreePath ?? ledger.getProject(pid)!.rootPath,
          steerIfRunning: true,
          async: true,
        });
        ledger.updateTask(pid, taskId, { status: "running" });
      }

      const dashboard = await buildDashboardPayload(pid, false);
      return {
        content: [
          {
            type: "text",
            text: thread
              ? `任务 ${taskId} 验收未通过，已自动将错误日志打回原 Codex 线程 (${thread.threadId.slice(0, 8)}) 进行第 ${task.reworkCount + 1} 轮自愈修复！`
              : `任务 ${taskId} 验收未通过，已生成第 ${task.reworkCount + 1} 轮自愈诊断记录并标记为 rework。`,
          },
        ],
        structuredContent: { action: "self_healing", verify, thread, dashboard } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_memory_search",
    {
      title: "Search Structured Project Memory (FTS5)",
      description:
        "Search or list tiered project memory items (decisions, pitfalls/anti-loop lessons, facts, conventions) via local SQLite FTS5 + substring hybrid retrieval. Use before planning or debugging to avoid repeating past mistakes.",
      inputSchema: {
        project: z.string().optional(),
        query: z.string().optional().describe("Keyword query (Chinese or English). Omit to list recent/pinned memories."),
        category: z.enum(["all", "decision", "pitfall", "fact", "convention"]).optional(),
        pinnedOnly: z.boolean().optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ project, query, category, pinnedOnly }) => {
      const pid = resolveProjectId(ledger, project);
      const items = ledger.searchMemoryItems(pid, {
        query,
        category: (category ?? "all") as MemoryCategory | "all",
        pinnedOnly: Boolean(pinnedOnly),
      });
      return {
        content: [{ type: "text", text: summarizeText({ count: items.length, items }) }],
        structuredContent: { count: items.length, items },
      };
    }
  );

  server.registerTool(
    "team_memory_add",
    {
      title: "Save or Pin Structured Project Memory",
      description:
        "Persist a structured decision, pitfall (anti-loop lesson), fact, or convention into the project's local SQLite FTS5 memory store and auto-sync .duo-team/memory.md. Pin critical memories so they are auto-injected into every dispatched Codex subagent.",
      inputSchema: {
        project: z.string().optional(),
        action: z.enum(["add", "toggle_pin", "delete"]).optional(),
        memoryId: z.string().optional().describe("Required for toggle_pin or delete."),
        category: z.enum(["decision", "pitfall", "fact", "convention"]).optional(),
        title: z.string().optional(),
        content: z.string().optional(),
        tags: z.array(z.string()).optional(),
        pinned: z.boolean().optional(),
        sourceAgent: z.string().optional(),
        refs: z.array(z.string()).optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const pid = resolveProjectId(ledger, args.project);
      const act = args.action ?? "add";
      if (act === "toggle_pin") {
        if (!args.memoryId) throw new Error("toggle_pin 需要 memoryId");
        const item = ledger.toggleMemoryPin(pid, args.memoryId, args.pinned);
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: summarizeText(item) }],
          structuredContent: { item, dashboard } as unknown as Record<string, unknown>,
        };
      }
      if (act === "delete") {
        if (!args.memoryId) throw new Error("delete 需要 memoryId");
        const deleted = ledger.deleteMemoryItem(pid, args.memoryId);
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: summarizeText({ deleted }) }],
          structuredContent: { deleted, dashboard } as unknown as Record<string, unknown>,
        };
      }
      if (!args.title?.trim() || !args.content?.trim()) {
        throw new Error("新增记忆需要填写 title 和 content");
      }
      const item = ledger.addMemoryItem(pid, {
        category: (args.category ?? "decision") as MemoryCategory,
        title: args.title,
        content: args.content,
        tags: args.tags,
        pinned: args.pinned ?? false,
        sourceAgent: args.sourceAgent ?? "Team",
        refs: args.refs,
      });
      const dashboard = await buildDashboardPayload(pid, false);
      return {
        content: [{ type: "text", text: summarizeText(item) }],
        structuredContent: { item, dashboard } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_project_map",
    {
      title: "Generate Smart Repo & Research Project Map",
      description:
        "Generate an Aider-inspired compact structural map of the project workspace (code exports/classes/functions, LaTeX sections, Markdown outlines, Stata/R scripts, data files) plus user-pinned focus files so Gemini and Codex share exact structural awareness without wasting tokens.",
      inputSchema: {
        project: z.string().optional(),
        maxChars: z.number().int().min(800).max(12000).optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async ({ project, maxChars }) => {
      const pid = resolveProjectId(ledger, project);
      const proj = ledger.getProject(pid)!;
      const map = buildSmartProjectMap(proj.rootPath, maxChars ?? 4200);
      const pinnedFiles = ledger.listPinnedFiles(pid);
      const payload = { project: proj.name, rootPath: proj.rootPath, pinnedFiles, map };
      return {
        content: [{ type: "text", text: `${map.outline}\n\nPinned Files: ${pinnedFiles.map((f) => f.relPath).join(", ") || "None"}` }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_workflow_preset",
    {
      title: "Manage & Apply Custom Workflow Presets",
      description:
        "List, save, or apply project-level custom workflow presets stored in .duo-team/workflows/*.json. Applying a preset switches the project to custom mode, sets optional roleModels/maxReworks, and instantiates all DAG stage tasks cleanly.",
      inputSchema: {
        project: z.string().optional(),
        action: z.enum(["list", "save", "apply"]),
        presetId: z.string().optional().describe("Preset ID (required for save and apply)."),
        name: z.string().optional().describe("Human-readable preset name (for save)."),
        description: z.string().optional(),
        roleModels: ROLE_MODELS_SCHEMA,
        maxReworks: z.number().int().min(0).max(10).optional(),
        stages: z
          .array(
            z.object({
              id: z.string().min(1),
              title: z.string().min(1),
              description: z.string().optional(),
              owner: z.enum(["gemini", "codex", "human"]),
              reviewer: z.enum(["gemini", "codex", "human", "none"]).optional(),
              dependsOn: z.array(z.string()).optional(),
              acceptanceCriteria: z.string().optional(),
              verifyCommand: z.string().nullable().optional(),
              artifacts: z.array(z.string()).optional(),
            })
          )
          .optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const pid = resolveProjectId(ledger, args.project);
      if (args.action === "list") {
        const presets = ledger.listWorkflowPresets(pid);
        return {
          content: [{ type: "text", text: summarizeText({ count: presets.length, presets }) }],
          structuredContent: { count: presets.length, presets },
        };
      }
      if (args.action === "save") {
        if (!args.presetId || !args.stages?.length) {
          throw new Error("save 预设必须提供 presetId 和至少一个 stage");
        }
        const preset = ledger.saveWorkflowPreset(pid, {
          id: args.presetId,
          name: args.name ?? args.presetId,
          description: args.description,
          roleModels: args.roleModels as RoleModelMap | undefined,
          maxReworks: args.maxReworks,
          stages: args.stages as CustomWorkflowStage[],
        });
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: summarizeText(preset) }],
          structuredContent: { preset, dashboard } as unknown as Record<string, unknown>,
        };
      }
      if (!args.presetId) throw new Error("apply 预设必须提供 presetId");
      const applied = ledger.applyWorkflowPreset(pid, args.presetId);
      const dashboard = await buildDashboardPayload(pid, false);
      return {
        content: [{ type: "text", text: `已套用自定义工作流「${applied.preset.name}」，创建了 ${applied.createdTasks.length} 个任务。` }],
        structuredContent: { ...applied, dashboard } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "ui_toggle_pin_file",
    {
      title: "Pin or Unpin Focus File for Team Context",
      description: "App-only tool to pin/unpin a workspace file so it is auto-injected into dispatched Codex & Gemini contexts.",
      inputSchema: {
        projectId: z.string().min(1),
        relPath: z.string().min(1),
        pinned: z.boolean(),
        note: z.string().optional(),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ projectId, relPath, pinned, note }) => {
      const pinnedFiles = ledger.setPinnedFile(projectId, relPath, pinned, note ?? "");
      const dashboard = await buildDashboardPayload(projectId, false);
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: { pinnedFiles, dashboard } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "ui_workspace_inspect",
    {
      title: "Inspect Project Tree, Smart Map, Git Changes & Local Toolchain",
      description: "App-only tool to inspect nested project file tree, compact symbol/outline map, git status/diff/worktrees, pinned files, and local research/dev tools.",
      inputSchema: {
        projectId: z.string().nullable().optional(),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ projectId }) => {
      if (!toolchainCache) toolchainCache = probeLocalToolchain();
      const proj = projectId ? ledger.getProject(projectId) : ledger.listProjects()[0] ?? null;
      const workspace = proj ? inspectWorkspaceChanges(proj.rootPath) : null;
      const gitStatusMap = new Map<string, string>(
        (workspace?.changedFiles ?? []).map((f) => [f.path, f.status])
      );
      const projectTree = proj ? buildProjectTree(proj.rootPath, { maxDepth: 4, maxEntries: 450, gitStatusMap }) : null;
      const projectMap = proj ? buildSmartProjectMap(proj.rootPath, 4200) : null;
      const pinnedFiles = proj ? ledger.listPinnedFiles(proj.id) : [];
      const deliverables = proj ? scanWorkspaceDeliverables(proj.rootPath, 30) : [];
      const payload = { workspace, projectTree, projectMap, pinnedFiles, deliverables, toolchain: toolchainCache };
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  // 6. Swarm × Duo-Team Multi-Gemini × Multi-GPT Bridge & Rich Inspector Tools
  server.registerTool(
    "team_swarm_sync",
    {
      title: "Sync Antigravity Swarm Roster, Overview & Cross-Model File Locks",
      description:
        "Bridge Antigravity's native /swarm (Multi-Gemini workers) with Duo-Team (Multi-GPT Codex subagents): register/update Swarm members, claim or release atomic cross-model file write locks, inspect hybrid Gemini+GPT status, and optionally mirror the hybrid roster into Antigravity Swarm's plan.json.",
      inputSchema: {
        project: z.string().optional(),
        action: z.enum(["register", "update_member", "status", "sync_overview", "claim_files", "renew_locks", "release_files"]),
        sessionId: z.string().optional(),
        title: z.string().optional(),
        goal: z.string().optional(),
        coordinatorName: z.string().optional(),
        planPath: z.string().nullable().optional().describe("Optional strictly-contained path to Swarm coordinator's .system_generated/swarm/plan.json"),
        memberName: z.string().optional().describe("Required for update_member, claim_files, renew_locks, and release_files."),
        engine: z.enum(["gemini", "codex"]).optional(),
        role: z.string().optional(),
        model: z.string().optional(),
        workspaceMode: z.enum(["inherit", "share", "branch"]).optional(),
        status: z.enum(["working", "waiting", "done", "blocked", "stopped"]).optional(),
        focus: z.string().optional(),
        paths: z.array(z.string()).optional().describe("Workspace file paths to claim/renew/release or assign to member."),
        leaseMinutes: z.number().positive().max(1440).optional().describe("File lock lease TTL in minutes (default 15). Expired locks auto-reclaim."),
        note: z.string().optional(),
        members: z
          .array(
            z.object({
              name: z.string().min(1),
              engine: z.enum(["gemini", "codex"]).optional(),
              role: z.string().optional(),
              model: z.string().optional(),
              workspaceMode: z.enum(["inherit", "share", "branch"]).optional(),
              status: z.enum(["working", "waiting", "done", "blocked", "stopped"]).optional(),
              focus: z.string().optional(),
              ownedPaths: z.array(z.string()).optional(),
              threadId: z.string().nullable().optional(),
            })
          )
          .optional(),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const pid = resolveProjectId(ledger, args.project);

      if (args.action === "claim_files") {
        if (!args.memberName || !args.paths?.length) {
          throw new Error("claim_files 需要提供 memberName 和 paths");
        }
        const leaseMs = args.leaseMinutes ? Math.round(args.leaseMinutes * 60 * 1000) : 15 * 60 * 1000;
        const res = ledger.claimFileLocks(pid, args.memberName, args.engine ?? "gemini", args.paths, args.note ?? "", leaseMs);
        const swarm = ledger.getSwarmState(pid);
        return {
          content: [{ type: "text", text: summarizeText({ ...res, swarm }) }],
          structuredContent: { ...res, swarm } as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "renew_locks") {
        if (!args.memberName) throw new Error("renew_locks 需要提供 memberName");
        const leaseMs = args.leaseMinutes ? Math.round(args.leaseMinutes * 60 * 1000) : 15 * 60 * 1000;
        const renewed = ledger.renewFileLocks(pid, args.memberName, args.paths, leaseMs);
        const swarm = ledger.getSwarmState(pid);
        return {
          content: [{ type: "text", text: summarizeText({ renewed, swarm }) }],
          structuredContent: { renewed, swarm } as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "release_files") {
        if (!args.memberName) throw new Error("release_files 需要提供 memberName");
        const releasedCount = ledger.releaseFileLocks(pid, args.memberName, args.paths);
        const swarm = ledger.getSwarmState(pid);
        return {
          content: [{ type: "text", text: summarizeText({ releasedCount, swarm }) }],
          structuredContent: { releasedCount, swarm } as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "register") {
        const swarm = ledger.upsertSwarmSession(pid, {
          sessionId: args.sessionId,
          title: args.title,
          goal: args.goal,
          coordinatorName: args.coordinatorName,
          planPath: args.planPath,
          members: args.members?.map((m) => ({
            ...m,
            status: m.status as SwarmMemberStatus | undefined,
          })),
        });
        const overview = swarm.planPath ? syncSwarmOverviewPlan(swarm) : { synced: false };
        ledger.postMessage(pid, {
          fromAgent: `Swarm (${swarm.coordinatorName})`,
          toAgent: "Team",
          kind: "system",
          content: `已接入 Antigravity Swarm「${swarm.title || swarm.sessionId}」，当前登记 ${swarm.members.length} 名成员（支持 Multi-Gemini × Multi-GPT 联动）。`,
        });
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: summarizeText({ swarm, overview }) }],
          structuredContent: { swarm, overview, dashboard } as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "update_member") {
        if (!args.memberName) throw new Error("update_member 需要提供 memberName");
        const swarm = ledger.upsertSwarmSession(pid, {
          members: [
            {
              name: args.memberName,
              engine: args.engine ?? "gemini",
              role: args.role,
              model: args.model,
              workspaceMode: args.workspaceMode,
              status: (args.status as SwarmMemberStatus | undefined) ?? "working",
              focus: args.focus,
              ownedPaths: args.paths,
            },
          ],
        });
        return {
          content: [{ type: "text", text: summarizeText(swarm) }],
          structuredContent: { swarm } as unknown as Record<string, unknown>,
        };
      }

      // status or sync_overview
      const swarm = ledger.getSwarmState(pid);
      const projThreads = bridge
        .listThreads()
        .filter((t) => (t.projectId ?? threadProjectMap.get(t.threadId) ?? ledger.findProjectByPath(t.cwd)?.id ?? null) === pid);
      const mergedMembers = [
        ...swarm.members.filter((m) => m.engine === "gemini"),
        ...projThreads.map((t) => ({
          name: `gpt-${t.threadId.slice(0, 6)}`,
          engine: "codex" as const,
          role: t.role,
          model: t.model ?? "codex",
          workspaceMode: "share" as const,
          status: (t.status === "running" || t.status === "waiting_approval" ? "working" : t.status === "completed" ? "done" : "waiting") as SwarmMemberStatus,
          focus: t.activities[t.activities.length - 1]?.title ?? t.role,
          ownedPaths: t.producedArtifacts.map((a) => a.path),
          threadId: t.threadId,
          updatedAt: t.updatedAt,
        })),
      ];
      const hybridState = { ...swarm, members: mergedMembers };
      const overview = args.action === "sync_overview" ? syncSwarmOverviewPlan(hybridState) : undefined;
      return {
        content: [{ type: "text", text: summarizeText({ swarm: hybridState, overview }) }],
        structuredContent: { swarm: hybridState, overview } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_swarm_relay",
    {
      title: "Bidirectional Relay Between Gemini Swarm Workers & GPT Codex Subagents",
      description:
        "Enable direct Multi-Gemini × Multi-GPT communication: 'to_gpt' lets any Gemini Swarm worker steer/message a GPT Codex thread (or spawn a new one with file-lock awareness); 'to_swarm' pulls recent GPT/Codex outputs, deliverables (PPT/Word/TeX/PDF/Images) and generates a ready-to-post Swarm Board Digest.",
      inputSchema: {
        project: z.string().optional(),
        action: z.enum(["to_gpt", "to_swarm"]),
        fromMember: z.string().optional().describe("Gemini Swarm member name (e.g. '@researcher-1'), used for to_gpt."),
        threadId: z.string().optional().describe("Target GPT thread ID for to_gpt; omit to spawn a new GPT worker or match role."),
        role: z.string().optional().describe("Role title if spawning a new GPT worker via to_gpt."),
        prompt: z.string().optional().describe("Instruction / review / challenge text for to_gpt."),
        sandbox: z.enum(["read-only", "workspace-write"]).optional(),
        async: z.boolean().optional(),
        mentionTarget: z.string().optional().describe("Swarm board @mention prefix for to_swarm digest (default '@coordinator')."),
        waitForEvent: z.boolean().optional().describe("For to_swarm: reactively block until the next GPT terminal/approval event arrives (event-driven, zero polling)."),
        waitMs: z.number().int().min(200).max(120000).optional().describe("Timeout in ms when waitForEvent is true (default 20000)."),
        onlyUnread: z.boolean().optional().describe("For to_swarm: prioritize unread auto-enqueued GPT events and mark them consumed."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const pid = resolveProjectId(ledger, args.project);
      const proj = ledger.getProject(pid)!;

      if (args.action === "to_gpt") {
        if (!args.prompt || !args.prompt.trim()) throw new Error("to_gpt 需要提供 prompt 内容");
        const sender = args.fromMember?.trim() || "@swarm-coordinator";
        const locks = ledger.getSwarmState(pid).fileLocks;
        const lockGuardText = locks.length
          ? `\n\n【跨模型文件写锁提示（严禁修改他人锁定文件）】\n${locks.map((l) => `- ${l.relPath}（当前归属：${l.ownerName}，租约至 ${l.expiresAt.slice(11, 19)}）`).join("\n")}`
          : "";
        const fullText = `【来自 Antigravity Swarm 成员 ${sender} 的跨模型协同指令】\n${args.prompt.trim()}${lockGuardText}`;

        let snap: ThreadSnapshot;
        if (args.threadId) {
          snap = await bridge.sendMessage(args.threadId, {
            text: fullText,
            projectId: pid,
            cwd: proj.rootPath,
            steerIfRunning: true,
            async: args.async ?? true,
          });
        } else {
          const resolvedCfg = ledger.resolveCodexConfig({ projectId: pid, role: args.role ?? "Swarm GPT Partner" });
          const runningNow = bridge.listThreads().filter((t) => t.status === "running" || t.status === "waiting_approval").length;
          if (runningNow + inFlightSpawns + 1 > resolvedCfg.maxParallelCodex) {
            throw new Error(`超出最大并行上限 (${runningNow + inFlightSpawns}/${resolvedCfg.maxParallelCodex})，请先等待已有 GPT 线程完成。`);
          }
          inFlightSpawns += 1;
          try {
            snap = await bridge.spawnTask({
              prompt: fullText,
              cwd: proj.rootPath,
              projectId: pid,
              role: args.role ?? `Swarm 协作 · ${sender}`,
              model: resolvedCfg.model,
              effort: resolvedCfg.effort,
              sandbox: (args.sandbox ?? "workspace-write") as SandboxModeType,
              approvalPolicy: resolvedCfg.approvalPolicy,
              developerInstructions: buildLanguageDeveloperInstructions(
                resolvedCfg.language,
                undefined,
                isPersistentEffort(resolvedCfg.effort)
              ),
              async: args.async ?? true,
            });
          } finally {
            inFlightSpawns = Math.max(0, inFlightSpawns - 1);
          }
        }
        threadProjectMap.set(snap.threadId, pid);
        const relay = ledger.recordSwarmRelay(pid, {
          direction: "swarm_to_gpt",
          fromMember: sender,
          toTarget: `${snap.role} (${snap.threadId.slice(0, 8)})`,
          summary: args.prompt.trim().slice(0, 260),
          threadId: snap.threadId,
          markRead: true,
        });
        ledger.postMessage(pid, {
          fromAgent: `Gemini Swarm (${sender})`,
          toAgent: `Codex (${snap.role})`,
          kind: "proposal",
          content: args.prompt.trim(),
        });
        return {
          content: [{ type: "text", text: summarizeText({ relay, thread: snap }) }],
          structuredContent: { relay, thread: snap } as unknown as Record<string, unknown>,
        };
      }

      // to_swarm: event-driven wakeup + unread GPT -> Swarm queue consumption
      let wokeByEvent = false;
      let unreadRelays = ledger.listUnreadSwarmRelays(pid, "gpt_to_swarm");
      if (args.waitForEvent && unreadRelays.length === 0) {
        const knownSeq = projectEventSeq.get(pid) ?? 0;
        const waitRes = await bridge.waitForProjectEvent(
          pid,
          knownSeq,
          () => projectEventSeq.get(pid) ?? 0,
          args.waitMs ?? 20_000
        );
        wokeByEvent = waitRes.wokeByEvent;
        unreadRelays = ledger.listUnreadSwarmRelays(pid, "gpt_to_swarm");
      } else if (unreadRelays.length > 0) {
        wokeByEvent = true;
      }

      const projThreads = bridge
        .listThreads()
        .filter((t) => (t.projectId ?? threadProjectMap.get(t.threadId) ?? ledger.findProjectByPath(t.cwd)?.id ?? null) === pid);
      const threadMap = new Map(projThreads.map((t) => [t.threadId, t]));

      const unreadThreadIds = new Set(unreadRelays.map((r) => r.threadId).filter((x): x is string => Boolean(x)));
      const selectedThreads =
        args.onlyUnread && unreadThreadIds.size > 0
          ? projThreads.filter((t) => unreadThreadIds.has(t.threadId))
          : args.onlyUnread && unreadRelays.length === 0
            ? []
            : projThreads;

      const events = selectedThreads.map((t) => ({
        role: t.role,
        threadId: t.threadId,
        status: t.status,
        summary: (t.latestOutput || t.reasoningSummary || t.activities[t.activities.length - 1]?.title || "执行中...").replace(/\s+/g, " ").trim(),
        artifacts: t.producedArtifacts.map((a) => path.relative(proj.rootPath, a.path) || a.name),
        inspectedImages: [
          ...t.producedArtifacts.filter((a) => a.category === "image").map((a) => a.path),
          ...t.inspectedImages,
        ],
      }));

      // Include any unread relay whose thread is no longer in live memory
      for (const r of unreadRelays) {
        if (r.threadId && threadMap.has(r.threadId)) continue;
        events.push({
          role: r.fromMember,
          threadId: r.threadId ?? r.id,
          status: "completed",
          summary: r.summary,
          artifacts: r.artifacts,
          inspectedImages: [],
        });
      }

      const mention = args.mentionTarget?.trim() || `@${ledger.getSwarmState(pid).coordinatorName || "coordinator"}`;
      const digest = formatSwarmBoardDigest({
        projectName: proj.name,
        mentionTarget: mention,
        events,
      });

      const unreadConsumedCount = unreadRelays.length > 0 ? ledger.markSwarmRelaysRead(pid, unreadRelays.map((r) => r.id)) : 0;
      if (events.length > 0 && unreadConsumedCount === 0) {
        ledger.recordSwarmRelay(pid, {
          direction: "gpt_to_swarm",
          fromMember: "Codex Squad",
          toTarget: mention,
          summary: `汇总 ${events.length} 个 GPT 线程动态与 ${events.reduce((s, e) => s + e.artifacts.length, 0)} 项产出至 Swarm 留言板`,
          artifacts: events.flatMap((e) => e.artifacts).slice(0, 12),
          markRead: true,
        });
      }
      return {
        content: [{ type: "text", text: digest }],
        structuredContent: {
          digest,
          wokeByEvent,
          eventSeq: projectEventSeq.get(pid) ?? 0,
          unreadConsumedCount,
          eventCount: events.length,
          events,
        } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "ui_thread_activity_detail",
    {
      title: "Fetch Detailed Codex Step Output, Diff or Reasoning",
      description: "App-only on-demand tool to fetch full command stdout/stderr, file unified diff, full reasoning block, or image path for a specific Codex thread activity.",
      inputSchema: {
        threadId: z.string().min(1),
        activityId: z.string().min(1),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ threadId, activityId }) => {
      const detail = bridge.getActivityDetail(threadId, activityId);
      return {
        content: [{ type: "text", text: detail ? "ok" : "not_found" }],
        structuredContent: { found: Boolean(detail), detail } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "ui_preview_artifact",
    {
      title: "Preview Project Artifact or GPT Deliverable (Image/PPTX/DOCX/PDF/LaTeX/CSV)",
      description:
        "App-only secure multi-format artifact previewer. Strictly confined to the active project root, worktrees, or recorded thread images/artifacts. Renders images, PPTX slide cards + cover thumbnail, DOCX structured headings/tables, PDF rendered page PNGs + text, LaTeX outline + linked figures + compiled PDF detection, and CSV/XLSX tables.",
      inputSchema: {
        projectId: z.string().nullable().optional(),
        filePath: z.string().min(1),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ projectId, filePath }) => {
      const proj = projectId ? ledger.getProject(projectId) : ledger.listProjects()[0] ?? null;
      if (!proj) throw new Error("请先绑定一个项目后再预览文件。");

      const allowedRoots = [proj.rootPath];
      if (proj.storageDir) allowedRoots.push(proj.storageDir);
      const tasks = ledger.listTasks(proj.id);
      for (const t of tasks) {
        if (t.worktreePath) allowedRoots.push(t.worktreePath);
      }

      const allowlistedFiles: string[] = [];
      for (const th of bridge.listThreads()) {
        const ownerPid = th.projectId ?? threadProjectMap.get(th.threadId);
        if (ownerPid === proj.id || th.cwd.startsWith(proj.rootPath)) {
          if (th.cwd) allowedRoots.push(th.cwd);
          allowlistedFiles.push(...th.inspectedImages);
          allowlistedFiles.push(...th.producedArtifacts.map((a) => a.path));
        }
      }

      const preview = previewArtifactFile({
        requestedPath: filePath,
        allowedRoots,
        allowlistedFiles,
      });
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: preview as unknown as Record<string, unknown>,
      };
    }
  );

  // 7. v0.6.0 Research Experiment & Citation Provenance Ledger + Git Worktree Safe Merge + Verify Approval
  server.registerTool(
    "team_research_log",
    {
      title: "AI Research Experiment, Regression & Citation Provenance Ledger",
      description:
        "Maintain a structured per-project empirical research ledger: record econometric/ML experiments (hypothesis, method, dataset, N, script, command, metrics JSON, verdict, linked artifacts), verify literature citation provenance (DOI/URL/evidenceNote), generate side-by-side Markdown comparison tables, and export reproducible audit reports.",
      inputSchema: {
        project: z.string().optional(),
        action: z.enum(["add", "list", "compare", "verify_citation", "export_md"]),
        experimentId: z.string().optional().describe("Optional explicit ID (e.g. EXP-DID-01) for add/upsert, or target ID for verify_citation."),
        experimentIds: z.array(z.string()).optional().describe("Subset of experiment IDs for compare."),
        title: z.string().optional(),
        hypothesis: z.string().optional(),
        method: z.string().optional(),
        dataset: z.string().optional(),
        sampleSize: z.string().optional(),
        scriptPath: z.string().optional(),
        command: z.string().optional(),
        metrics: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
        verdict: z.enum(["supported", "rejected", "inconclusive", "baseline", "robustness"]).optional(),
        artifacts: z.array(z.string()).optional(),
        notes: z.string().optional(),
        recordedBy: z.string().optional(),
        citations: z
          .array(
            z.object({
              key: z.string().min(1),
              citation: z.string().min(1),
              doi: z.string().optional(),
              url: z.string().optional(),
              verified: z.enum(["unverified", "verified", "suspicious"]).optional(),
              evidenceNote: z.string().optional(),
            })
          )
          .optional(),
        citationKey: z.string().optional().describe("Citation key for verify_citation."),
        citationText: z.string().optional().describe("Optional full citation text for verify_citation."),
        citationStatus: z.enum(["unverified", "verified", "suspicious"]).optional().describe("Verification status for verify_citation."),
        doi: z.string().optional(),
        url: z.string().optional(),
        evidenceNote: z.string().optional(),
        relOutPath: z.string().optional().describe("Optional workspace-relative output path for export_md."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const pid = resolveProjectId(ledger, args.project);

      if (args.action === "list") {
        const experiments = ledger.listExperiments(pid, { verdict: args.verdict });
        return {
          content: [{ type: "text", text: summarizeText({ count: experiments.length, experiments }) }],
          structuredContent: { count: experiments.length, experiments } as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "compare") {
        const cmp = ledger.compareExperimentsMarkdown(pid, args.experimentIds);
        return {
          content: [{ type: "text", text: cmp.markdown }],
          structuredContent: cmp as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "export_md") {
        const exported = ledger.exportExperimentsMarkdown(pid, args.relOutPath);
        return {
          content: [{ type: "text", text: `已导出科研实验与文献核验台账至 ${exported.path}（共 ${exported.count} 条记录）。\n\n${exported.markdown.slice(0, 1200)}` }],
          structuredContent: exported as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "verify_citation") {
        if (!args.experimentId || !args.citationKey || !args.citationStatus) {
          throw new Error("verify_citation 需要提供 experimentId、citationKey 和 citationStatus");
        }
        const exp = ledger.verifyExperimentCitation(pid, args.experimentId, args.citationKey, {
          verified: args.citationStatus as CitationStatus,
          doi: args.doi,
          url: args.url,
          evidenceNote: args.evidenceNote,
          citation: args.citationText,
        });
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: summarizeText(exp) }],
          structuredContent: { experiment: exp, dashboard } as unknown as Record<string, unknown>,
        };
      }

      if (!args.title?.trim()) throw new Error("add 实验记录需要填写 title");
      const exp = ledger.addExperiment(pid, {
        id: args.experimentId,
        title: args.title,
        hypothesis: args.hypothesis,
        method: args.method,
        dataset: args.dataset,
        sampleSize: args.sampleSize,
        scriptPath: args.scriptPath,
        command: args.command,
        metrics: args.metrics,
        verdict: args.verdict as ExperimentVerdict | undefined,
        citations: args.citations?.map((c) => ({
          ...c,
          verified: c.verified as CitationStatus | undefined,
        })),
        artifacts: args.artifacts,
        notes: args.notes,
        recordedBy: args.recordedBy,
      });
      const dashboard = await buildDashboardPayload(pid, false);
      return {
        content: [{ type: "text", text: summarizeText(exp) }],
        structuredContent: { experiment: exp, dashboard } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "team_worktree_manage",
    {
      title: "Inspect, Diff, Safely Merge & Clean Up Git Worktrees",
      description:
        "Manage isolated Git worktrees created for parallel agent coding: list branches with commits-ahead & verification status, preview bounded unified diffs, safely merge into the main branch (--no-ff or --squash) with automatic git merge --abort on conflicts, and clean up finished worktrees & branches.",
      inputSchema: {
        project: z.string().optional(),
        action: z.enum(["list", "diff", "merge", "cleanup"]),
        taskId: z.string().optional().describe("Task ID linked to the worktree."),
        branch: z.string().optional().describe("Branch name (e.g. duo-team/t-1)."),
        worktreePath: z.string().optional(),
        strategy: z.enum(["no-ff", "squash"]).optional().describe("Merge strategy (default no-ff)."),
        message: z.string().optional().describe("Custom merge commit message."),
        deleteBranch: z.boolean().optional().describe("For cleanup: also delete the duo-team/* branch (default true)."),
        force: z.boolean().optional().describe("For cleanup: force removal even with untracked/dirty files."),
      },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    async (args) => {
      const pid = resolveProjectId(ledger, args.project);
      const proj = ledger.getProject(pid)!;
      const tasks = ledger.listTasks(pid);

      if (args.action === "list") {
        const status = listWorktreesStatus(proj.rootPath, tasks);
        return {
          content: [{ type: "text", text: summarizeText(status) }],
          structuredContent: status as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "diff") {
        const diff = getWorktreeDiff(proj.rootPath, tasks, {
          taskId: args.taskId,
          branch: args.branch,
          worktreePath: args.worktreePath,
        });
        return {
          content: [{ type: "text", text: `${diff.diffStat}\n\n${diff.diff}` }],
          structuredContent: diff as unknown as Record<string, unknown>,
        };
      }

      if (args.action === "merge") {
        const mergeRes = mergeWorktree(proj.rootPath, tasks, {
          taskId: args.taskId,
          branch: args.branch,
          worktreePath: args.worktreePath,
          strategy: args.strategy,
          message: args.message,
        });
        ledger.postMessage(pid, {
          taskId: args.taskId ?? null,
          fromAgent: "WorktreeMerger (分支合并)",
          toAgent: "Team",
          kind: mergeRes.merged ? "verdict" : "challenge",
          content: mergeRes.message,
        });
        const dashboard = await buildDashboardPayload(pid, false);
        return {
          content: [{ type: "text", text: mergeRes.message }],
          structuredContent: { ...mergeRes, dashboard } as unknown as Record<string, unknown>,
        };
      }

      const cleanRes = cleanupWorktree(proj.rootPath, tasks, {
        taskId: args.taskId,
        branch: args.branch,
        worktreePath: args.worktreePath,
        deleteBranch: args.deleteBranch,
        force: args.force,
      });
      if (cleanRes.cleaned && args.taskId && ledger.getTask(pid, args.taskId)) {
        ledger.updateTask(pid, args.taskId, { worktreePath: null });
      }
      const dashboard = await buildDashboardPayload(pid, false);
      return {
        content: [{ type: "text", text: cleanRes.message }],
        structuredContent: { ...cleanRes, dashboard } as unknown as Record<string, unknown>,
      };
    }
  );

  server.registerTool(
    "ui_approve_verify",
    {
      title: "Approve Pending Verification Command & Run",
      description:
        "App-only quick action to approve a pending requires_approval verification command (once or project-wide whitelist), execute it inside Duo-Team's sandbox, and update the task board.",
      inputSchema: {
        projectId: z.string().min(1),
        taskId: z.string().min(1),
        scope: z.enum(["once", "always"]),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ projectId, taskId, scope }) => {
      const task = ledger.getTask(projectId, taskId);
      if (!task) throw new Error(`任务不存在: ${taskId}`);
      const verify = await ledger.runVerification(projectId, taskId, {
        approveOnce: scope === "once",
        approveAlways: scope === "always",
      });
      if (verify.passed) {
        ledger.updateTask(projectId, taskId, { status: task.reviewer === "none" ? "done" : "in_review" });
        ledger.postMessage(projectId, {
          taskId,
          fromAgent: "Human (安全放行)",
          toAgent: "Team",
          kind: "review",
          content: `人工已${scope === "always" ? "加入白名单并" : "单次"}放行验收命令，任务 ${taskId} 沙箱验收通过！`,
        });
      } else {
        ledger.postMessage(projectId, {
          taskId,
          fromAgent: "Human (安全放行)",
          toAgent: "Team",
          kind: "challenge",
          content: `人工放行后运行验收命令未通过（exit=${verify.exitCode}）：${verify.stderr.slice(-400)}`,
        });
      }
      const dashboard = await buildDashboardPayload(projectId, false);
      return {
        content: [{ type: "text", text: verify.passed ? "ok" : "failed" }],
        structuredContent: { verify, dashboard } as unknown as Record<string, unknown>,
      };
    }
  );

  return { server, ledger, bridge };
}

async function main() {
  const { dataDir } = parseArgs(process.argv.slice(2));
  const { server, bridge, ledger } = createDuoTeamServer({ dataDir });
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    cancelUpgradeJob();
    await bridge.close().catch(() => undefined);
    try {
      ledger.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await server.connect(transport);
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
})();
if (isMain) {
  main().catch((err) => {
    console.error("duo-team MCP server fatal error:", err);
    process.exit(1);
  });
}
