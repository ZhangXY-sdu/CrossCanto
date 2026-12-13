import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import readline from "node:readline";
import path from "node:path";
import { classifyArtifactCategory, type ArtifactCategory } from "../ledger/preview.js";

export type ApprovalPolicyMode = "on-request" | "untrusted" | "never";
export type SandboxModeType = "read-only" | "workspace-write" | "danger-full-access";
export type ApprovalDecision = "accept" | "acceptForSession" | "decline" | "cancel";

export interface PendingApproval {
  id: string;
  requestId: string | number;
  method: string;
  threadId: string;
  turnId: string | null;
  itemId: string | null;
  summary: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface ActivityEntry {
  id: string;
  type:
    | "reasoning"
    | "command"
    | "file"
    | "image_view"
    | "image_gen"
    | "mcp"
    | "search"
    | "plan"
    | "subagent"
    | "steer"
    | "approval"
    | "review"
    | "sleep"
    | "compaction"
    | "reroute";
  title: string;
  status: string;
  detail?: string;
  durationMs?: number | null;
  exitCode?: number | null;
  paths?: string[];
  imagePath?: string;
  hasDetail?: boolean;
  timestamp: string;
}

export interface ThreadTokenUsageSummary {
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  modelContextWindow: number | null;
}

export interface ActivityDetailRecord {
  id: string;
  type: ActivityEntry["type"];
  title: string;
  status: string;
  timestamp: string;
  durationMs?: number | null;
  exitCode?: number | null;
  command?: string;
  cwd?: string;
  output?: string;
  omittedBytes?: number;
  diff?: string;
  reasoningText?: string;
  paths?: string[];
  imagePath?: string;
  revisedPrompt?: string;
}

export interface ProducedArtifactInfo {
  path: string;
  name: string;
  category: ArtifactCategory;
  source: "file_change" | "image_gen" | "command";
  timestamp: string;
}

export interface PlanStep {
  step: string;
  status: string;
}

export interface SubAgentInfo {
  id: string;
  tool: string;
  status: string;
  prompt: string;
  model: string | null;
  effort: string | null;
  receiverThreadIds: string[];
  updatedAt: string;
}

export interface ThreadSnapshot {
  threadId: string;
  projectId: string | null;
  role: string;
  taskId: string | null;
  claimToken?: string | null;
  interruptedByUser?: boolean;
  rateLimited?: boolean;
  cwd: string;
  model: string | null;
  effort: string | null;
  sandbox: SandboxModeType;
  approvalPolicy: ApprovalPolicyMode;
  status: "idle" | "running" | "waiting_approval" | "completed" | "failed" | "interrupted";
  activeTurnId: string | null;
  lastTurnStatus: string | null;
  lastError: string | null;
  reasoningSummary: string;
  latestOutput: string;
  plan: PlanStep[];
  subAgents: SubAgentInfo[];
  activities: ActivityEntry[];
  inspectedImages: string[];
  producedArtifacts: ProducedArtifactInfo[];
  pendingApprovals: PendingApproval[];
  startedAt?: string | null;
  lastHeartbeatAt?: string | null;
  sleepingUntil?: string | null;
  compactionCount?: number;
  tokenUsage?: ThreadTokenUsageSummary | null;
  updatedAt: string;
}

export interface SpawnTaskOptions {
  prompt: string;
  cwd: string;
  projectId?: string | null;
  role?: string;
  taskId?: string;
  claimToken?: string | null;
  interruptedByUser?: boolean;
  model?: string;
  effort?: string;
  sandbox?: SandboxModeType;
  approvalPolicy?: ApprovalPolicyMode;
  approvalsReviewer?: "user" | "auto_review";
  developerInstructions?: string;
  async?: boolean;
  waitMs?: number;
}

export interface SendMessageOptions {
  text: string;
  projectId?: string | null;
  cwd?: string;
  model?: string;
  effort?: string;
  steerIfRunning?: boolean;
  async?: boolean;
  waitMs?: number;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  method: string;
}

interface InternalThread extends ThreadSnapshot {
  loadedInProcess: boolean;
  activityDetails: Map<string, ActivityDetailRecord>;
}

interface ApprovalTimeoutEvent {
  approvalId: string;
  threadId: string;
  taskId: string | null;
  claimToken: string | null;
  summary: string;
}

export interface CodexBridgeOptions {
  command?: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  rpcTimeoutMs?: number;
  onThreadUpdate?: (snapshot: ThreadSnapshot) => void;
}

const MAX_ACTIVITIES = 60;
const MAX_SUBAGENTS = 50;
const MAX_OUTPUT_CHARS = 64_000;
const MAX_REASONING_CHARS = 32_000;
const MAX_DETAIL_OUTPUT_CHARS = 8_000;
const MAX_DETAIL_DIFF_CHARS = 16_000;
const MAX_TRACKED_ARTIFACTS = 40;
const MAX_TRACKED_IMAGES = 30;
const DELIVERABLE_EXT_RE = /([^\s"'`<>|()]+\.(?:pptx|ppt|docx|doc|pdf|tex|png|jpg|jpeg|webp|svg|gif|xlsx|csv))/gi;

function appendBounded(current: string, delta: string, maxChars: number): string {
  const next = current + delta;
  if (next.length <= maxChars) return next;
  return next.slice(next.length - maxChars);
}

function capHeadTail(text: string, maxChars: number): { text: string; omittedBytes: number } {
  if (text.length <= maxChars) return { text, omittedBytes: 0 };
  const headLen = Math.floor(maxChars * 0.25);
  const tailLen = maxChars - headLen;
  const omitted = text.length - maxChars;
  return {
    text: `${text.slice(0, headLen)}\n\n... [已省略 ${omitted} 字符以保护内存] ...\n\n${text.slice(text.length - tailLen)}`,
    omittedBytes: omitted,
  };
}

function formatDurationBrief(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs} 秒`;
  const mins = Math.round((secs / 60) * 10) / 10;
  if (mins < 60) return `${mins} 分钟`;
  const hrs = Math.round((mins / 60) * 10) / 10;
  return `${hrs} 小时`;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function isRateLimitError(error: unknown): boolean {
  const pattern = /429|rate.?limit|quota|usage.?limit|insufficient/i;
  if (error instanceof Error) {
    return pattern.test(error.message) || (error.cause ? isRateLimitError(error.cause) : false);
  }
  return error != null && pattern.test(typeof error === "string" ? error : JSON.stringify(error));
}

function buildCleanEnv(baseEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const src = baseEnv ?? process.env;
  const env: NodeJS.ProcessEnv = { ...src };
  // Enforce subscription login rather than accidental API key billing.
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;
  delete env.OPENAI_BASE_URL;
  const existingPath = env.PATH ?? "/usr/bin:/bin";
  const extras = ["/opt/homebrew/bin", "/usr/local/bin", path.join(env.HOME ?? "", ".local/bin")];
  const parts = existingPath.split(path.delimiter).filter(Boolean);
  for (const extra of extras) {
    if (extra && !parts.includes(extra)) parts.push(extra);
  }
  env.PATH = parts.join(path.delimiter);
  return env;
}

function summarizeApproval(method: string, params: Record<string, unknown>): string {
  if (method === "item/commandExecution/requestApproval" || method === "execCommandApproval") {
    const cmd = typeof params.command === "string"
      ? params.command
      : Array.isArray(params.command)
        ? params.command.join(" ")
        : JSON.stringify(params.parsedCmd ?? params.command ?? "");
    return `命令执行审批: ${cmd.slice(0, 180)}`;
  }
  if (method === "item/fileChange/requestApproval" || method === "applyPatchApproval") {
    const reason = typeof params.reason === "string" ? params.reason : "申请修改工作区文件";
    return `文件修改审批: ${reason.slice(0, 180)}`;
  }
  if (method === "item/permissions/requestApproval") {
    return `权限升级审批: ${String(params.reason ?? "请求附加沙箱权限").slice(0, 180)}`;
  }
  return `Codex 审批请求 (${method})`;
}

export class CodexAppServerBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private initialized = false;
  private connecting: Promise<void> | null = null;
  private connGen = 0;
  private nextId = 1;
  private pendingRpcs = new Map<number, PendingRpc>();
  private threads = new Map<string, InternalThread>();
  private approvals = new Map<string, PendingApproval>();
  private approvalTimers = new Map<string, NodeJS.Timeout>();
  private approvalTimeoutListeners = new Set<(event: ApprovalTimeoutEvent) => void>();
  private waiters = new Set<() => void>();
  private threadListeners = new Set<(snapshot: ThreadSnapshot) => void>();
  private stderrTail: string[] = [];
  private latestRateLimits: unknown = null;
  private serverUserAgent: string | null = null;
  private readonly command: string;
  private readonly args: string[];
  private readonly customEnv?: NodeJS.ProcessEnv;
  private readonly rpcTimeoutMs: number;
  private readonly approvalTimeoutMs: number;
  private readonly persistentApprovalTimeoutMs: number;
  private readonly explicitApprovalTimeoutMs: number | null;
  private readonly onThreadUpdate?: (snapshot: ThreadSnapshot) => void;

  constructor(options: CodexBridgeOptions = {}) {
    this.command = options.command ?? "codex";
    this.args = options.args ?? ["app-server", "--listen", "stdio://"];
    this.customEnv = options.env;
    this.rpcTimeoutMs = options.rpcTimeoutMs ?? 30_000;
    const rawApprovalEnv = options.env?.DUO_TEAM_APPROVAL_TIMEOUT_MS ?? process.env.DUO_TEAM_APPROVAL_TIMEOUT_MS;
    const parsedOverride = rawApprovalEnv !== undefined ? Number(rawApprovalEnv) : NaN;
    this.explicitApprovalTimeoutMs = Number.isFinite(parsedOverride)
      ? Math.max(50, Math.min(2_147_483_647, parsedOverride))
      : null;
    this.approvalTimeoutMs = this.explicitApprovalTimeoutMs ?? 600_000;
    this.persistentApprovalTimeoutMs = this.explicitApprovalTimeoutMs ?? 12 * 60 * 60 * 1000;
    this.onThreadUpdate = options.onThreadUpdate;
  }

  public isConnected(): boolean {
    return this.proc !== null && this.initialized && this.proc.exitCode === null;
  }

  public getStderrTail(): string[] {
    return [...this.stderrTail];
  }

  public async ensureConnected(): Promise<void> {
    if (this.isConnected()) return;
    if (this.connecting) return this.connecting;
    const gen = ++this.connGen;
    const p = this.connectInternal(gen).finally(() => {
      if (this.connecting === p) this.connecting = null;
    });
    this.connecting = p;
    return p;
  }

  private async connectInternal(gen: number): Promise<void> {
    this.cleanupProcess("reconnecting");
    if (gen !== this.connGen) return;
    const env = buildCleanEnv(this.customEnv);
    const child = spawn(this.command, this.args, {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc = child;
    this.initialized = false;

    child.stdin.on("error", () => {
      // Prevent unhandled EPIPE error from crashing the MCP server if child exits mid-write
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    this.rl = rl;
    rl.on("line", (line) => {
      if (gen !== this.connGen || this.proc !== child) return;
      this.handleLine(line);
    });

    child.stderr.on("data", (chunk: Buffer) => {
      if (gen !== this.connGen || this.proc !== child) return;
      const lines = chunk.toString("utf8").split(/\r?\n/).filter(Boolean);
      for (const l of lines) {
        this.stderrTail.push(l);
        if (this.stderrTail.length > 50) this.stderrTail.shift();
      }
    });

    child.on("exit", (code, signal) => {
      if (gen !== this.connGen || this.proc !== child) return;
      const reason = `codex app-server exited (code=${code}, signal=${signal})`;
      this.proc = null;
      this.rl?.close();
      this.rl = null;
      this.initialized = false;
      this.invalidateThreads(reason);
      this.rejectAllPending(new Error(reason));
      this.notifyWaiters();
    });

    child.on("error", (err) => {
      if (gen !== this.connGen || this.proc !== child) return;
      this.proc = null;
      this.rl?.close();
      this.rl = null;
      this.initialized = false;
      this.invalidateThreads(err.message);
      this.rejectAllPending(err);
      this.notifyWaiters();
    });

    try {
      const initRes = await this.requestRaw<{ userAgent?: string }>("initialize", {
        clientInfo: { name: "crosscanto", version: "0.10.0" },
        capabilities: null,
      });
      if (gen !== this.connGen || this.proc !== child) return;
      if (typeof initRes?.userAgent === "string") {
        this.serverUserAgent = initRes.userAgent;
      }
      this.notifyRaw("initialized");
      this.initialized = true;
    } catch (err) {
      if (gen === this.connGen && this.proc === child) {
        this.cleanupProcess("init_failed");
      }
      throw err;
    }
  }

  public async reconnect(): Promise<void> {
    this.connGen++;
    this.connecting = null;
    this.cleanupProcess("restarting_for_refresh");
    await this.ensureConnected();
  }

  public async close(): Promise<void> {
    this.connGen++;
    this.connecting = null;
    this.cleanupProcess("closed");
  }

  private cleanupProcess(reason: string): void {
    const child = this.proc;
    this.proc = null;
    this.rl?.close();
    this.rl = null;
    this.initialized = false;
    this.invalidateThreads(reason);
    this.rejectAllPending(new Error(reason));
    if (child && child.exitCode === null) {
      try {
        child.kill("SIGTERM");
        setTimeout(() => {
          if (child.exitCode === null) {
            try {
              child.kill("SIGKILL");
            } catch {
              // ignore
            }
          }
        }, 3000).unref();
      } catch {
        // ignore
      }
    }
  }

  private invalidateThreads(reason: string): void {
    for (const id of this.approvals.keys()) this.removeApproval(id);
    for (const thread of this.threads.values()) {
      thread.loadedInProcess = false;
      thread.pendingApprovals = [];
      if (thread.status !== "running" && thread.status !== "waiting_approval") continue;
      thread.status = "interrupted";
      thread.interruptedByUser = false;
      thread.activeTurnId = null;
      thread.lastError = reason;
      thread.updatedAt = nowIso();
      this.emitThreadUpdate(thread);
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [id, pending] of this.pendingRpcs.entries()) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.pendingRpcs.delete(id);
    }
  }

  private notifyWaiters(): void {
    for (const wake of [...this.waiters]) {
      wake();
    }
  }

  private sendFrame(payload: Record<string, unknown>): void {
    if (!this.proc || this.proc.exitCode !== null || !this.proc.stdin.writable) {
      throw new Error("codex app-server stdin is not writable");
    }
    this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private notifyRaw(method: string, params?: unknown): void {
    const frame: Record<string, unknown> = { method };
    if (params !== undefined) frame.params = params;
    this.sendFrame(frame);
  }

  private requestRaw<T = unknown>(method: string, params?: unknown, timeoutMs = this.rpcTimeoutMs): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(id);
        reject(new Error(`RPC timeout (${timeoutMs}ms) for ${method}`));
      }, timeoutMs);
      this.pendingRpcs.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
        method,
      });
      try {
        const frame: Record<string, unknown> = { id, method };
        if (params !== undefined) frame.params = params;
        this.sendFrame(frame);
      } catch (err) {
        clearTimeout(timer);
        this.pendingRpcs.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private async request<T = unknown>(method: string, params?: unknown, timeoutMs = this.rpcTimeoutMs): Promise<T> {
    await this.ensureConnected();
    return this.requestRaw<T>(method, params, timeoutMs);
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    // 1. Response to our outgoing request
    if (msg.id !== undefined && msg.method === undefined) {
      const numId = typeof msg.id === "number" ? msg.id : Number(msg.id);
      const pending = this.pendingRpcs.get(numId);
      if (!pending) return;
      this.pendingRpcs.delete(numId);
      clearTimeout(pending.timer);
      if (msg.error) {
        const errObj = msg.error as { message?: string; code?: number; data?: unknown };
        pending.reject(
          new Error(`Codex RPC error (${pending.method}, code=${errObj.code ?? "?"}): ${errObj.message ?? JSON.stringify(errObj)}`, { cause: errObj })
        );
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // 2. Server-initiated request (e.g., approval)
    if (msg.id !== undefined && typeof msg.method === "string") {
      this.handleServerRequest(msg.id as string | number, msg.method, (msg.params ?? {}) as Record<string, unknown>);
      return;
    }

    // 3. Server notification
    if (typeof msg.method === "string") {
      this.handleNotification(msg.method, (msg.params ?? {}) as Record<string, unknown>);
    }
  }

  private handleServerRequest(requestId: string | number, method: string, params: Record<string, unknown>): void {
    const threadId = String(params.threadId ?? params.conversationId ?? "");
    const turnId = typeof params.turnId === "string" ? params.turnId : null;
    const itemId = typeof params.itemId === "string" ? params.itemId : null;

    const approvalMethods = new Set([
      "item/commandExecution/requestApproval",
      "item/fileChange/requestApproval",
      "item/permissions/requestApproval",
      "execCommandApproval",
      "applyPatchApproval",
    ]);

    if (approvalMethods.has(method)) {
      const approval: PendingApproval = {
        id: randomUUID().slice(0, 8),
        requestId,
        method,
        threadId,
        turnId,
        itemId,
        summary: summarizeApproval(method, params),
        details: params,
        createdAt: nowIso(),
      };
      this.approvals.set(approval.id, approval);
      const thread = this.threads.get(threadId);
      const isPersistent = thread?.effort?.trim().toLowerCase() === "persistent";
      const effectiveApprovalTimeoutMs = this.explicitApprovalTimeoutMs ?? (isPersistent ? this.persistentApprovalTimeoutMs : this.approvalTimeoutMs);
      this.approvalTimers.set(approval.id, setTimeout(() => this.expireApproval(approval), effectiveApprovalTimeoutMs).unref());
      if (thread) {
        thread.activeTurnId ??= turnId;
        thread.status = "waiting_approval";
        thread.sleepingUntil = null;
        thread.pendingApprovals.push(approval);
        thread.lastHeartbeatAt = approval.createdAt;
        thread.updatedAt = nowIso();
        this.pushActivity(thread, {
          id: approval.id,
          type: "approval",
          title: approval.summary,
          status: "pending",
          timestamp: approval.createdAt,
        });
        this.emitThreadUpdate(thread);
      }
      this.notifyWaiters();
      return;
    }

    // Unsupported server request -> clean JSON-RPC error response
    try {
      this.sendFrame({
        id: requestId,
        error: { code: -32601, message: `Unsupported server request in duo-team bridge: ${method}` },
      });
    } catch {
      // ignore
    }
  }

  private removeApproval(approvalId: string): void {
    this.approvals.delete(approvalId);
    clearTimeout(this.approvalTimers.get(approvalId));
    this.approvalTimers.delete(approvalId);
  }

  private clearThreadApprovals(thread: InternalThread): void {
    for (const approval of thread.pendingApprovals) this.removeApproval(approval.id);
    thread.pendingApprovals = [];
  }

  private expireApproval(approval: PendingApproval): void {
    if (this.approvals.get(approval.id) !== approval) return;
    const thread = this.threads.get(approval.threadId);
    for (const listener of this.approvalTimeoutListeners) {
      try {
        listener({
          approvalId: approval.id,
          threadId: approval.threadId,
          taskId: thread?.taskId ?? null,
          claimToken: thread?.claimToken ?? null,
          summary: approval.summary,
        });
      } catch (err) {
        this.stderrTail.push(`[approvalTimeout] ${err instanceof Error ? err.message : String(err)}`);
        if (this.stderrTail.length > 50) this.stderrTail.shift();
      }
    }
    // Stop the turn and cancel its pending requests so a late approval cannot revive it.
    if (thread) void this.interruptThread(thread, false).catch(() => undefined);
    for (const pending of thread ? [...thread.pendingApprovals] : [approval]) {
      void this.resolveApproval(pending.id, "cancel").catch(() => this.removeApproval(pending.id));
    }
  }

  private handleNotification(method: string, params: Record<string, unknown>): void {
    if (method === "account/rateLimits/updated") {
      this.latestRateLimits = params.rateLimits ?? params;
      return;
    }

    const threadId = typeof params.threadId === "string" ? params.threadId : "";
    if (!threadId) return;
    const thread = this.threads.get(threadId);
    if (!thread) return;

    const ts = nowIso();
    thread.lastHeartbeatAt = ts;
    switch (method) {
      case "turn/started": {
        const turn = (params.turn ?? {}) as Record<string, unknown>;
        thread.activeTurnId = typeof turn.id === "string" ? turn.id : thread.activeTurnId;
        thread.status = thread.pendingApprovals.length ? "waiting_approval" : "running";
        thread.startedAt ??= ts;
        thread.sleepingUntil = null;
        thread.lastError = null;
        thread.latestOutput = "";
        thread.reasoningSummary = "";
        thread.updatedAt = ts;
        break;
      }
      case "thread/tokenUsage/updated": {
        const usage = (params.tokenUsage ?? {}) as Record<string, unknown>;
        const total = (usage.total ?? usage.last ?? {}) as Record<string, unknown>;
        const totalTokens = Number(total.totalTokens ?? 0);
        if (Number.isFinite(totalTokens) && totalTokens >= 0) {
          thread.tokenUsage = {
            totalTokens,
            inputTokens: Number(total.inputTokens ?? 0) || 0,
            cachedInputTokens: Number(total.cachedInputTokens ?? 0) || 0,
            outputTokens: Number(total.outputTokens ?? 0) || 0,
            reasoningOutputTokens: Number(total.reasoningOutputTokens ?? 0) || 0,
            modelContextWindow: typeof usage.modelContextWindow === "number" ? usage.modelContextWindow : null,
          };
          thread.updatedAt = ts;
        }
        break;
      }
      case "thread/compacted": {
        thread.compactionCount = (thread.compactionCount ?? 0) + 1;
        thread.sleepingUntil = null;
        this.pushActivity(thread, {
          id: `compact-${thread.compactionCount}-${Date.now()}`,
          type: "compaction",
          title: `上下文自动压缩（第 ${thread.compactionCount} 次）`,
          status: "completed",
          detail: "长程上下文已滚动整理",
          timestamp: ts,
        });
        thread.updatedAt = ts;
        break;
      }
      case "model/rerouted": {
        const fromModel = typeof params.fromModel === "string" ? params.fromModel : thread.model ?? "unknown";
        const toModel = typeof params.toModel === "string" ? params.toModel : "";
        const reason = typeof params.reason === "string" ? params.reason : "provider_reroute";
        if (toModel) {
          thread.model = toModel;
          this.pushActivity(thread, {
            id: `reroute-${Date.now()}`,
            type: "reroute",
            title: `模型路由切换: ${fromModel} → ${toModel}`,
            status: "completed",
            detail: reason,
            timestamp: ts,
          });
          thread.updatedAt = ts;
        }
        break;
      }
      case "item/fileChange/patchUpdated": {
        const itemId = typeof params.itemId === "string" && params.itemId ? params.itemId : `patch-${Date.now()}`;
        const changes = Array.isArray(params.changes) ? (params.changes as Array<Record<string, unknown>>) : [];
        const paths = changes.map((c) => String(c.path ?? "")).filter(Boolean);
        const combinedDiff = changes
          .map((c) => {
            const p = String(c.path ?? "");
            const diff = typeof c.diff === "string" ? c.diff : "";
            return diff ? `--- ${p}\n${diff}` : "";
          })
          .filter(Boolean)
          .join("\n\n");
        const capped = capHeadTail(combinedDiff, MAX_DETAIL_DIFF_CHARS);
        const title = paths.length
          ? `修改文件: ${paths.slice(0, 4).map((p) => path.basename(p)).join(", ")}${paths.length > 4 ? ` 等 ${paths.length} 个` : ""}`
          : "修改工作区文件";
        const prev = thread.activityDetails.get(itemId);
        this.setActivityDetail(thread, itemId, {
          id: itemId,
          type: "file",
          title,
          status: prev?.status ?? "running",
          timestamp: prev?.timestamp ?? ts,
          paths: paths.length ? paths : prev?.paths,
          diff: capped.text || prev?.diff,
          omittedBytes: capped.omittedBytes,
        });
        this.pushActivity(thread, {
          id: itemId,
          type: "file",
          title,
          status: "running",
          paths: paths.slice(0, 8),
          hasDetail: Boolean(capped.text || paths.length),
          timestamp: ts,
        });
        for (const p of paths) {
          this.trackProducedArtifact(thread, p, "file_change", ts);
        }
        thread.sleepingUntil = null;
        thread.updatedAt = ts;
        break;
      }
      case "item/agentMessage/delta": {
        const delta = typeof params.delta === "string" ? params.delta : "";
        if (delta) {
          thread.latestOutput = appendBounded(thread.latestOutput, delta, MAX_OUTPUT_CHARS);
          thread.updatedAt = ts;
        }
        break;
      }
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta": {
        const delta = typeof params.delta === "string" ? params.delta : "";
        const itemId = typeof params.itemId === "string" && params.itemId ? params.itemId : "reasoning-live";
        if (delta) {
          thread.reasoningSummary = appendBounded(thread.reasoningSummary, delta, MAX_REASONING_CHARS);
          const existingDetail = thread.activityDetails.get(itemId);
          const nextReasoning = appendBounded(existingDetail?.reasoningText ?? "", delta, MAX_REASONING_CHARS);
          this.setActivityDetail(thread, itemId, {
            id: itemId,
            type: "reasoning",
            title: "思考过程",
            status: "running",
            timestamp: existingDetail?.timestamp ?? ts,
            reasoningText: nextReasoning,
          });
          this.pushActivity(thread, {
            id: itemId,
            type: "reasoning",
            title: `思考：${nextReasoning.replace(/\s+/g, " ").trim().slice(0, 96)}`,
            status: "running",
            hasDetail: true,
            timestamp: ts,
          });
          thread.updatedAt = ts;
        }
        break;
      }
      case "item/reasoning/summaryPartAdded": {
        if (thread.reasoningSummary && !thread.reasoningSummary.endsWith("\n")) {
          thread.reasoningSummary = appendBounded(thread.reasoningSummary, "\n", MAX_REASONING_CHARS);
        }
        break;
      }
      case "item/commandExecution/outputDelta": {
        const delta = typeof params.delta === "string" ? params.delta : "";
        const itemId = typeof params.itemId === "string" ? params.itemId : "";
        if (delta && itemId) {
          const prev = thread.activityDetails.get(itemId);
          const combined = (prev?.output ?? "") + delta;
          const capped = capHeadTail(combined, MAX_DETAIL_OUTPUT_CHARS);
          this.setActivityDetail(thread, itemId, {
            id: itemId,
            type: "command",
            title: prev?.title ?? "执行终端命令",
            status: prev?.status ?? "running",
            timestamp: prev?.timestamp ?? ts,
            command: prev?.command,
            cwd: prev?.cwd,
            output: capped.text,
            omittedBytes: capped.omittedBytes,
          });
          this.pushActivity(thread, {
            id: itemId,
            type: "command",
            title: prev?.title ?? "执行终端命令",
            status: "running",
            hasDetail: true,
            timestamp: ts,
          });
          thread.updatedAt = ts;
        }
        break;
      }
      case "item/fileChange/outputDelta": {
        const delta = typeof params.delta === "string" ? params.delta : "";
        const itemId = typeof params.itemId === "string" ? params.itemId : "";
        if (delta && itemId) {
          const prev = thread.activityDetails.get(itemId);
          const combined = (prev?.diff ?? "") + delta;
          const capped = capHeadTail(combined, MAX_DETAIL_DIFF_CHARS);
          this.setActivityDetail(thread, itemId, {
            id: itemId,
            type: "file",
            title: prev?.title ?? "修改工作区文件",
            status: prev?.status ?? "running",
            timestamp: prev?.timestamp ?? ts,
            paths: prev?.paths,
            diff: capped.text,
            omittedBytes: capped.omittedBytes,
          });
          thread.updatedAt = ts;
        }
        break;
      }
      case "turn/plan/updated": {
        const plan = Array.isArray(params.plan) ? params.plan : [];
        thread.plan = plan
          .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
          .map((p) => ({ step: String(p.step ?? ""), status: String(p.status ?? "pending") }));
        thread.updatedAt = ts;
        break;
      }
      case "item/started":
      case "item/completed": {
        const item = (params.item ?? {}) as Record<string, unknown>;
        const itemType = String(item.type ?? "");
        const itemId = String(item.id ?? randomUUID().slice(0, 8));
        const isDone = method === "item/completed";

        if (itemType === "agentMessage" && typeof item.text === "string" && item.text.trim()) {
          thread.latestOutput = item.text.slice(0, MAX_OUTPUT_CHARS);
          this.extractDeliverablesFromText(thread, item.text, ts);
        } else if (itemType === "reasoning") {
          const summaryArr = Array.isArray(item.summary) ? item.summary.map(String).filter(Boolean) : [];
          const contentArr = Array.isArray(item.content) ? item.content.map(String).filter(Boolean) : [];
          const fullReasoning = [...summaryArr, ...contentArr].join("\n").trim();
          if (fullReasoning) {
            thread.reasoningSummary = fullReasoning.slice(0, MAX_REASONING_CHARS);
            this.setActivityDetail(thread, itemId, {
              id: itemId,
              type: "reasoning",
              title: "思考过程",
              status: isDone ? "completed" : "running",
              timestamp: ts,
              reasoningText: fullReasoning.slice(0, MAX_REASONING_CHARS),
            });
            this.pushActivity(thread, {
              id: itemId,
              type: "reasoning",
              title: `思考：${fullReasoning.replace(/\s+/g, " ").slice(0, 96)}`,
              status: isDone ? "completed" : "running",
              hasDetail: true,
              timestamp: ts,
            });
          }
        } else if (itemType === "commandExecution") {
          const cmd = String(item.command ?? "shell command");
          const cwd = typeof item.cwd === "string" ? item.cwd : thread.cwd;
          const actions = Array.isArray(item.commandActions) ? (item.commandActions as Array<Record<string, unknown>>) : [];
          const actionSummary = actions
            .map((a) => {
              if (a.type === "read" && a.path) return `读取 ${path.basename(String(a.path))}`;
              if (a.type === "search" && a.query) return `搜索 "${String(a.query).slice(0, 40)}"`;
              if (a.type === "listFiles") return `列目录 ${a.path ? path.basename(String(a.path)) : ""}`.trim();
              return "";
            })
            .filter(Boolean)
            .slice(0, 2)
            .join(" · ");
          const rawOutput = typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : thread.activityDetails.get(itemId)?.output ?? "";
          const cappedOut = capHeadTail(rawOutput, MAX_DETAIL_OUTPUT_CHARS);
          const exitCode = typeof item.exitCode === "number" ? item.exitCode : null;
          const durationMs = typeof item.durationMs === "number" ? item.durationMs : null;
          const status = String(item.status ?? (isDone ? "completed" : "running"));
          const title = actionSummary ? `${actionSummary} (${cmd.slice(0, 80)})` : cmd.slice(0, 140);

          this.setActivityDetail(thread, itemId, {
            id: itemId,
            type: "command",
            title,
            status,
            timestamp: ts,
            command: cmd,
            cwd,
            exitCode,
            durationMs,
            output: cappedOut.text,
            omittedBytes: cappedOut.omittedBytes,
          });
          this.pushActivity(thread, {
            id: itemId,
            type: "command",
            title,
            status,
            exitCode,
            durationMs,
            detail: exitCode !== null ? `exit=${exitCode}${durationMs ? ` · ${(durationMs / 1000).toFixed(1)}s` : ""}` : undefined,
            hasDetail: true,
            timestamp: ts,
          });
          if (isDone) {
            this.extractDeliverablesFromText(thread, `${cmd}\n${rawOutput}`, ts);
          }
        } else if (itemType === "fileChange") {
          const changes = Array.isArray(item.changes) ? (item.changes as Array<Record<string, unknown>>) : [];
          const paths = changes.map((c) => String(c.path ?? "")).filter(Boolean);
          const combinedDiff = changes
            .map((c) => {
              const p = String(c.path ?? "");
              const diff = typeof c.diff === "string" ? c.diff : "";
              return diff ? `--- ${p}\n${diff}` : "";
            })
            .filter(Boolean)
            .join("\n\n");
          const cappedDiff = capHeadTail(combinedDiff, MAX_DETAIL_DIFF_CHARS);
          const status = String(item.status ?? (isDone ? "completed" : "running"));
          const title = paths.length
            ? `修改文件: ${paths.slice(0, 4).map((p) => path.basename(p)).join(", ")}${paths.length > 4 ? ` 等 ${paths.length} 个` : ""}`
            : "修改工作区文件";

          this.setActivityDetail(thread, itemId, {
            id: itemId,
            type: "file",
            title,
            status,
            timestamp: ts,
            paths,
            diff: cappedDiff.text || thread.activityDetails.get(itemId)?.diff,
            omittedBytes: cappedDiff.omittedBytes,
          });
          this.pushActivity(thread, {
            id: itemId,
            type: "file",
            title,
            status,
            paths: paths.slice(0, 8),
            hasDetail: Boolean(cappedDiff.text || paths.length),
            timestamp: ts,
          });
          for (const p of paths) {
            this.trackProducedArtifact(thread, p, "file_change", ts);
          }
        } else if (itemType === "imageView") {
          const imgPath = typeof item.path === "string" ? item.path : "";
          const resolvedImg = imgPath ? (path.isAbsolute(imgPath) ? imgPath : path.resolve(thread.cwd, imgPath)) : "";
          const title = resolvedImg ? `查看图片: ${path.basename(resolvedImg)}` : "查看图片";
          if (resolvedImg) {
            this.trackInspectedImage(thread, resolvedImg);
          }
          this.setActivityDetail(thread, itemId, {
            id: itemId,
            type: "image_view",
            title,
            status: isDone ? "completed" : "running",
            timestamp: ts,
            imagePath: resolvedImg || undefined,
          });
          this.pushActivity(thread, {
            id: itemId,
            type: "image_view",
            title,
            status: isDone ? "completed" : "running",
            imagePath: resolvedImg || undefined,
            hasDetail: Boolean(resolvedImg),
            timestamp: ts,
          });
        } else if (itemType === "imageGeneration") {
          const savedPath = typeof item.savedPath === "string" ? item.savedPath : "";
          const revisedPrompt = typeof item.revisedPrompt === "string" ? item.revisedPrompt : "";
          const resolvedImg = savedPath ? (path.isAbsolute(savedPath) ? savedPath : path.resolve(thread.cwd, savedPath)) : "";
          const status = String(item.status ?? (isDone ? "completed" : "running"));
          const title = resolvedImg ? `生成图片: ${path.basename(resolvedImg)}` : `生成图片 (${status})`;
          if (resolvedImg) {
            this.trackProducedArtifact(thread, resolvedImg, "image_gen", ts);
          }
          this.setActivityDetail(thread, itemId, {
            id: itemId,
            type: "image_gen",
            title,
            status,
            timestamp: ts,
            imagePath: resolvedImg || undefined,
            revisedPrompt: revisedPrompt.slice(0, 600) || undefined,
          });
          this.pushActivity(thread, {
            id: itemId,
            type: "image_gen",
            title,
            status,
            detail: revisedPrompt ? revisedPrompt.slice(0, 120) : undefined,
            imagePath: resolvedImg || undefined,
            hasDetail: Boolean(resolvedImg || revisedPrompt),
            timestamp: ts,
          });
        } else if (itemType === "mcpToolCall") {
          const srv = String(item.server ?? "mcp");
          const toolName = String(item.tool ?? "tool");
          const status = String(item.status ?? (isDone ? "completed" : "running"));
          const durationMs = typeof item.durationMs === "number" ? item.durationMs : null;
          this.pushActivity(thread, {
            id: itemId,
            type: "mcp",
            title: `MCP 工具: ${srv}/${toolName}`,
            status,
            durationMs,
            timestamp: ts,
          });
        } else if (itemType === "plan" && typeof item.text === "string" && item.text.trim()) {
          this.setActivityDetail(thread, itemId, {
            id: itemId,
            type: "plan",
            title: "制定执行计划",
            status: isDone ? "completed" : "running",
            timestamp: ts,
            reasoningText: item.text.slice(0, MAX_REASONING_CHARS),
          });
          this.pushActivity(thread, {
            id: itemId,
            type: "plan",
            title: `计划：${item.text.replace(/\s+/g, " ").slice(0, 96)}`,
            status: isDone ? "completed" : "running",
            hasDetail: true,
            timestamp: ts,
          });
        } else if (itemType === "collabAgentToolCall") {
          const receivers = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.map(String) : [];
          const subEntry: SubAgentInfo = {
            id: itemId,
            tool: String(item.tool ?? "collab"),
            status: String(item.status ?? "running"),
            prompt: typeof item.prompt === "string" ? item.prompt.slice(0, 220) : "",
            model: typeof item.model === "string" ? item.model : null,
            effort: typeof item.reasoningEffort === "string" ? item.reasoningEffort : null,
            receiverThreadIds: receivers,
            updatedAt: ts,
          };
          const existingIdx = thread.subAgents.findIndex((s) => s.id === itemId);
          if (existingIdx >= 0) thread.subAgents[existingIdx] = subEntry;
          else {
            thread.subAgents.push(subEntry);
            if (thread.subAgents.length > MAX_SUBAGENTS) thread.subAgents.shift();
          }
          this.pushActivity(thread, {
            id: itemId,
            type: "subagent",
            title: `Codex 子代理 (${subEntry.tool})`,
            status: subEntry.status,
            detail: subEntry.prompt ? subEntry.prompt.slice(0, 120) : undefined,
            timestamp: ts,
          });
        } else if (itemType === "subAgentActivity") {
          this.pushActivity(thread, {
            id: itemId,
            type: "subagent",
            title: `子代理活动 (${String(item.kind ?? "activity")})`,
            status: "running",
            detail: typeof item.agentPath === "string" ? item.agentPath : undefined,
            timestamp: ts,
          });
        } else if (itemType === "webSearch") {
          thread.sleepingUntil = null;
          this.pushActivity(thread, {
            id: itemId,
            type: "search",
            title: `联网搜索: ${String(item.query ?? "").slice(0, 120)}`,
            status: isDone ? "completed" : "running",
            timestamp: ts,
          });
        } else if (itemType === "sleep") {
          const durationMs = typeof item.durationMs === "number" && Number.isFinite(item.durationMs) ? item.durationMs : null;
          if (!isDone && durationMs && durationMs > 0) {
            thread.sleepingUntil = new Date(Date.now() + durationMs).toISOString();
          } else if (isDone) {
            thread.sleepingUntil = null;
          }
          const durLabel = formatDurationBrief(durationMs);
          this.pushActivity(thread, {
            id: itemId,
            type: "sleep",
            title: durLabel ? `持久模式休眠等待 (${durLabel})` : "持久模式休眠等待",
            status: isDone ? "completed" : "running",
            durationMs,
            detail: !isDone && thread.sleepingUntil ? `预计唤醒 ${new Date(thread.sleepingUntil).toLocaleTimeString()}` : undefined,
            timestamp: ts,
          });
        } else if (itemType === "contextCompaction") {
          thread.sleepingUntil = null;
          if (isDone) {
            thread.compactionCount = (thread.compactionCount ?? 0) + 1;
          }
          const seq = thread.compactionCount ?? 0;
          this.pushActivity(thread, {
            id: itemId,
            type: "compaction",
            title: isDone ? `上下文自动压缩（第 ${seq} 次）` : "正在自动压缩上下文...",
            status: isDone ? "completed" : "running",
            detail: "长程上下文滚动保活",
            timestamp: ts,
          });
        }
        if (itemType !== "sleep") {
          thread.sleepingUntil = null;
        }
        thread.updatedAt = ts;
        break;
      }
      case "turn/completed": {
        const turn = (params.turn ?? {}) as Record<string, unknown>;
        const turnStatus = String(turn.status ?? "completed");
        thread.activeTurnId = null;
        thread.sleepingUntil = null;
        thread.lastTurnStatus = turnStatus;
        const errObj = turn.error as Record<string, unknown> | string | null | undefined;
        thread.rateLimited = isRateLimitError(errObj);
        if (turnStatus === "failed" || thread.rateLimited) {
          thread.status = "failed";
          thread.lastError = typeof errObj === "string"
            ? errObj
            : errObj ? String(errObj.message ?? JSON.stringify(errObj)) : "Turn failed";
        } else if (turnStatus === "interrupted") {
          thread.status = "interrupted";
        } else {
          thread.status = "completed";
        }
        // Extract final agentMessage if present in turn.items
        if (Array.isArray(turn.items)) {
          const msgs = (turn.items as Record<string, unknown>[])
            .filter((i) => i.type === "agentMessage" && typeof i.text === "string" && (i.text as string).trim())
            .map((i) => i.text as string);
          if (msgs.length > 0) {
            thread.latestOutput = msgs[msgs.length - 1].slice(0, MAX_OUTPUT_CHARS);
            this.extractDeliverablesFromText(thread, thread.latestOutput, ts);
          }
        }
        // Clear stale approvals for this thread
        this.clearThreadApprovals(thread);
        thread.updatedAt = ts;
        this.emitThreadUpdate(thread);
        this.notifyWaiters();
        return;
      }
      case "error": {
        const errObj = (params.error ?? params) as Record<string, unknown>;
        thread.lastError = String(errObj.message ?? JSON.stringify(errObj));
        thread.updatedAt = ts;
        break;
      }
      default:
        break;
    }
    this.emitThreadUpdate(thread);
  }

  private trackInspectedImage(thread: InternalThread, absPath: string): void {
    if (!absPath) return;
    if (!thread.inspectedImages.includes(absPath)) {
      thread.inspectedImages.push(absPath);
      if (thread.inspectedImages.length > MAX_TRACKED_IMAGES) {
        thread.inspectedImages.shift();
      }
    }
  }

  private trackProducedArtifact(
    thread: InternalThread,
    rawPath: string,
    source: ProducedArtifactInfo["source"],
    ts: string
  ): void {
    if (!rawPath) return;
    const abs = path.isAbsolute(rawPath) ? rawPath : path.resolve(thread.cwd, rawPath);
    const entry: ProducedArtifactInfo = {
      path: abs,
      name: path.basename(abs),
      category: classifyArtifactCategory(abs),
      source,
      timestamp: ts,
    };
    const idx = thread.producedArtifacts.findIndex((a) => a.path === abs);
    if (idx >= 0) {
      thread.producedArtifacts[idx] = entry;
    } else {
      thread.producedArtifacts.push(entry);
      if (thread.producedArtifacts.length > MAX_TRACKED_ARTIFACTS) {
        thread.producedArtifacts.shift();
      }
    }
  }

  private extractDeliverablesFromText(thread: InternalThread, text: string, ts: string): void {
    if (!text) return;
    const matches = text.slice(-6000).matchAll(DELIVERABLE_EXT_RE);
    let checked = 0;
    for (const m of matches) {
      if (++checked > 25) break;
      const raw = m[1].replace(/^[`"'([<{]+|[`"')\]}>.,:;]+$/g, "");
      if (!raw || raw.startsWith("http://") || raw.startsWith("https://")) continue;
      const abs = path.isAbsolute(raw) ? raw : path.resolve(thread.cwd, raw);
      try {
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          this.trackProducedArtifact(thread, abs, "command", ts);
        }
      } catch {
        // ignore
      }
    }
  }

  private setActivityDetail(thread: InternalThread, id: string, detail: ActivityDetailRecord): void {
    thread.activityDetails.set(id, detail);
    if (thread.activityDetails.size > MAX_ACTIVITIES + 10) {
      const oldestKey = thread.activityDetails.keys().next().value;
      if (oldestKey) thread.activityDetails.delete(oldestKey);
    }
  }

  public getActivityDetail(threadId: string, activityId: string): ActivityDetailRecord | null {
    const t = this.threads.get(threadId);
    if (!t) return null;
    return t.activityDetails.get(activityId) ?? null;
  }

  private pushActivity(thread: InternalThread, entry: ActivityEntry): void {
    const idx = thread.activities.findIndex((a) => a.id === entry.id);
    if (idx >= 0) {
      thread.activities[idx] = { ...thread.activities[idx], ...entry };
    } else {
      thread.activities.push(entry);
      if (thread.activities.length > MAX_ACTIVITIES) {
        // Head-5 + tail-55 preservation so early planning/context steps are not evicted
        const evicted = thread.activities.splice(5, 1)[0];
        if (evicted) thread.activityDetails.delete(evicted.id);
      }
    }
  }

  private toSnapshot(t: InternalThread): ThreadSnapshot {
    return {
      threadId: t.threadId,
      projectId: t.projectId,
      role: t.role,
      taskId: t.taskId,
      claimToken: t.claimToken,
      interruptedByUser: t.interruptedByUser,
      rateLimited: t.rateLimited,
      cwd: t.cwd,
      model: t.model,
      effort: t.effort,
      sandbox: t.sandbox,
      approvalPolicy: t.approvalPolicy,
      status: t.status,
      activeTurnId: t.activeTurnId,
      lastTurnStatus: t.lastTurnStatus,
      lastError: t.lastError,
      reasoningSummary: t.reasoningSummary,
      latestOutput: t.latestOutput,
      plan: [...t.plan],
      subAgents: [...t.subAgents],
      activities: [...t.activities],
      inspectedImages: [...t.inspectedImages],
      producedArtifacts: [...t.producedArtifacts],
      pendingApprovals: [...t.pendingApprovals],
      startedAt: t.startedAt ?? null,
      lastHeartbeatAt: t.lastHeartbeatAt ?? t.updatedAt,
      sleepingUntil: t.sleepingUntil ?? null,
      compactionCount: t.compactionCount ?? 0,
      tokenUsage: t.tokenUsage ? { ...t.tokenUsage } : null,
      updatedAt: t.updatedAt,
    };
  }

  public addThreadListener(fn: (snapshot: ThreadSnapshot) => void): () => void {
    this.threadListeners.add(fn);
    return () => {
      this.threadListeners.delete(fn);
    };
  }

  public addApprovalTimeoutListener(listener: (event: ApprovalTimeoutEvent) => void): () => void {
    this.approvalTimeoutListeners.add(listener);
    return () => { this.approvalTimeoutListeners.delete(listener); };
  }

  private emitThreadUpdate(t: InternalThread): void {
    const snap = this.toSnapshot(t);
    if (this.onThreadUpdate) {
      try {
        this.onThreadUpdate(snap);
      } catch (err) {
        this.stderrTail.push(`[onThreadUpdate] ${err instanceof Error ? err.message : String(err)}`);
        if (this.stderrTail.length > 50) this.stderrTail.shift();
      }
    }
    for (const listener of [...this.threadListeners]) {
      try {
        listener(snap);
      } catch (err) {
        this.stderrTail.push(`[threadListener] ${err instanceof Error ? err.message : String(err)}`);
        if (this.stderrTail.length > 50) this.stderrTail.shift();
      }
    }
    this.notifyWaiters();
  }

  public listThreads(): ThreadSnapshot[] {
    return [...this.threads.values()].map((t) => this.toSnapshot(t));
  }

  public getThread(threadId: string): ThreadSnapshot | null {
    const t = this.threads.get(threadId);
    return t ? this.toSnapshot(t) : null;
  }

  private async startTurn(thread: InternalThread, params: Record<string, unknown>, spawning = false): Promise<void> {
    let result: { turn?: { id?: string; status?: string; error?: unknown } };
    try {
      result = await this.request("turn/start", { threadId: thread.threadId, ...params });
    } catch (err) {
      if (thread.status === "running" || thread.status === "waiting_approval") {
        thread.rateLimited = isRateLimitError(err);
        // With no confirmed turn, the dispatcher rolls back startup failures.
        if (spawning && !thread.activeTurnId && !thread.rateLimited) {
          thread.claimToken = null;
        }
        thread.status = "failed";
        thread.activeTurnId = null;
        thread.lastError = err instanceof Error ? err.message : String(err);
        this.clearThreadApprovals(thread);
        thread.updatedAt = nowIso();
        this.emitThreadUpdate(thread);
      }
      throw err;
    }

    if (thread.status !== "running" && thread.status !== "waiting_approval") return;
    const turn = result?.turn;
    if (turn?.status === "failed" || isRateLimitError(turn?.error)) {
      this.handleNotification("turn/completed", { threadId: thread.threadId, turn });
      return;
    }
    if (turn?.id) thread.activeTurnId ??= turn.id;
    this.emitThreadUpdate(thread);
  }

  public listPendingApprovals(): PendingApproval[] {
    return [...this.approvals.values()];
  }

  public async getStatus(): Promise<{
    connected: boolean;
    userAgent: string | null;
    account: unknown;
    rateLimits: unknown;
    models: unknown[];
    activeThreads: ThreadSnapshot[];
    pendingApprovals: PendingApproval[];
    errors: string[];
    rateLimitReadRejected?: boolean;
  }> {
    const errors: string[] = [];
    let account: unknown = null;
    let rateLimits: unknown = this.latestRateLimits;
    let rateLimitReadRejected = false;
    const models: unknown[] = [];

    try {
      await this.ensureConnected();
    } catch (err) {
      return {
        connected: false,
        userAgent: this.serverUserAgent,
        account: null,
        rateLimits: null,
        models: [],
        activeThreads: this.listThreads(),
        pendingApprovals: this.listPendingApprovals(),
        errors: [err instanceof Error ? err.message : String(err)],
      };
    }

    const fetchAllModels = async () => {
      let cursor: string | null = null;
      for (let page = 0; page < 10; page++) {
        const res: { data?: unknown[]; models?: unknown[]; nextCursor?: string | null } = await this.request("model/list", {
          cursor,
          limit: 100,
          includeHidden: false,
        });
        const items = Array.isArray(res?.data) ? res.data : Array.isArray(res?.models) ? res.models : [];
        models.push(...items);
        if (!res?.nextCursor) break;
        cursor = res.nextCursor;
      }
    };

    await Promise.all([
      this.request("account/read", { refreshToken: false })
        .then((res) => { account = res; })
        .catch((err) => { errors.push(`account/read: ${err instanceof Error ? err.message : String(err)}`); }),
      this.request("account/rateLimits/read")
        .then((res) => {
          rateLimits = res;
          this.latestRateLimits = res;
        })
        .catch((err) => {
          // Exclude the RPC method name itself from limit detection.
          const quotaError = err instanceof Error ? err.cause ?? err.message.replace("account/rateLimits/read", "") : err;
          rateLimitReadRejected = isRateLimitError(quotaError);
          errors.push(`account/rateLimits/read: ${err instanceof Error ? err.message : String(err)}`);
        }),
      fetchAllModels().catch((err) => {
        errors.push(`model/list: ${err instanceof Error ? err.message : String(err)}`);
      }),
    ]);

    return {
      connected: this.isConnected(),
      userAgent: this.serverUserAgent,
      account,
      rateLimits,
      models,
      activeThreads: this.listThreads(),
      pendingApprovals: this.listPendingApprovals(),
      errors,
      rateLimitReadRejected,
    };
  }

  public async spawnTask(opts: SpawnTaskOptions): Promise<ThreadSnapshot> {
    const sandbox: SandboxModeType = opts.sandbox ?? "workspace-write";
    const approvalPolicy: ApprovalPolicyMode = opts.approvalPolicy ?? "on-request";
    const approvalsReviewer = opts.approvalsReviewer ?? (approvalPolicy === "on-request" ? "auto_review" : "user");

    const startRes = await this.request<{
      thread: { id: string };
      model?: string;
      reasoningEffort?: string | null;
      cwd?: string;
    }>("thread/start", {
      cwd: opts.cwd,
      model: opts.model ?? null,
      sandbox,
      approvalPolicy,
      approvalsReviewer,
      developerInstructions: opts.developerInstructions ?? null,
    });

    const threadId = startRes.thread.id;
    const spawnedAt = nowIso();
    const internal: InternalThread = {
      threadId,
      projectId: opts.projectId ?? null,
      role: opts.role ?? "Codex Worker",
      taskId: opts.taskId ?? null,
      claimToken: opts.claimToken,
      interruptedByUser: opts.interruptedByUser,
      cwd: startRes.cwd ?? opts.cwd,
      model: startRes.model ?? opts.model ?? null,
      effort: opts.effort ?? startRes.reasoningEffort ?? null,
      sandbox,
      approvalPolicy,
      status: "running",
      activeTurnId: null,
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
      startedAt: spawnedAt,
      lastHeartbeatAt: spawnedAt,
      sleepingUntil: null,
      compactionCount: 0,
      tokenUsage: null,
      updatedAt: spawnedAt,
      loadedInProcess: true,
      activityDetails: new Map(),
    };
    this.threads.set(threadId, internal);
    this.emitThreadUpdate(internal);

    await this.startTurn(internal, {
      cwd: opts.cwd,
      model: opts.model ?? null,
      effort: opts.effort ?? null,
      approvalPolicy,
      approvalsReviewer,
      input: [{ type: "text", text: opts.prompt, text_elements: [] }],
    }, true);

    if (opts.async) {
      return this.toSnapshot(internal);
    }
    const waitMs = opts.waitMs ?? 120_000;
    const [result] = await this.waitForThreads([threadId], waitMs);
    return result ?? this.toSnapshot(internal);
  }

  public async sendMessage(threadId: string, opts: SendMessageOptions): Promise<ThreadSnapshot> {
    let internal = this.threads.get(threadId);
    const shouldSteer = opts.steerIfRunning !== false;

    // If running and steer requested, use turn/steer!
    if (internal && internal.loadedInProcess && internal.status === "running" && internal.activeTurnId && shouldSteer) {
      await this.request("turn/steer", {
        threadId,
        expectedTurnId: internal.activeTurnId,
        input: [{ type: "text", text: opts.text, text_elements: [] }],
      });
      this.pushActivity(internal, {
        id: randomUUID().slice(0, 8),
        type: "steer",
        title: `实时插话引导: ${opts.text.slice(0, 120)}`,
        status: "sent",
        timestamp: nowIso(),
      });
      internal.updatedAt = nowIso();
      this.emitThreadUpdate(internal);
      return this.toSnapshot(internal);
    }

    // Resume thread if not currently loaded in process (crash recovery / restart)
    if (!internal || !internal.loadedInProcess) {
      const resumed = await this.request<{
        thread: { id: string };
        model?: string;
        reasoningEffort?: string | null;
        cwd?: string;
      }>("thread/resume", {
        threadId,
        cwd: opts.cwd ?? internal?.cwd ?? null,
        model: opts.model ?? internal?.model ?? null,
        excludeTurns: true,
      });

      if (!internal) {
        const resumedAt = nowIso();
        internal = {
          threadId: resumed.thread.id,
          projectId: opts.projectId ?? null,
          role: "Codex Worker (Resumed)",
          taskId: null,
          cwd: resumed.cwd ?? opts.cwd ?? process.cwd(),
          model: resumed.model ?? opts.model ?? null,
          effort: opts.effort ?? resumed.reasoningEffort ?? null,
          sandbox: "workspace-write",
          approvalPolicy: "on-request",
          status: "idle",
          activeTurnId: null,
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
          startedAt: resumedAt,
          lastHeartbeatAt: resumedAt,
          sleepingUntil: null,
          compactionCount: 0,
          tokenUsage: null,
          updatedAt: resumedAt,
          loadedInProcess: true,
          activityDetails: new Map(),
        };
        this.threads.set(threadId, internal);
      } else {
        internal.loadedInProcess = true;
        if (!internal.projectId && opts.projectId) {
          internal.projectId = opts.projectId;
        }
      }
    }

    const turnTs = nowIso();
    internal.status = "running";
    internal.startedAt ??= turnTs;
    internal.lastHeartbeatAt = turnTs;
    internal.sleepingUntil = null;
    if (opts.model) internal.model = opts.model;
    if (opts.effort) internal.effort = opts.effort;
    internal.interruptedByUser = undefined;
    internal.rateLimited = undefined;
    internal.lastError = null;
    internal.latestOutput = "";
    internal.reasoningSummary = "";
    internal.updatedAt = turnTs;
    this.emitThreadUpdate(internal);

    await this.startTurn(internal, {
      cwd: opts.cwd ?? internal.cwd,
      model: opts.model ?? internal.model ?? null,
      effort: opts.effort ?? internal.effort ?? null,
      input: [{ type: "text", text: opts.text, text_elements: [] }],
    });

    if (opts.async) {
      return this.toSnapshot(internal);
    }
    const waitMs = opts.waitMs ?? 120_000;
    const [result] = await this.waitForThreads([threadId], waitMs);
    return result ?? this.toSnapshot(internal);
  }

  public async waitForThreads(threadIds: string[], timeoutMs = 60_000): Promise<ThreadSnapshot[]> {
    const isSettled = (id: string): boolean => {
      const t = this.threads.get(id);
      if (!t) return true;
      return t.status !== "running";
    };

    if (timeoutMs > 0 && !threadIds.every(isSettled)) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.waiters.delete(check);
          resolve();
        }, timeoutMs);
        const check = () => {
          if (threadIds.every(isSettled)) {
            clearTimeout(timer);
            this.waiters.delete(check);
            resolve();
          }
        };
        this.waiters.add(check);
        check();
      });
    }

    return threadIds
      .map((id) => this.threads.get(id))
      .filter((t): t is InternalThread => Boolean(t))
      .map((t) => this.toSnapshot(t));
  }

  /**
   * Event-driven wait: wakes immediately when ANY thread in projectId transitions to a terminal or waiting_approval state.
   */
  public async waitForProjectEvent(
    projectId: string,
    knownEventSeq: number,
    getProjectEventSeq: () => number,
    timeoutMs = 30_000
  ): Promise<{ wokeByEvent: boolean; eventSeq: number }> {
    if (getProjectEventSeq() > knownEventSeq) {
      return { wokeByEvent: true, eventSeq: getProjectEventSeq() };
    }
    const clampedMs = Math.max(200, Math.min(timeoutMs, 120_000));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(check);
        resolve({ wokeByEvent: false, eventSeq: getProjectEventSeq() });
      }, clampedMs);
      timer.unref();
      const check = () => {
        const cur = getProjectEventSeq();
        if (cur > knownEventSeq) {
          clearTimeout(timer);
          this.waiters.delete(check);
          resolve({ wokeByEvent: true, eventSeq: cur });
        }
      };
      this.waiters.add(check);
      check();
    });
  }

  public async interrupt(threadId: string): Promise<ThreadSnapshot | null> {
    const internal = this.threads.get(threadId);
    if (!internal) return null;
    return this.interruptThread(internal, true);
  }

  private async interruptThread(internal: InternalThread, interruptedByUser: boolean): Promise<ThreadSnapshot> {
    const previous = internal.interruptedByUser;
    const turnId = internal.activeTurnId;
    internal.interruptedByUser = interruptedByUser;
    if (turnId && this.isConnected()) {
      try {
        await this.requestRaw("turn/interrupt", { threadId: internal.threadId, turnId });
      } catch (err) {
        if (internal.activeTurnId === turnId) internal.interruptedByUser = previous;
        throw err;
      }
      if (internal.status !== "running" && internal.status !== "waiting_approval") return this.toSnapshot(internal);
    }
    internal.status = "interrupted";
    internal.activeTurnId = null;
    this.clearThreadApprovals(internal);
    internal.updatedAt = nowIso();
    this.emitThreadUpdate(internal);
    this.notifyWaiters();
    return this.toSnapshot(internal);
  }

  public async interruptAll(): Promise<ThreadSnapshot[]> {
    const running = [...this.threads.values()].filter((t) => t.status === "running" || t.status === "waiting_approval");
    const results: ThreadSnapshot[] = [];
    for (const t of running) {
      const snap = await this.interrupt(t.threadId).catch(() => null);
      if (snap) results.push(snap);
    }
    return results;
  }

  public reassignProjectThreads(
    fromProjectId: string,
    toProjectId: string,
    remappedTaskIds?: Record<string, string>
  ): string[] {
    const moved: string[] = [];
    for (const thread of this.threads.values()) {
      if (thread.projectId === fromProjectId) {
        thread.projectId = toProjectId;
        if (thread.taskId && remappedTaskIds?.[thread.taskId]) {
          thread.taskId = remappedTaskIds[thread.taskId];
        }
        moved.push(thread.threadId);
      }
    }
    return moved;
  }

  public async broadcastMessage(
    text: string,
    threadIds?: string[]
  ): Promise<Array<{ threadId: string; role: string; ok: boolean; error?: string }>> {
    const targets = threadIds?.length
      ? threadIds.map((id) => this.threads.get(id)).filter((t): t is InternalThread => Boolean(t))
      : [...this.threads.values()].filter((t) => t.status === "running" || t.status === "idle" || t.status === "completed");

    return Promise.all(
      targets.map(async (t) => {
        try {
          await this.sendMessage(t.threadId, { text, steerIfRunning: true, async: true });
          return { threadId: t.threadId, role: t.role, ok: true };
        } catch (err) {
          return { threadId: t.threadId, role: t.role, ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      })
    );
  }

  public async resolveApproval(approvalId: string, decision: ApprovalDecision): Promise<{ ok: boolean; approval?: PendingApproval }> {
    const approval = this.approvals.get(approvalId);
    if (!approval) return { ok: false };

    const payload =
      approval.method === "item/permissions/requestApproval"
        ? {
            permissions: decision === "accept" || decision === "acceptForSession" ? approval.details.permissions ?? {} : {},
            scope: decision === "acceptForSession" ? "session" : "turn",
          }
        : { decision };

    // Send frame FIRST so state stays consistent if stdin fails
    this.sendFrame({
      id: approval.requestId,
      result: payload,
    });
    this.removeApproval(approvalId);

    const thread = this.threads.get(approval.threadId);
    if (thread) {
      thread.pendingApprovals = thread.pendingApprovals.filter((a) => a.id !== approvalId);
      if (thread.pendingApprovals.length === 0 && thread.status === "waiting_approval") {
        thread.status = "running";
      }
      this.pushActivity(thread, {
        id: approval.id,
        type: "approval",
        title: `${approval.summary} → ${decision}`,
        status: decision === "decline" || decision === "cancel" ? "declined" : "approved",
        timestamp: nowIso(),
      });
      thread.updatedAt = nowIso();
      this.emitThreadUpdate(thread);
    }
    return { ok: true, approval };
  }
}
