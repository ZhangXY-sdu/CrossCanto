import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ChatGptPlanTier, GooglePlanTier } from "../scheduler/subscriptions.js";
import {
  createEmptySwarmState,
  lockPathsOverlap,
  normalizeLockPath,
  type FileLockRecord,
  type SwarmMemberRecord,
  type SwarmMemberStatus,
  type SwarmRelayEvent,
  type SwarmSessionState,
} from "../swarm/bridge.js";
import {
  assessVerificationCommand,
  executeSandboxedVerificationCommand,
  type VerifyRiskLevel,
} from "./verify-guard.js";

export type CollaborationMode =
  | "plan_execute"
  | "co_create"
  | "parallel_research"
  | "debate"
  | "autonomous_team"
  | "custom";

export type AgentActor = "gemini" | "codex" | "human";
export type TaskStatus = "todo" | "running" | "in_review" | "rework" | "awaiting_human" | "done" | "blocked";
export type MessageKind =
  | "plan"
  | "challenge"
  | "proposal"
  | "review"
  | "rework"
  | "rebuttal"
  | "verdict"
  | "human_note"
  | "system";

export type RolePresetKey = "planner" | "executor" | "reviewer";
export type TeamLanguage = "zh-CN" | "en" | "auto";
export type MemoryCategory = "decision" | "pitfall" | "fact" | "convention";

export interface MemoryItemRecord {
  id: string;
  category: MemoryCategory;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  sourceAgent: string;
  refs: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PinnedFileRecord {
  relPath: string;
  note: string;
  pinnedAt: string;
}

export interface CustomWorkflowStage {
  id: string;
  title: string;
  description?: string;
  owner: AgentActor;
  reviewer?: AgentActor | "none";
  dependsOn?: string[];
  acceptanceCriteria?: string;
  verifyCommand?: string | null;
  artifacts?: string[];
}

export interface CustomWorkflowPreset {
  id: string;
  name: string;
  description: string;
  roleModels?: RoleModelMap;
  maxReworks?: number;
  stages: CustomWorkflowStage[];
  updatedAt: string;
}

export interface RoleModelSpec {
  model: string | null;
  effort: string | null;
}

export type RoleModelMap = Partial<Record<RolePresetKey, RoleModelSpec>>;

export interface GlobalModelSettings {
  defaultCodexModel: string | null;
  defaultCodexEffort: string | null;
  lockCodexModel: boolean;
  defaultApprovalPolicy: "on-request" | "untrusted" | "never";
  roleModels: RoleModelMap;
  language: TeamLanguage;
  maxParallelCodex: number;
  googlePlan: GooglePlanTier;
  chatgptPlan: ChatGptPlanTier;
  updatedAt: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  rootPath: string;
  storageDir: string | null;
  mode: CollaborationMode;
  defaultCodexModel: string | null;
  defaultCodexEffort: string | null;
  lockCodexModel: boolean;
  roleModels: RoleModelMap;
  language: TeamLanguage;
  maxParallelCodex: number;
  defaultApprovalPolicy: "on-request" | "untrusted" | "never";
  maxReworks: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummaryRecord extends ProjectRecord {
  taskCount: number;
  doneTaskCount: number;
  messageCount: number;
  memoryCount: number;
  runCount: number;
  experimentCount: number;
  isIsolated: boolean;
  storagePath: string;
  rootExists: boolean;
}

export interface DeleteProjectResult {
  deleted: boolean;
  projectId: string;
  projectName: string;
  purgedFiles: boolean;
  purgedPath: string | null;
  remainingProjects: number;
}

export interface MergeProjectsResult {
  sourceProjectId: string;
  sourceProjectName: string;
  targetProjectId: string;
  targetProjectName: string;
  merged: {
    tasks: number;
    remappedTaskIds: Record<string, string>;
    messages: number;
    memoryItems: number;
    runs: number;
    pinnedFiles: number;
    experiments: number;
    swarmMembers: number;
    swarmRelays: number;
    approvedCommands: number;
    workflows: number;
    memoryDocAppended: boolean;
  };
  sourceDeleted: boolean;
  sourcePurgedPath: string | null;
}

export interface VerificationResult {
  passed: boolean;
  checkedAt: string;
  command: string | null;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  requiresApproval?: boolean;
  blocked?: boolean;
  riskLevel?: VerifyRiskLevel;
  riskReason?: string;
  sandboxed?: boolean;
  artifacts: Array<{
    path: string;
    exists: boolean;
    sizeBytes: number;
    sha256: string | null;
  }>;
}

export type CitationStatus = "unverified" | "verified" | "suspicious";

export interface CitationRecord {
  key: string;
  citation: string;
  doi?: string;
  url?: string;
  verified: CitationStatus;
  evidenceNote?: string;
  checkedAt?: string;
}

export type ExperimentVerdict = "supported" | "rejected" | "inconclusive" | "baseline" | "robustness";

export interface ExperimentRecord {
  id: string;
  title: string;
  hypothesis: string;
  method: string;
  dataset: string;
  sampleSize: string;
  scriptPath: string;
  command: string;
  metrics: Record<string, string | number | boolean | null>;
  verdict: ExperimentVerdict;
  citations: CitationRecord[];
  artifacts: string[];
  notes: string;
  recordedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  owner: AgentActor;
  reviewer: AgentActor | "none";
  dependsOn: string[];
  ready: boolean;
  status: TaskStatus;
  acceptanceCriteria: string;
  verifyCommand: string | null;
  reworkCount: number;
  maxReworks: number;
  codexThreadId: string | null;
  worktreePath: string | null;
  artifacts: string[];
  lastVerify: VerificationResult | null;
  claimToken?: string | null;
  claimedBy?: string | null;
  leaseExpiresAt?: string | null;
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  taskId: string | null;
  fromAgent: string;
  toAgent: string;
  kind: MessageKind;
  round: number;
  side: "pro" | "con" | "branch_a" | "branch_b" | null;
  content: string;
  refs: string[];
  createdAt: string;
}

export interface PersistedRunRecord {
  threadId: string;
  taskId: string | null;
  role: string;
  model: string | null;
  effort: string | null;
  cwd: string;
  status: string;
  lastSummary: string;
  finalOutput: string;
  updatedAt: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function inferRolePreset(role?: string): RolePresetKey {
  const s = (role ?? "").toLowerCase();
  if (/plan|architect|lead|design|规划|架构|方案/.test(s)) return "planner";
  if (/review|audit|critic|debate|advocate|judge|审|评|复核|辩|反方|正方/.test(s)) return "reviewer";
  return "executor";
}

const DEFAULT_MEMORY_TEMPLATE = (name: string, rootPath: string) => `# 项目共享记忆 · ${name}

> 路径：\`${rootPath}\`
> 本文件由 Gemini（Antigravity）与 GPT（Codex）以及用户共同维护，是跨会话、跨模型的单一事实来源。

## 1. 项目目标与验收口径
- （待补充）

## 2. 已确认决策（Decisions）
- （记录已敲定的研究设计、变量口径、架构选型与原因）

## 3. 避坑与失败记录（Lessons Learned）
- （记录已验证行不通的尝试，防止返工重踩）

## 4. 关键资料与产物索引（Sources & Artifacts）
- （记录原始数据、核心脚本、论文稿件与关键产出路径）
`;

function writeFileAtomic(filePath: string, content: string): void {
  const tmp = `${filePath}.${randomUUID().slice(0, 6)}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, filePath);
}

function hashFileStream(absPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = fs.createReadStream(absPath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex").slice(0, 16)));
  });
}

function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export class TeamLedger {
  private readonly registryDb: DatabaseSync;
  private readonly projectDbs = new Map<string, DatabaseSync>();
  private readonly revisions = new Map<string, number>();

  constructor(private readonly dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.registryDb = new DatabaseSync(path.join(dataDir, "registry.sqlite"));
    this.registryDb.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root_path TEXT NOT NULL,
        storage_dir TEXT,
        mode TEXT NOT NULL DEFAULT 'plan_execute',
        default_codex_model TEXT,
        default_codex_effort TEXT,
        lock_codex_model INTEGER NOT NULL DEFAULT 1,
        role_models_json TEXT NOT NULL DEFAULT '{}',
        language TEXT NOT NULL DEFAULT 'zh-CN',
        max_parallel_codex INTEGER NOT NULL DEFAULT 4,
        default_approval_policy TEXT NOT NULL DEFAULT 'on-request',
        max_reworks INTEGER NOT NULL DEFAULT 3,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS global_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        default_codex_model TEXT,
        default_codex_effort TEXT,
        lock_codex_model INTEGER NOT NULL DEFAULT 1,
        default_approval_policy TEXT NOT NULL DEFAULT 'on-request',
        role_models_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );
    `);

    // Safe migration for existing registry databases
    const cols = this.registryDb.prepare("PRAGMA table_info(projects)").all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has("lock_codex_model")) {
      this.registryDb.exec("ALTER TABLE projects ADD COLUMN lock_codex_model INTEGER NOT NULL DEFAULT 1");
    }
    if (!colNames.has("role_models_json")) {
      this.registryDb.exec("ALTER TABLE projects ADD COLUMN role_models_json TEXT NOT NULL DEFAULT '{}'");
    }
    if (!colNames.has("language")) {
      this.registryDb.exec("ALTER TABLE projects ADD COLUMN language TEXT NOT NULL DEFAULT 'zh-CN'");
    }
    if (!colNames.has("max_parallel_codex")) {
      this.registryDb.exec("ALTER TABLE projects ADD COLUMN max_parallel_codex INTEGER NOT NULL DEFAULT 4");
    }
    if (!colNames.has("storage_dir")) {
      this.registryDb.exec("ALTER TABLE projects ADD COLUMN storage_dir TEXT");
    }

    // Drop legacy UNIQUE constraint on root_path so users can create multiple isolated topic projects in the same workspace
    const tableSqlRow = this.registryDb
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'projects'")
      .get() as { sql?: string } | undefined;
    if (tableSqlRow?.sql && /root_path\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(tableSqlRow.sql)) {
      this.registryDb.exec(`
        BEGIN TRANSACTION;
        CREATE TABLE projects_v2 (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          root_path TEXT NOT NULL,
          storage_dir TEXT,
          mode TEXT NOT NULL DEFAULT 'plan_execute',
          default_codex_model TEXT,
          default_codex_effort TEXT,
          lock_codex_model INTEGER NOT NULL DEFAULT 1,
          role_models_json TEXT NOT NULL DEFAULT '{}',
          language TEXT NOT NULL DEFAULT 'zh-CN',
          max_parallel_codex INTEGER NOT NULL DEFAULT 4,
          default_approval_policy TEXT NOT NULL DEFAULT 'on-request',
          max_reworks INTEGER NOT NULL DEFAULT 3,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO projects_v2 (
          id, name, root_path, storage_dir, mode, default_codex_model, default_codex_effort,
          lock_codex_model, role_models_json, language, max_parallel_codex,
          default_approval_policy, max_reworks, created_at, updated_at
        )
        SELECT
          id, name, root_path, storage_dir, mode, default_codex_model, default_codex_effort,
          lock_codex_model, role_models_json, language, max_parallel_codex,
          default_approval_policy, max_reworks, created_at, updated_at
        FROM projects;
        DROP TABLE projects;
        ALTER TABLE projects_v2 RENAME TO projects;
        COMMIT;
      `);
    }

    const gCols = this.registryDb.prepare("PRAGMA table_info(global_settings)").all() as Array<{ name: string }>;
    const gColNames = new Set(gCols.map((c) => c.name));
    if (!gColNames.has("language")) {
      this.registryDb.exec("ALTER TABLE global_settings ADD COLUMN language TEXT NOT NULL DEFAULT 'zh-CN'");
    }
    if (!gColNames.has("max_parallel_codex")) {
      this.registryDb.exec("ALTER TABLE global_settings ADD COLUMN max_parallel_codex INTEGER NOT NULL DEFAULT 4");
    }
    if (!gColNames.has("google_plan")) {
      this.registryDb.exec("ALTER TABLE global_settings ADD COLUMN google_plan TEXT NOT NULL DEFAULT 'pro'");
    }
    if (!gColNames.has("chatgpt_plan")) {
      this.registryDb.exec("ALTER TABLE global_settings ADD COLUMN chatgpt_plan TEXT NOT NULL DEFAULT 'auto'");
    }

    const existingGlobal = this.registryDb.prepare("SELECT id FROM global_settings WHERE id = 1").get();
    if (!existingGlobal) {
      this.registryDb
        .prepare(
          `INSERT INTO global_settings (id, default_codex_model, default_codex_effort, lock_codex_model, default_approval_policy, role_models_json, google_plan, chatgpt_plan, updated_at)
           VALUES (1, NULL, NULL, 1, 'on-request', '{}', 'pro', 'auto', ?)`
        )
        .run(nowIso());
    }
  }

  public close(): void {
    for (const db of this.projectDbs.values()) {
      db.close();
    }
    this.projectDbs.clear();
    this.registryDb.close();
  }

  public getGlobalSettings(): GlobalModelSettings {
    const row = this.registryDb.prepare("SELECT * FROM global_settings WHERE id = 1").get() as Record<string, unknown>;
    return {
      defaultCodexModel: row.default_codex_model ? String(row.default_codex_model) : null,
      defaultCodexEffort: row.default_codex_effort ? String(row.default_codex_effort) : null,
      lockCodexModel: Boolean(row.lock_codex_model),
      defaultApprovalPolicy: String(row.default_approval_policy) as GlobalModelSettings["defaultApprovalPolicy"],
      roleModels: safeJsonParse<RoleModelMap>(row.role_models_json, {}),
      language: (row.language ? String(row.language) : "zh-CN") as TeamLanguage,
      maxParallelCodex: Number(row.max_parallel_codex ?? 4),
      googlePlan: (row.google_plan ? String(row.google_plan) : "pro") as GooglePlanTier,
      chatgptPlan: (row.chatgpt_plan ? String(row.chatgpt_plan) : "auto") as ChatGptPlanTier,
      updatedAt: String(row.updated_at),
    };
  }

  public updateGlobalSettings(patch: {
    defaultCodexModel?: string | null;
    defaultCodexEffort?: string | null;
    lockCodexModel?: boolean;
    defaultApprovalPolicy?: GlobalModelSettings["defaultApprovalPolicy"];
    roleModels?: RoleModelMap;
    language?: TeamLanguage;
    maxParallelCodex?: number;
    googlePlan?: GooglePlanTier;
    chatgptPlan?: ChatGptPlanTier;
  }): GlobalModelSettings {
    const cur = this.getGlobalSettings();
    const next: GlobalModelSettings = {
      defaultCodexModel: patch.defaultCodexModel !== undefined ? patch.defaultCodexModel : cur.defaultCodexModel,
      defaultCodexEffort: patch.defaultCodexEffort !== undefined ? patch.defaultCodexEffort : cur.defaultCodexEffort,
      lockCodexModel: patch.lockCodexModel !== undefined ? patch.lockCodexModel : cur.lockCodexModel,
      defaultApprovalPolicy: patch.defaultApprovalPolicy ?? cur.defaultApprovalPolicy,
      roleModels: patch.roleModels !== undefined ? patch.roleModels : cur.roleModels,
      language: patch.language ?? cur.language,
      maxParallelCodex: patch.maxParallelCodex !== undefined ? Math.max(1, Math.min(8, patch.maxParallelCodex)) : cur.maxParallelCodex,
      googlePlan: patch.googlePlan ?? cur.googlePlan,
      chatgptPlan: patch.chatgptPlan ?? cur.chatgptPlan,
      updatedAt: nowIso(),
    };
    this.registryDb
      .prepare(
        `UPDATE global_settings
         SET default_codex_model = ?, default_codex_effort = ?, lock_codex_model = ?, default_approval_policy = ?, role_models_json = ?, language = ?, max_parallel_codex = ?, google_plan = ?, chatgpt_plan = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(
        next.defaultCodexModel,
        next.defaultCodexEffort,
        next.lockCodexModel ? 1 : 0,
        next.defaultApprovalPolicy,
        JSON.stringify(next.roleModels),
        next.language,
        next.maxParallelCodex,
        next.googlePlan,
        next.chatgptPlan,
        next.updatedAt
      );
    return next;
  }

  public resolveCodexConfig(opts: {
    projectId?: string | null;
    role?: string;
    requestedModel?: string;
    requestedEffort?: string;
    requestedApprovalPolicy?: "on-request" | "untrusted" | "never";
  }): {
    model: string | undefined;
    effort: string | undefined;
    approvalPolicy: "on-request" | "untrusted" | "never";
    enforcedByUserLock: boolean;
    roleKey: RolePresetKey;
    language: TeamLanguage;
    maxParallelCodex: number;
  } {
    const globalCfg = this.getGlobalSettings();
    const proj = opts.projectId ? this.getProject(opts.projectId) : null;
    const roleKey = inferRolePreset(opts.role);

    const lock = proj ? proj.lockCodexModel : globalCfg.lockCodexModel;
    const approvalPolicy = opts.requestedApprovalPolicy ?? proj?.defaultApprovalPolicy ?? globalCfg.defaultApprovalPolicy;
    const language = proj?.language ?? globalCfg.language;
    const maxParallelCodex = proj?.maxParallelCodex ?? globalCfg.maxParallelCodex;

    const projRole = proj?.roleModels?.[roleKey];
    const globRole = globalCfg.roleModels?.[roleKey];
    const configuredModel = projRole?.model || proj?.defaultCodexModel || globRole?.model || globalCfg.defaultCodexModel || undefined;
    const configuredEffort = projRole?.effort || proj?.defaultCodexEffort || globRole?.effort || globalCfg.defaultCodexEffort || undefined;

    if (lock && (configuredModel || configuredEffort)) {
      return {
        model: configuredModel ?? opts.requestedModel,
        effort: configuredEffort ?? opts.requestedEffort,
        approvalPolicy,
        enforcedByUserLock: true,
        roleKey,
        language,
        maxParallelCodex,
      };
    }

    return {
      model: opts.requestedModel ?? configuredModel,
      effort: opts.requestedEffort ?? configuredEffort,
      approvalPolicy,
      enforcedByUserLock: false,
      roleKey,
      language,
      maxParallelCodex,
    };
  }

  private mapProject(row: Record<string, unknown>): ProjectRecord {
    return {
      id: String(row.id),
      name: String(row.name),
      rootPath: String(row.root_path),
      storageDir: row.storage_dir ? String(row.storage_dir) : null,
      mode: String(row.mode) as CollaborationMode,
      defaultCodexModel: row.default_codex_model ? String(row.default_codex_model) : null,
      defaultCodexEffort: row.default_codex_effort ? String(row.default_codex_effort) : null,
      lockCodexModel: Boolean(row.lock_codex_model ?? 1),
      roleModels: safeJsonParse<RoleModelMap>(row.role_models_json, {}),
      language: (row.language ? String(row.language) : "zh-CN") as TeamLanguage,
      maxParallelCodex: Number(row.max_parallel_codex ?? 4),
      defaultApprovalPolicy: String(row.default_approval_policy) as ProjectRecord["defaultApprovalPolicy"],
      maxReworks: Number(row.max_reworks ?? 3),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public listProjects(): ProjectRecord[] {
    const rows = this.registryDb
      .prepare("SELECT * FROM projects ORDER BY updated_at DESC")
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapProject(r));
  }

  public findProjectByPath(dirPath: string): ProjectRecord | null {
    const resolved = path.resolve(dirPath);
    const all = this.listProjects();
    // 1. Exact root_path match (most recently updated if multiple isolated projects share the folder)
    const exact = all.find((p) => p.rootPath === resolved);
    if (exact) return exact;
    // 2. Nearest ancestor root_path (e.g. git worktree or subfolder inside a registered project)
    let best: ProjectRecord | null = null;
    for (const p of all) {
      const prefix = p.rootPath.endsWith(path.sep) ? p.rootPath : `${p.rootPath}${path.sep}`;
      if (resolved.startsWith(prefix)) {
        if (!best || p.rootPath.length > best.rootPath.length) {
          best = p;
        }
      }
    }
    return best;
  }

  public getProject(projectIdOrPath: string): ProjectRecord | null {
    const trimmed = projectIdOrPath.trim();
    if (!trimmed) return null;
    const byId = this.registryDb
      .prepare("SELECT * FROM projects WHERE id = ?")
      .get(trimmed) as Record<string, unknown> | undefined;
    if (byId) return this.mapProject(byId);

    const resolved = path.resolve(trimmed);
    const byPath = this.registryDb
      .prepare("SELECT * FROM projects WHERE root_path = ? ORDER BY updated_at DESC LIMIT 1")
      .get(resolved) as Record<string, unknown> | undefined;
    if (byPath) return this.mapProject(byPath);

    // Exact case-insensitive project name match (only when unique)
    const byNameRows = this.registryDb
      .prepare("SELECT * FROM projects WHERE lower(name) = lower(?)")
      .all(trimmed) as Record<string, unknown>[];
    if (byNameRows.length === 1) return this.mapProject(byNameRows[0]);
    return null;
  }

  public ensureProject(
    rootPath: string,
    opts?: {
      name?: string;
      forceNew?: boolean;
      mode?: CollaborationMode;
      defaultCodexModel?: string | null;
      defaultCodexEffort?: string | null;
      lockCodexModel?: boolean;
      roleModels?: RoleModelMap;
      language?: TeamLanguage;
      maxParallelCodex?: number;
      defaultApprovalPolicy?: ProjectRecord["defaultApprovalPolicy"];
      maxReworks?: number;
    }
  ): ProjectRecord {
    const resolved = path.resolve(rootPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`项目目录不存在: ${resolved}`);
    }

    const samePathRows = this.registryDb
      .prepare("SELECT * FROM projects WHERE root_path = ? ORDER BY updated_at DESC")
      .all(resolved) as Record<string, unknown>[];
    const samePathProjects = samePathRows.map((r) => this.mapProject(r));

    const ts = nowIso();
    const requestedName = opts?.name?.trim() || "";

    if (!opts?.forceNew && samePathProjects.length > 0) {
      // Reuse existing project in the same folder by default so multi-stage work never loses shared memory!
      // Only create a second isolated project in the same folder when forceNew: true is explicitly passed.
      const existing =
        (requestedName
          ? samePathProjects.find((p) => p.name.toLowerCase() === requestedName.toLowerCase())
          : undefined) ?? samePathProjects[0];
      const patch = { ...opts };
      delete patch.forceNew;
      // Preserve the existing project's established name when a stage label is passed without forceNew
      if (requestedName && existing.name.toLowerCase() !== requestedName.toLowerCase()) {
        delete patch.name;
      }
      if (Object.keys(patch).length > 0) return this.updateProject(existing.id, patch);
      this.getProjectDb(existing);
      return existing;
    }

    const globalCfg = this.getGlobalSettings();
    const id = randomUUID().slice(0, 8);
    const name = requestedName || path.basename(resolved) || "Project";
    // First project in a directory uses <rootPath>/.duo-team; additional isolated projects use <rootPath>/.duo-team/projects/<id>
    const storageDir =
      samePathProjects.length > 0 || opts?.forceNew
        ? path.join(resolved, ".duo-team", "projects", id)
        : null;
    const mode: CollaborationMode = opts?.mode ?? "plan_execute";
    const defaultCodexModel = opts?.defaultCodexModel !== undefined ? opts.defaultCodexModel : globalCfg.defaultCodexModel;
    const defaultCodexEffort = opts?.defaultCodexEffort !== undefined ? opts.defaultCodexEffort : globalCfg.defaultCodexEffort;
    const lockCodexModel = opts?.lockCodexModel !== undefined ? opts.lockCodexModel : globalCfg.lockCodexModel;
    const roleModels = opts?.roleModels !== undefined ? opts.roleModels : globalCfg.roleModels;
    const language = opts?.language ?? globalCfg.language;
    const maxParallelCodex = opts?.maxParallelCodex ?? globalCfg.maxParallelCodex;
    const defaultApprovalPolicy = opts?.defaultApprovalPolicy ?? globalCfg.defaultApprovalPolicy;
    const maxReworks = opts?.maxReworks ?? 3;

    this.registryDb
      .prepare(
        `INSERT INTO projects (id, name, root_path, storage_dir, mode, default_codex_model, default_codex_effort, lock_codex_model, role_models_json, language, max_parallel_codex, default_approval_policy, max_reworks, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        name,
        resolved,
        storageDir,
        mode,
        defaultCodexModel,
        defaultCodexEffort,
        lockCodexModel ? 1 : 0,
        JSON.stringify(roleModels),
        language,
        maxParallelCodex,
        defaultApprovalPolicy,
        maxReworks,
        ts,
        ts
      );

    const project = this.getProject(id)!;
    this.getProjectDb(project);
    return project;
  }

  public updateProject(
    projectId: string,
    patch: {
      name?: string;
      mode?: CollaborationMode;
      defaultCodexModel?: string | null;
      defaultCodexEffort?: string | null;
      lockCodexModel?: boolean;
      roleModels?: RoleModelMap;
      language?: TeamLanguage;
      maxParallelCodex?: number;
      defaultApprovalPolicy?: ProjectRecord["defaultApprovalPolicy"];
      maxReworks?: number;
    }
  ): ProjectRecord {
    const current = this.getProject(projectId);
    if (!current) throw new Error(`项目不存在: ${projectId}`);
    const next: ProjectRecord = {
      ...current,
      name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
      mode: patch.mode ?? current.mode,
      defaultCodexModel: patch.defaultCodexModel !== undefined ? patch.defaultCodexModel : current.defaultCodexModel,
      defaultCodexEffort: patch.defaultCodexEffort !== undefined ? patch.defaultCodexEffort : current.defaultCodexEffort,
      lockCodexModel: patch.lockCodexModel !== undefined ? patch.lockCodexModel : current.lockCodexModel,
      roleModels: patch.roleModels !== undefined ? patch.roleModels : current.roleModels,
      language: patch.language ?? current.language,
      maxParallelCodex: patch.maxParallelCodex !== undefined ? Math.max(1, Math.min(8, patch.maxParallelCodex)) : current.maxParallelCodex,
      defaultApprovalPolicy: patch.defaultApprovalPolicy ?? current.defaultApprovalPolicy,
      maxReworks: patch.maxReworks ?? current.maxReworks,
      updatedAt: nowIso(),
    };
    this.registryDb
      .prepare(
        `UPDATE projects
         SET name = ?, mode = ?, default_codex_model = ?, default_codex_effort = ?, lock_codex_model = ?, role_models_json = ?, language = ?, max_parallel_codex = ?, default_approval_policy = ?, max_reworks = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        next.name,
        next.mode,
        next.defaultCodexModel,
        next.defaultCodexEffort,
        next.lockCodexModel ? 1 : 0,
        JSON.stringify(next.roleModels),
        next.language,
        next.maxParallelCodex,
        next.defaultApprovalPolicy,
        next.maxReworks,
        next.updatedAt,
        current.id
      );
    return next;
  }

  public listProjectSummaries(): ProjectSummaryRecord[] {
    const projects = this.listProjects();
    return projects.map((project) => {
      const storagePath = this.teamDir(project);
      const rootExists = fs.existsSync(project.rootPath);
      let taskCount = 0;
      let doneTaskCount = 0;
      let messageCount = 0;
      let memoryCount = 0;
      let runCount = 0;
      let experimentCount = 0;
      const dbFile = path.join(storagePath, "ledger.sqlite");
      if (rootExists && fs.existsSync(dbFile)) {
        try {
          const db = this.getProjectDb(project);
          taskCount = Number((db.prepare("SELECT COUNT(*) AS c FROM tasks").get() as { c: number } | undefined)?.c ?? 0);
          doneTaskCount = Number(
            (db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE status = 'done'").get() as { c: number } | undefined)?.c ?? 0
          );
          messageCount = Number((db.prepare("SELECT COUNT(*) AS c FROM messages").get() as { c: number } | undefined)?.c ?? 0);
          memoryCount = Number((db.prepare("SELECT COUNT(*) AS c FROM memory_items").get() as { c: number } | undefined)?.c ?? 0);
          runCount = Number((db.prepare("SELECT COUNT(*) AS c FROM runs").get() as { c: number } | undefined)?.c ?? 0);
          experimentCount = Number(
            (db.prepare("SELECT COUNT(*) AS c FROM experiments").get() as { c: number } | undefined)?.c ?? 0
          );
        } catch {
          // Gracefully return zero counts if ledger file is unreadable
        }
      }
      return {
        ...project,
        taskCount,
        doneTaskCount,
        messageCount,
        memoryCount,
        runCount,
        experimentCount,
        isIsolated: Boolean(project.storageDir),
        storagePath,
        rootExists,
      };
    });
  }

  public renameProject(projectId: string, newName: string): ProjectRecord {
    const trimmed = newName.trim();
    if (!trimmed) throw new Error("新项目名称不能为空");
    const updated = this.updateProject(projectId, { name: trimmed });
    this.touchProject(updated.id);
    return updated;
  }

  public deleteProject(projectId: string, opts?: { purgeFiles?: boolean }): DeleteProjectResult {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);

    const dir = path.resolve(this.teamDir(project));
    const cached = this.projectDbs.get(project.id);
    if (cached) {
      try {
        cached.close();
      } catch {
        // ignore close error
      }
      this.projectDbs.delete(project.id);
    }
    this.revisions.delete(project.id);

    this.registryDb.prepare("DELETE FROM projects WHERE id = ?").run(project.id);
    const remaining = this.listProjects();

    let purgedFiles = false;
    let purgedPath: string | null = null;
    if (opts?.purgeFiles && fs.existsSync(dir)) {
      const stillShared = remaining.some((p) => path.resolve(this.teamDir(p)) === dir);
      if (!stillShared) {
        const rootResolved = path.resolve(project.rootPath);
        const primaryDotTeam = path.resolve(rootResolved, ".duo-team");
        const isolatedBase = path.resolve(primaryDotTeam, "projects");
        if (project.storageDir) {
          const rel = path.relative(isolatedBase, dir);
          if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
            fs.rmSync(dir, { recursive: true, force: true });
            purgedFiles = true;
            purgedPath = dir;
          }
        } else if (dir === primaryDotTeam) {
          const hasSiblingIsolated =
            remaining.some((p) => path.resolve(p.rootPath) === rootResolved && Boolean(p.storageDir)) ||
            (fs.existsSync(isolatedBase) && fs.readdirSync(isolatedBase).length > 0);
          if (hasSiblingIsolated) {
            for (const fname of ["ledger.sqlite", "ledger.sqlite-wal", "ledger.sqlite-shm", "memory.md"]) {
              const targetFile = path.join(dir, fname);
              if (fs.existsSync(targetFile)) fs.rmSync(targetFile, { force: true });
            }
            purgedFiles = true;
            purgedPath = path.join(dir, "ledger.sqlite");
          } else {
            fs.rmSync(dir, { recursive: true, force: true });
            purgedFiles = true;
            purgedPath = dir;
          }
        }
      }
    }

    return {
      deleted: true,
      projectId: project.id,
      projectName: project.name,
      purgedFiles,
      purgedPath,
      remainingProjects: remaining.length,
    };
  }

  public mergeProjects(
    sourceProjectId: string,
    targetProjectId: string,
    opts?: { deleteSource?: boolean; purgeSourceFiles?: boolean }
  ): MergeProjectsResult {
    const source = this.getProject(sourceProjectId);
    if (!source) throw new Error(`源项目不存在: ${sourceProjectId}`);
    const target = this.getProject(targetProjectId);
    if (!target) throw new Error(`目标项目不存在: ${targetProjectId}`);
    if (source.id === target.id) throw new Error("源项目与目标项目不能相同");

    const sourceDir = path.resolve(this.teamDir(source));
    const targetDir = path.resolve(this.teamDir(target));
    if (sourceDir === targetDir) {
      throw new Error("源项目与目标项目指向同一存储目录，无法合并");
    }

    const sourceDb = this.getProjectDb(source);
    const targetDb = this.getProjectDb(target);

    const srcTasks = sourceDb.prepare("SELECT * FROM tasks ORDER BY created_at ASC").all() as Record<string, unknown>[];
    const srcMessages = sourceDb.prepare("SELECT * FROM messages ORDER BY created_at ASC").all() as Record<string, unknown>[];
    const srcMemory = sourceDb.prepare("SELECT * FROM memory_items ORDER BY created_at ASC").all() as Record<string, unknown>[];
    const srcRuns = sourceDb.prepare("SELECT * FROM runs ORDER BY updated_at ASC").all() as Record<string, unknown>[];
    const srcPinned = sourceDb.prepare("SELECT * FROM pinned_files").all() as Record<string, unknown>[];
    const srcSwarmMembers = sourceDb.prepare("SELECT * FROM swarm_members").all() as Record<string, unknown>[];
    const srcSwarmRelays = sourceDb.prepare("SELECT * FROM swarm_relays ORDER BY created_at ASC").all() as Record<string, unknown>[];
    const srcApproved = sourceDb.prepare("SELECT * FROM approved_verify_commands").all() as Record<string, unknown>[];
    const srcExperiments = sourceDb.prepare("SELECT * FROM experiments ORDER BY created_at ASC").all() as Record<string, unknown>[];

    const remappedTaskIds: Record<string, string> = {};
    let mergedTasks = 0;
    let mergedMessages = 0;
    let mergedMemory = 0;
    let mergedRuns = 0;
    let mergedPinned = 0;
    let mergedExperiments = 0;
    let mergedSwarmMembers = 0;
    let mergedSwarmRelays = 0;
    let mergedApproved = 0;

    withTransaction(targetDb, () => {
      // 1. Tasks (allocate collision-free IDs first so depends_on and downstream refs stay consistent)
      const existingTaskIds = new Set(
        (targetDb.prepare("SELECT id FROM tasks").all() as Array<{ id: string }>).map((r) => String(r.id))
      );
      for (const t of srcTasks) {
        const oldId = String(t.id);
        let newId = oldId;
        if (existingTaskIds.has(newId)) {
          let seq = 2;
          while (existingTaskIds.has(`${oldId}-m${seq}`)) seq += 1;
          newId = `${oldId}-m${seq}`;
          remappedTaskIds[oldId] = newId;
        }
        existingTaskIds.add(newId);
      }

      const insertTaskStmt = targetDb.prepare(
        `INSERT INTO tasks
         (id, title, description, owner, reviewer, depends_on, status, acceptance_criteria, verify_command, rework_count, max_reworks, codex_thread_id, worktree_path, artifacts, last_verify_json, claim_token, claimed_by, lease_expires_at, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const t of srcTasks) {
        const oldId = String(t.id);
        const newId = remappedTaskIds[oldId] ?? oldId;
        const deps = safeJsonParse<string[]>(t.depends_on, []).map((d) => remappedTaskIds[d] ?? d);
        const status = String(t.status ?? "todo");
        insertTaskStmt.run(
          newId,
          String(t.title ?? ""),
          String(t.description ?? ""),
          String(t.owner ?? "codex"),
          String(t.reviewer ?? "gemini"),
          JSON.stringify(deps),
          status,
          String(t.acceptance_criteria ?? ""),
          t.verify_command != null ? String(t.verify_command) : null,
          Number(t.rework_count ?? 0),
          Number(t.max_reworks ?? 3),
          t.codex_thread_id != null ? String(t.codex_thread_id) : null,
          t.worktree_path != null ? String(t.worktree_path) : null,
          typeof t.artifacts === "string" ? t.artifacts : "[]",
          t.last_verify_json != null ? String(t.last_verify_json) : null,
          status === "running" && t.claim_token != null ? String(t.claim_token) : null,
          status === "running" && t.claimed_by != null ? String(t.claimed_by) : null,
          status === "running" && t.lease_expires_at != null ? String(t.lease_expires_at) : null,
          Number(t.version ?? 1),
          String(t.created_at ?? nowIso()),
          String(t.updated_at ?? nowIso())
        );
        mergedTasks += 1;
      }

      // 2. Messages (preserve chronological order, remap task_id, avoid ID collisions)
      const existingMsgIds = new Set(
        (targetDb.prepare("SELECT id FROM messages").all() as Array<{ id: string }>).map((r) => String(r.id))
      );
      const insertMsgStmt = targetDb.prepare(
        `INSERT INTO messages (id, task_id, from_agent, to_agent, kind, round, side, content, refs, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const m of srcMessages) {
        let msgId = String(m.id);
        if (existingMsgIds.has(msgId)) {
          msgId = `M-${randomUUID().slice(0, 8)}`;
        }
        existingMsgIds.add(msgId);
        const rawTaskId = m.task_id != null ? String(m.task_id) : null;
        const mappedTaskId = rawTaskId ? (remappedTaskIds[rawTaskId] ?? rawTaskId) : null;
        insertMsgStmt.run(
          msgId,
          mappedTaskId,
          String(m.from_agent ?? "Team"),
          String(m.to_agent ?? "All"),
          String(m.kind ?? "system"),
          Number(m.round ?? 1),
          m.side != null ? String(m.side) : null,
          String(m.content ?? ""),
          typeof m.refs === "string" ? m.refs : "[]",
          String(m.created_at ?? nowIso())
        );
        mergedMessages += 1;
      }

      // 3. Memory items (dedupe by category + normalized title + content, sync FTS5)
      const existingMemRows = targetDb
        .prepare("SELECT id, category, title, content FROM memory_items")
        .all() as Array<{ id: string; category: string; title: string; content: string }>;
      const existingMemIds = new Set(existingMemRows.map((r) => String(r.id)));
      const existingMemSig = new Set(
        existingMemRows.map(
          (r) => `${String(r.category)}::${String(r.title).trim().toLowerCase()}::${String(r.content).trim().toLowerCase()}`
        )
      );
      const insertMemStmt = targetDb.prepare(
        `INSERT INTO memory_items (id, category, title, content, tags, pinned, source_agent, refs, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of srcMemory) {
        const sig = `${String(item.category)}::${String(item.title).trim().toLowerCase()}::${String(item.content).trim().toLowerCase()}`;
        if (existingMemSig.has(sig)) continue;
        let memId = String(item.id);
        if (existingMemIds.has(memId)) {
          memId = `MEM-${randomUUID().slice(0, 6).toUpperCase()}`;
        }
        existingMemIds.add(memId);
        existingMemSig.add(sig);
        const tags = safeJsonParse<string[]>(item.tags, []);
        insertMemStmt.run(
          memId,
          String(item.category ?? "decision"),
          String(item.title ?? ""),
          String(item.content ?? ""),
          typeof item.tags === "string" ? item.tags : "[]",
          Number(item.pinned ?? 0),
          String(item.source_agent ?? "Team"),
          typeof item.refs === "string" ? item.refs : "[]",
          String(item.created_at ?? nowIso()),
          String(item.updated_at ?? nowIso())
        );
        try {
          targetDb.prepare("INSERT INTO memory_fts (id, title, content, tags) VALUES (?, ?, ?, ?)").run(
            memId,
            String(item.title ?? ""),
            String(item.content ?? ""),
            tags.join(" ")
          );
        } catch {
          // ignore if FTS unavailable
        }
        mergedMemory += 1;
      }

      // 4. Runs (dedupe by thread_id, remap task_id)
      const insertRunStmt = targetDb.prepare(
        `INSERT INTO runs (thread_id, task_id, role, model, effort, cwd, status, last_summary, final_output, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET
           task_id = COALESCE(excluded.task_id, runs.task_id),
           status = CASE WHEN excluded.updated_at > runs.updated_at THEN excluded.status ELSE runs.status END,
           last_summary = CASE WHEN excluded.updated_at > runs.updated_at THEN excluded.last_summary ELSE runs.last_summary END,
           final_output = CASE WHEN excluded.updated_at > runs.updated_at THEN excluded.final_output ELSE runs.final_output END,
           updated_at = CASE WHEN excluded.updated_at > runs.updated_at THEN excluded.updated_at ELSE runs.updated_at END`
      );
      for (const r of srcRuns) {
        const rawTid = r.task_id != null ? String(r.task_id) : null;
        const mappedTid = rawTid ? (remappedTaskIds[rawTid] ?? rawTid) : null;
        insertRunStmt.run(
          String(r.thread_id),
          mappedTid,
          String(r.role ?? "Agent"),
          r.model != null ? String(r.model) : null,
          r.effort != null ? String(r.effort) : null,
          String(r.cwd ?? target.rootPath),
          String(r.status ?? "completed"),
          String(r.last_summary ?? ""),
          String(r.final_output ?? ""),
          String(r.updated_at ?? nowIso())
        );
        mergedRuns += 1;
      }

      // 5. Pinned files
      const insertPinStmt = targetDb.prepare(
        "INSERT OR IGNORE INTO pinned_files (rel_path, note, pinned_at) VALUES (?, ?, ?)"
      );
      for (const f of srcPinned) {
        const res = insertPinStmt.run(String(f.rel_path), String(f.note ?? ""), String(f.pinned_at ?? nowIso()));
        if (Number(res.changes ?? 0) > 0) mergedPinned += 1;
      }

      // 6. Approved verify commands
      const insertApproveStmt = targetDb.prepare(
        "INSERT OR IGNORE INTO approved_verify_commands (command, approved_at) VALUES (?, ?)"
      );
      for (const cmd of srcApproved) {
        const res = insertApproveStmt.run(String(cmd.command), String(cmd.approved_at ?? nowIso()));
        if (Number(res.changes ?? 0) > 0) mergedApproved += 1;
      }

      // 7. Experiments
      const existingExpIds = new Set(
        (targetDb.prepare("SELECT id FROM experiments").all() as Array<{ id: string }>).map((r) => String(r.id))
      );
      const insertExpStmt = targetDb.prepare(
        `INSERT INTO experiments (id, title, hypothesis, method, dataset, sample_size, script_path, command, metrics_json, verdict, citations_json, artifacts_json, notes, recorded_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const e of srcExperiments) {
        let expId = String(e.id);
        if (existingExpIds.has(expId)) {
          expId = `EXP-${randomUUID().slice(0, 6).toUpperCase()}`;
        }
        existingExpIds.add(expId);
        insertExpStmt.run(
          expId,
          String(e.title ?? ""),
          String(e.hypothesis ?? ""),
          String(e.method ?? ""),
          String(e.dataset ?? ""),
          String(e.sample_size ?? ""),
          String(e.script_path ?? ""),
          String(e.command ?? ""),
          typeof e.metrics_json === "string" ? e.metrics_json : "{}",
          String(e.verdict ?? "inconclusive"),
          typeof e.citations_json === "string" ? e.citations_json : "[]",
          typeof e.artifacts_json === "string" ? e.artifacts_json : "[]",
          String(e.notes ?? ""),
          String(e.recorded_by ?? "Team"),
          String(e.created_at ?? nowIso()),
          String(e.updated_at ?? nowIso())
        );
        mergedExperiments += 1;
      }

      // 8. Swarm members & relays
      const insertMemberStmt = targetDb.prepare(
        `INSERT OR IGNORE INTO swarm_members (name, engine, role, model, workspace_mode, status, focus, owned_paths, thread_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const m of srcSwarmMembers) {
        const res = insertMemberStmt.run(
          String(m.name),
          String(m.engine ?? "gemini"),
          String(m.role ?? ""),
          String(m.model ?? ""),
          String(m.workspace_mode ?? "inherit"),
          String(m.status ?? "waiting"),
          String(m.focus ?? ""),
          typeof m.owned_paths === "string" ? m.owned_paths : "[]",
          m.thread_id != null ? String(m.thread_id) : null,
          String(m.updated_at ?? nowIso())
        );
        if (Number(res.changes ?? 0) > 0) mergedSwarmMembers += 1;
      }

      const insertRelayStmt = targetDb.prepare(
        `INSERT OR IGNORE INTO swarm_relays (id, direction, from_member, to_target, summary, artifacts, thread_id, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const rel of srcSwarmRelays) {
        const res = insertRelayStmt.run(
          String(rel.id),
          String(rel.direction),
          String(rel.from_member),
          String(rel.to_target),
          String(rel.summary),
          typeof rel.artifacts === "string" ? rel.artifacts : "[]",
          rel.thread_id != null ? String(rel.thread_id) : null,
          rel.read_at != null ? String(rel.read_at) : null,
          String(rel.created_at ?? nowIso())
        );
        if (Number(res.changes ?? 0) > 0) mergedSwarmRelays += 1;
      }
    });

    // 9. Copy custom workflow presets that do not exist yet in target
    let mergedWorkflows = 0;
    const srcWfDir = path.join(sourceDir, "workflows");
    const tgtWfDir = path.join(targetDir, "workflows");
    if (fs.existsSync(srcWfDir)) {
      fs.mkdirSync(tgtWfDir, { recursive: true });
      for (const file of fs.readdirSync(srcWfDir)) {
        if (!file.endsWith(".json")) continue;
        const dstFile = path.join(tgtWfDir, file);
        if (!fs.existsSync(dstFile)) {
          fs.copyFileSync(path.join(srcWfDir, file), dstFile);
          mergedWorkflows += 1;
        }
      }
    }

    // 10. Preserve custom freeform notes from source memory.md if edited beyond template
    let memoryDocAppended = false;
    const srcMemPath = path.join(sourceDir, "memory.md");
    const tgtMemPath = path.join(targetDir, "memory.md");
    const marker = "<!-- DUO-TEAM-STRUCTURED-MEMORY -->";
    if (fs.existsSync(srcMemPath)) {
      const srcRaw = fs.readFileSync(srcMemPath, "utf8");
      const srcBase = (srcRaw.includes(marker) ? srcRaw.slice(0, srcRaw.indexOf(marker)) : srcRaw).trim();
      const defaultTpl = DEFAULT_MEMORY_TEMPLATE(source.name, source.rootPath).trim();
      if (srcBase && srcBase !== defaultTpl) {
        const tgtRaw = fs.existsSync(tgtMemPath)
          ? fs.readFileSync(tgtMemPath, "utf8")
          : DEFAULT_MEMORY_TEMPLATE(target.name, target.rootPath);
        const tgtBase = (tgtRaw.includes(marker) ? tgtRaw.slice(0, tgtRaw.indexOf(marker)) : tgtRaw).trimEnd();
        const mergedFreeform = `${tgtBase}\n\n---\n\n## 合并自项目：${source.name}（${source.id}）\n\n${srcBase}\n`;
        writeFileAtomic(tgtMemPath, mergedFreeform);
        memoryDocAppended = true;
      }
    }
    this.syncMemoryMarkdown(target.id);

    // 11. Audit message inside target project
    const remapNote =
      Object.keys(remappedTaskIds).length > 0
        ? `；冲突任务 ID 自动重映射：${Object.entries(remappedTaskIds)
            .map(([a, b]) => `${a}→${b}`)
            .join("、")}`
        : "";
    this.postMessage(target.id, {
      fromAgent: "System",
      toAgent: "All",
      kind: "system",
      content: `已无损合并项目「${source.name}」(${source.id}) 至本项目：任务 +${mergedTasks}、协作消息 +${mergedMessages}、共享记忆 +${mergedMemory}、运行记录 +${mergedRuns}、科研实验 +${mergedExperiments}、Swarm 接力 +${mergedSwarmRelays}${remapNote}。`,
    });
    this.touchProject(target.id);

    let sourceDeleted = false;
    let sourcePurgedPath: string | null = null;
    if (opts?.deleteSource !== false) {
      const del = this.deleteProject(source.id, { purgeFiles: opts?.purgeSourceFiles ?? true });
      sourceDeleted = del.deleted;
      sourcePurgedPath = del.purgedPath;
    }

    return {
      sourceProjectId: source.id,
      sourceProjectName: source.name,
      targetProjectId: target.id,
      targetProjectName: target.name,
      merged: {
        tasks: mergedTasks,
        remappedTaskIds,
        messages: mergedMessages,
        memoryItems: mergedMemory,
        runs: mergedRuns,
        pinnedFiles: mergedPinned,
        experiments: mergedExperiments,
        swarmMembers: mergedSwarmMembers,
        swarmRelays: mergedSwarmRelays,
        approvedCommands: mergedApproved,
        workflows: mergedWorkflows,
        memoryDocAppended,
      },
      sourceDeleted,
      sourcePurgedPath,
    };
  }

  private teamDir(project: ProjectRecord): string {
    return project.storageDir ? project.storageDir : path.join(project.rootPath, ".duo-team");
  }

  private getProjectDb(project: ProjectRecord): DatabaseSync {
    const cached = this.projectDbs.get(project.id);
    if (cached) return cached;

    const dir = this.teamDir(project);
    fs.mkdirSync(path.join(dir, "artifacts"), { recursive: true });
    fs.mkdirSync(path.join(dir, "workflows"), { recursive: true });
    const memPath = path.join(dir, "memory.md");
    if (!fs.existsSync(memPath)) {
      fs.writeFileSync(memPath, DEFAULT_MEMORY_TEMPLATE(project.name, project.rootPath), "utf8");
    }

    const db = new DatabaseSync(path.join(dir, "ledger.sqlite"));
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        owner TEXT NOT NULL DEFAULT 'codex',
        reviewer TEXT NOT NULL DEFAULT 'gemini',
        depends_on TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'todo',
        acceptance_criteria TEXT NOT NULL DEFAULT '',
        verify_command TEXT,
        rework_count INTEGER NOT NULL DEFAULT 0,
        max_reworks INTEGER NOT NULL DEFAULT 3,
        codex_thread_id TEXT,
        worktree_path TEXT,
        artifacts TEXT NOT NULL DEFAULT '[]',
        last_verify_json TEXT,
        claim_token TEXT,
        claimed_by TEXT,
        lease_expires_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        from_agent TEXT NOT NULL,
        to_agent TEXT NOT NULL,
        kind TEXT NOT NULL,
        round INTEGER NOT NULL DEFAULT 1,
        side TEXT,
        content TEXT NOT NULL,
        refs TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runs (
        thread_id TEXT PRIMARY KEY,
        task_id TEXT,
        role TEXT NOT NULL,
        model TEXT,
        effort TEXT,
        cwd TEXT NOT NULL,
        status TEXT NOT NULL,
        last_summary TEXT NOT NULL DEFAULT '',
        final_output TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS memory_items (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL DEFAULT 'decision',
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags TEXT NOT NULL DEFAULT '[]',
        pinned INTEGER NOT NULL DEFAULT 0,
        source_agent TEXT NOT NULL DEFAULT 'Human',
        refs TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pinned_files (
        rel_path TEXT PRIMARY KEY,
        note TEXT NOT NULL DEFAULT '',
        pinned_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS swarm_session (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        session_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        goal TEXT NOT NULL DEFAULT '',
        coordinator_name TEXT NOT NULL DEFAULT 'coordinator',
        plan_path TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS swarm_members (
        name TEXT PRIMARY KEY,
        engine TEXT NOT NULL DEFAULT 'gemini',
        role TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        workspace_mode TEXT NOT NULL DEFAULT 'inherit',
        status TEXT NOT NULL DEFAULT 'waiting',
        focus TEXT NOT NULL DEFAULT '',
        owned_paths TEXT NOT NULL DEFAULT '[]',
        thread_id TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS file_locks (
        rel_path TEXT PRIMARY KEY,
        owner_name TEXT NOT NULL,
        engine TEXT NOT NULL DEFAULT 'gemini',
        note TEXT NOT NULL DEFAULT '',
        claimed_at TEXT NOT NULL,
        expires_at TEXT
      );
      CREATE TABLE IF NOT EXISTS swarm_relays (
        id TEXT PRIMARY KEY,
        direction TEXT NOT NULL,
        from_member TEXT NOT NULL,
        to_target TEXT NOT NULL,
        summary TEXT NOT NULL,
        artifacts TEXT NOT NULL DEFAULT '[]',
        thread_id TEXT,
        read_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS approved_verify_commands (
        command TEXT PRIMARY KEY,
        approved_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS experiments (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        hypothesis TEXT NOT NULL DEFAULT '',
        method TEXT NOT NULL DEFAULT '',
        dataset TEXT NOT NULL DEFAULT '',
        sample_size TEXT NOT NULL DEFAULT '',
        script_path TEXT NOT NULL DEFAULT '',
        command TEXT NOT NULL DEFAULT '',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        verdict TEXT NOT NULL DEFAULT 'inconclusive',
        citations_json TEXT NOT NULL DEFAULT '[]',
        artifacts_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        recorded_by TEXT NOT NULL DEFAULT 'Team',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_task_created ON messages(task_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_runs_updated ON runs(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memory_pin_updated ON memory_items(pinned DESC, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_swarm_relays_created ON swarm_relays(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_experiments_updated ON experiments(updated_at DESC);
    `);

    // Safe v0.6.0 schema migrations for existing project databases
    const ensureCol = (table: string, col: string, ddl: string) => {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === col)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
      }
    };
    ensureCol("tasks", "claim_token", "claim_token TEXT");
    ensureCol("tasks", "claimed_by", "claimed_by TEXT");
    ensureCol("tasks", "lease_expires_at", "lease_expires_at TEXT");
    ensureCol("tasks", "version", "version INTEGER NOT NULL DEFAULT 1");
    ensureCol("file_locks", "expires_at", "expires_at TEXT");
    ensureCol("swarm_relays", "read_at", "read_at TEXT");
    try {
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
          id UNINDEXED,
          title,
          content,
          tags,
          tokenize = 'unicode61'
        );
      `);
    } catch {
      // Fallback gracefully if FTS5 extension is unavailable
    }
    this.projectDbs.set(project.id, db);
    return db;
  }

  private mapMemoryItem(row: Record<string, unknown>): MemoryItemRecord {
    return {
      id: String(row.id),
      category: String(row.category) as MemoryCategory,
      title: String(row.title),
      content: String(row.content),
      tags: safeJsonParse<string[]>(row.tags, []),
      pinned: Boolean(row.pinned),
      sourceAgent: String(row.source_agent ?? "Human"),
      refs: safeJsonParse<string[]>(row.refs, []),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public addMemoryItem(
    projectId: string,
    input: {
      category: MemoryCategory;
      title: string;
      content: string;
      tags?: string[];
      pinned?: boolean;
      sourceAgent?: string;
      refs?: string[];
    }
  ): MemoryItemRecord {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const id = `MEM-${randomUUID().slice(0, 6).toUpperCase()}`;
    const ts = nowIso();
    const tags = (input.tags ?? []).map((t) => t.trim()).filter(Boolean);
    const refs = (input.refs ?? []).map((r) => r.trim()).filter(Boolean);

    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO memory_items (id, category, title, content, tags, pinned, source_agent, refs, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        input.category,
        input.title.trim(),
        input.content.trim(),
        JSON.stringify(tags),
        input.pinned ? 1 : 0,
        input.sourceAgent ?? "Team",
        JSON.stringify(refs),
        ts,
        ts
      );
      try {
        db.prepare("INSERT INTO memory_fts (id, title, content, tags) VALUES (?, ?, ?, ?)").run(
          id,
          input.title.trim(),
          input.content.trim(),
          tags.join(" ")
        );
      } catch {
        // ignore if FTS unavailable
      }
    });
    this.syncMemoryMarkdown(project.id);
    this.touchProject(project.id);
    const inserted = db.prepare("SELECT * FROM memory_items WHERE id = ?").get(id) as Record<string, unknown>;
    return this.mapMemoryItem(inserted);
  }

  public toggleMemoryPin(projectId: string, memoryId: string, pinned?: boolean): MemoryItemRecord {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const row = db.prepare("SELECT * FROM memory_items WHERE id = ?").get(memoryId) as Record<string, unknown> | undefined;
    if (!row) throw new Error(`记忆条目不存在: ${memoryId}`);
    const nextPinned = pinned !== undefined ? (pinned ? 1 : 0) : row.pinned ? 0 : 1;
    db.prepare("UPDATE memory_items SET pinned = ?, updated_at = ? WHERE id = ?").run(nextPinned, nowIso(), memoryId);
    this.syncMemoryMarkdown(project.id);
    this.touchProject(project.id);
    return this.mapMemoryItem(db.prepare("SELECT * FROM memory_items WHERE id = ?").get(memoryId) as Record<string, unknown>);
  }

  public deleteMemoryItem(projectId: string, memoryId: string): boolean {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const deleted = withTransaction(db, () => {
      const info = db.prepare("DELETE FROM memory_items WHERE id = ?").run(memoryId);
      try {
        db.prepare("DELETE FROM memory_fts WHERE id = ?").run(memoryId);
      } catch {
        // ignore
      }
      return Number(info.changes ?? 0) > 0;
    });
    this.syncMemoryMarkdown(project.id);
    this.touchProject(project.id);
    return deleted;
  }

  public searchMemoryItems(
    projectId: string,
    opts?: { query?: string; category?: MemoryCategory | "all"; pinnedOnly?: boolean; limit?: number }
  ): MemoryItemRecord[] {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const limit = opts?.limit ?? 80;
    const query = opts?.query?.trim() ?? "";

    let rows: Record<string, unknown>[] = [];
    if (query) {
      const ftsIds = new Set<string>();
      try {
        // Safe FTS5 phrase/prefix matching for alphanumeric tokens
        const safeTerms = query
          .split(/\s+/)
          .map((t) => t.replace(/["'()*^:]/g, ""))
          .filter((t) => t.length >= 2);
        if (safeTerms.length > 0) {
          const matchExpr = safeTerms.map((t) => `"${t}"*`).join(" OR ");
          const ftsRows = db.prepare("SELECT id FROM memory_fts WHERE memory_fts MATCH ? LIMIT ?").all(matchExpr, limit) as Array<{ id: string }>;
          for (const r of ftsRows) ftsIds.add(String(r.id));
        }
      } catch {
        // ignore FTS syntax edge cases
      }

      const likePat = `%${query}%`;
      const likeRows = db
        .prepare(
          `SELECT * FROM memory_items
           WHERE title LIKE ? OR content LIKE ? OR tags LIKE ?
           ORDER BY pinned DESC, updated_at DESC LIMIT ?`
        )
        .all(likePat, likePat, likePat, limit) as Record<string, unknown>[];

      const seen = new Set(likeRows.map((r) => String(r.id)));
      rows = [...likeRows];
      for (const id of ftsIds) {
        if (!seen.has(id)) {
          const extra = db.prepare("SELECT * FROM memory_items WHERE id = ?").get(id) as Record<string, unknown> | undefined;
          if (extra) rows.push(extra);
        }
      }
    } else {
      rows = db
        .prepare("SELECT * FROM memory_items ORDER BY pinned DESC, updated_at DESC LIMIT ?")
        .all(limit) as Record<string, unknown>[];
    }

    let items = rows.map((r) => this.mapMemoryItem(r));
    if (opts?.category && opts.category !== "all") {
      items = items.filter((m) => m.category === opts.category);
    }
    if (opts?.pinnedOnly) {
      items = items.filter((m) => m.pinned);
    }
    return items.slice(0, limit);
  }

  public syncMemoryMarkdown(projectId: string): void {
    const project = this.getProject(projectId);
    if (!project) return;
    const items = this.searchMemoryItems(project.id, { limit: 100 });
    const pinnedFiles = this.listPinnedFiles(project.id);

    const memPath = path.join(this.teamDir(project), "memory.md");
    const existing = fs.existsSync(memPath) ? fs.readFileSync(memPath, "utf8") : DEFAULT_MEMORY_TEMPLATE(project.name, project.rootPath);
    const marker = "<!-- DUO-TEAM-STRUCTURED-MEMORY -->";
    const basePart = existing.includes(marker) ? existing.slice(0, existing.indexOf(marker)).trimEnd() : existing.trimEnd();

    // Clean stale auto-synced section when all structured items & pinned files are cleared
    if (items.length === 0 && pinnedFiles.length === 0) {
      if (existing.includes(marker)) {
        writeFileAtomic(memPath, `${basePart}\n`);
      }
      return;
    }

    const catLabel: Record<MemoryCategory, string> = {
      decision: "已确认决策",
      pitfall: "避坑防循环",
      fact: "关键事实与口径",
      convention: "项目规范",
    };

    const lines: string[] = [basePart, "", marker, "## 结构化共享记忆快照（自动同步）"];
    if (pinnedFiles.length > 0) {
      lines.push("", "### 焦点上下文文件（Pinned Files）");
      for (const f of pinnedFiles) {
        lines.push(`- \`${f.relPath}\`${f.note ? ` — ${f.note}` : ""}`);
      }
    }
    for (const cat of ["decision", "pitfall", "fact", "convention"] as MemoryCategory[]) {
      const group = items.filter((i) => i.category === cat);
      if (group.length === 0) continue;
      lines.push("", `### ${catLabel[cat]}`);
      for (const m of group) {
        const pinMark = m.pinned ? "[置顶] " : "";
        lines.push(`- **${pinMark}${m.title}**（${m.sourceAgent}）：${m.content}`);
      }
    }
    writeFileAtomic(memPath, `${lines.join("\n")}\n`);
  }

  public listPinnedFiles(projectId: string): PinnedFileRecord[] {
    const project = this.getProject(projectId);
    if (!project) return [];
    const db = this.getProjectDb(project);
    const rows = db.prepare("SELECT * FROM pinned_files ORDER BY pinned_at DESC").all() as Record<string, unknown>[];
    return rows.map((r) => ({
      relPath: String(r.rel_path),
      note: String(r.note ?? ""),
      pinnedAt: String(r.pinned_at),
    }));
  }

  public setPinnedFile(projectId: string, relPath: string, pinned: boolean, note = ""): PinnedFileRecord[] {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const normalized = relPath.replace(/^\/+/, "").trim();
    if (!normalized) throw new Error("文件路径不能为空");
    if (pinned) {
      db.prepare(
        `INSERT INTO pinned_files (rel_path, note, pinned_at) VALUES (?, ?, ?)
         ON CONFLICT(rel_path) DO UPDATE SET note = excluded.note, pinned_at = excluded.pinned_at`
      ).run(normalized, note.trim(), nowIso());
    } else {
      db.prepare("DELETE FROM pinned_files WHERE rel_path = ?").run(normalized);
    }
    this.syncMemoryMarkdown(project.id);
    this.touchProject(project.id);
    return this.listPinnedFiles(project.id);
  }

  public listWorkflowPresets(projectId: string): CustomWorkflowPreset[] {
    const project = this.getProject(projectId);
    if (!project) return [];
    this.getProjectDb(project);
    const dir = path.join(this.teamDir(project), "workflows");
    if (!fs.existsSync(dir)) return [];
    const presets: CustomWorkflowPreset[] = [];
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as CustomWorkflowPreset;
        if (raw && typeof raw.id === "string" && typeof raw.name === "string" && Array.isArray(raw.stages)) {
          presets.push(raw);
        }
      } catch {
        // skip malformed json
      }
    }
    return presets;
  }

  public saveWorkflowPreset(
    projectId: string,
    input: {
      id: string;
      name: string;
      description?: string;
      roleModels?: RoleModelMap;
      maxReworks?: number;
      stages: CustomWorkflowStage[];
    }
  ): CustomWorkflowPreset {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    this.getProjectDb(project);
    const safeId = input.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/^-+|-+$/g, "");
    if (!safeId) throw new Error("工作流预设 id 仅支持字母、数字、连字符和下划线");
    if (!input.stages.length) throw new Error("自定义工作流至少需要 1 个阶段（stage）");

    const preset: CustomWorkflowPreset = {
      id: safeId,
      name: input.name.trim() || safeId,
      description: input.description?.trim() ?? "",
      roleModels: input.roleModels,
      maxReworks: input.maxReworks,
      stages: input.stages,
      updatedAt: nowIso(),
    };
    const filePath = path.join(this.teamDir(project), "workflows", `${safeId}.json`);
    fs.writeFileSync(filePath, `${JSON.stringify(preset, null, 2)}\n`, "utf8");
    this.touchProject(project.id);
    return preset;
  }

  public applyWorkflowPreset(
    projectId: string,
    presetId: string
  ): { preset: CustomWorkflowPreset; createdTasks: TaskRecord[] } {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const preset = this.listWorkflowPresets(project.id).find((p) => p.id === presetId);
    if (!preset) throw new Error(`找不到自定义工作流预设: ${presetId}`);

    this.updateProject(project.id, {
      mode: "custom",
      roleModels: preset.roleModels ?? project.roleModels,
      maxReworks: preset.maxReworks ?? project.maxReworks,
    });

    const existingIds = new Set(this.listTasks(project.id).map((t) => t.id));
    const prefix = existingIds.size > 0 ? `${preset.id.slice(0, 4).toUpperCase()}-` : "";
    const idMap = new Map<string, string>();
    for (const s of preset.stages) {
      const candidate = `${prefix}${s.id}`;
      idMap.set(s.id, existingIds.has(candidate) ? `${candidate}-${randomUUID().slice(0, 3).toUpperCase()}` : candidate);
    }

    const createdTasks: TaskRecord[] = [];
    for (const s of preset.stages) {
      const mappedId = idMap.get(s.id)!;
      const mappedDeps = (s.dependsOn ?? []).map((d) => idMap.get(d) ?? d);
      const task = this.createTask(project.id, {
        id: mappedId,
        title: s.title,
        description: s.description ?? "",
        owner: s.owner,
        reviewer: s.reviewer ?? (s.owner === "codex" ? "gemini" : "codex"),
        dependsOn: mappedDeps,
        acceptanceCriteria: s.acceptanceCriteria ?? "",
        verifyCommand: s.verifyCommand ?? null,
        maxReworks: preset.maxReworks ?? project.maxReworks,
        artifacts: s.artifacts ?? [],
      });
      createdTasks.push(task);
    }

    this.postMessage(project.id, {
      fromAgent: "Scheduler (自定义工作流)",
      toAgent: "Team",
      kind: "plan",
      content: `已套用自定义工作流模板「${preset.name}」（${preset.id}），共生成 ${createdTasks.length} 个 DAG 任务：${createdTasks.map((t) => `${t.id}·${t.title}`).join(" → ")}`,
    });

    return { preset, createdTasks };
  }

  public readMemory(projectId: string): { path: string; content: string } {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    this.getProjectDb(project);
    const memPath = path.join(this.teamDir(project), "memory.md");
    const content = fs.existsSync(memPath) ? fs.readFileSync(memPath, "utf8") : "";
    return { path: memPath, content };
  }

  public writeMemory(projectId: string, content: string, mode: "replace" | "append" = "replace"): { path: string; content: string } {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    this.getProjectDb(project);
    const memPath = path.join(this.teamDir(project), "memory.md");
    let next = content;
    if (mode === "append") {
      const existing = fs.existsSync(memPath) ? fs.readFileSync(memPath, "utf8") : "";
      const marker = "<!-- DUO-TEAM-STRUCTURED-MEMORY -->";
      if (existing.includes(marker)) {
        const idx = existing.indexOf(marker);
        const before = existing.slice(0, idx).trimEnd();
        const after = existing.slice(idx);
        next = `${before}\n\n${content.trim()}\n\n${after}`;
      } else {
        next = `${existing.trimEnd()}\n\n${content.trim()}\n`;
      }
    }
    writeFileAtomic(memPath, next);
    this.touchProject(project.id);
    return { path: memPath, content: next };
  }

  private touchProject(projectId: string): void {
    this.registryDb.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(nowIso(), projectId);
    this.bumpRevision(projectId);
  }

  public createTask(
    projectId: string,
    input: {
      id?: string;
      title: string;
      description?: string;
      owner?: AgentActor;
      reviewer?: AgentActor | "none";
      dependsOn?: string[];
      acceptanceCriteria?: string;
      verifyCommand?: string | null;
      maxReworks?: number;
      artifacts?: string[];
    }
  ): TaskRecord {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const id = input.id?.trim() || `T-${randomUUID().slice(0, 6).toUpperCase()}`;
    const ts = nowIso();
    db.prepare(
      `INSERT INTO tasks (
        id, title, description, owner, reviewer, depends_on, status,
        acceptance_criteria, verify_command, rework_count, max_reworks,
        artifacts, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'todo', ?, ?, 0, ?, ?, ?, ?)`
    ).run(
      id,
      input.title.trim(),
      input.description ?? "",
      input.owner ?? "codex",
      input.reviewer ?? "gemini",
      JSON.stringify(input.dependsOn ?? []),
      input.acceptanceCriteria ?? "",
      input.verifyCommand ?? null,
      input.maxReworks ?? project.maxReworks,
      JSON.stringify(input.artifacts ?? []),
      ts,
      ts
    );
    this.touchProject(project.id);
    return this.getTask(project.id, id)!;
  }

  public updateTask(
    projectId: string,
    taskId: string,
    patch: {
      title?: string;
      description?: string;
      owner?: AgentActor;
      reviewer?: AgentActor | "none";
      dependsOn?: string[];
      status?: TaskStatus;
      acceptanceCriteria?: string;
      verifyCommand?: string | null;
      incrementRework?: boolean;
      codexThreadId?: string | null;
      worktreePath?: string | null;
      artifacts?: string[];
      lastVerify?: VerificationResult | null;
    }
  ): TaskRecord {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const existing = this.getTask(project.id, taskId);
    if (!existing) throw new Error(`任务不存在: ${taskId}`);

    const reworkCount = existing.reworkCount + (patch.incrementRework ? 1 : 0);
    const mergedArtifacts = patch.artifacts
      ? [...new Set(patch.artifacts.map((a) => a.trim()).filter(Boolean))]
      : existing.artifacts;

    const ts = nowIso();
    const nextStatus = patch.status ?? existing.status;
    const clearClaim = patch.status !== undefined && patch.status !== "running";
    db.prepare(
      `UPDATE tasks SET
        title = ?, description = ?, owner = ?, reviewer = ?, depends_on = ?, status = ?,
        acceptance_criteria = ?, verify_command = ?, rework_count = ?, codex_thread_id = ?,
        worktree_path = ?, artifacts = ?, last_verify_json = ?,
        claim_token = ?, claimed_by = ?, lease_expires_at = ?,
        version = version + 1, updated_at = ?
       WHERE id = ?`
    ).run(
      patch.title ?? existing.title,
      patch.description ?? existing.description,
      patch.owner ?? existing.owner,
      patch.reviewer ?? existing.reviewer,
      JSON.stringify(patch.dependsOn ?? existing.dependsOn),
      nextStatus,
      patch.acceptanceCriteria ?? existing.acceptanceCriteria,
      patch.verifyCommand !== undefined ? patch.verifyCommand : existing.verifyCommand,
      reworkCount,
      patch.codexThreadId !== undefined ? patch.codexThreadId : existing.codexThreadId,
      patch.worktreePath !== undefined ? patch.worktreePath : existing.worktreePath,
      JSON.stringify(mergedArtifacts),
      patch.lastVerify !== undefined ? (patch.lastVerify ? JSON.stringify(patch.lastVerify) : null) : (existing.lastVerify ? JSON.stringify(existing.lastVerify) : null),
      clearClaim ? null : (existing.claimToken ?? null),
      clearClaim ? null : (existing.claimedBy ?? null),
      clearClaim ? null : (existing.leaseExpiresAt ?? null),
      ts,
      taskId
    );
    this.touchProject(project.id);
    return this.getTask(project.id, taskId)!;
  }

  public listTasks(projectId: string): TaskRecord[] {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const rows = db.prepare("SELECT * FROM tasks ORDER BY created_at ASC").all() as Record<string, unknown>[];
    const doneIds = new Set(rows.filter((r) => r.status === "done").map((r) => String(r.id)));
    return rows.map((r) => {
      const dependsOn = safeJsonParse<string[]>(r.depends_on, []);
      const ready = dependsOn.every((dep) => doneIds.has(dep));
      return {
        id: String(r.id),
        title: String(r.title),
        description: String(r.description ?? ""),
        owner: String(r.owner) as AgentActor,
        reviewer: String(r.reviewer) as AgentActor | "none",
        dependsOn,
        ready,
        status: String(r.status) as TaskStatus,
        acceptanceCriteria: String(r.acceptance_criteria ?? ""),
        verifyCommand: r.verify_command ? String(r.verify_command) : null,
        reworkCount: Number(r.rework_count ?? 0),
        maxReworks: Number(r.max_reworks ?? 3),
        codexThreadId: r.codex_thread_id ? String(r.codex_thread_id) : null,
        worktreePath: r.worktree_path ? String(r.worktree_path) : null,
        artifacts: safeJsonParse<string[]>(r.artifacts, []),
        lastVerify: safeJsonParse<VerificationResult | null>(r.last_verify_json, null),
        claimToken: r.claim_token ? String(r.claim_token) : null,
        claimedBy: r.claimed_by ? String(r.claimed_by) : null,
        leaseExpiresAt: r.lease_expires_at ? String(r.lease_expires_at) : null,
        version: Number(r.version ?? 1),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    });
  }

  public getTask(projectId: string, taskId: string): TaskRecord | null {
    return this.listTasks(projectId).find((t) => t.id === taskId) ?? null;
  }

  public bindTaskThread(projectId: string, taskId: string, claimToken: string, threadId: string): boolean {
    const project = this.getProject(projectId);
    if (!project) return false;
    const changed = this.getProjectDb(project).prepare(
      `UPDATE tasks SET codex_thread_id = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND status = 'running' AND claim_token = ?`
    ).run(threadId, nowIso(), taskId, claimToken).changes === 1;
    if (changed) this.touchProject(project.id);
    return changed;
  }

  public recoverTaskFromThreadFailure(
    projectId: string,
    taskId: string,
    claimToken: string,
    opts: { reason: string; interruptedByUser?: boolean; rateLimited?: boolean; approvalTimedOut?: boolean; incrementRework?: boolean }
  ): { recovered: boolean; nextStatus?: TaskStatus; reworkCount?: number } {
    const project = this.getProject(projectId);
    if (!project) return { recovered: false };
    const db = this.getProjectDb(project);
    const delta = opts.incrementRework ? 1 : 0;
    const needsHuman = opts.interruptedByUser || opts.rateLimited || opts.approvalTimedOut;
    const row = withTransaction(db, () => db.prepare(
      `UPDATE tasks
       SET status = CASE WHEN ? OR rework_count + ? >= max_reworks THEN 'awaiting_human' ELSE 'rework' END,
           rework_count = rework_count + ?, claim_token = NULL, claimed_by = NULL, lease_expires_at = NULL,
           version = version + 1, updated_at = ?
       WHERE id = ? AND status = 'running' AND claim_token = ?
       RETURNING status, rework_count`
    ).get(needsHuman ? 1 : 0, delta, delta, nowIso(), taskId, claimToken));
    if (!row) return { recovered: false };
    this.touchProject(project.id);
    return { recovered: true, nextStatus: row.status as TaskStatus, reworkCount: Number(row.rework_count) };
  }

  public reconcileOrphanedTasks(
    projectId: string,
    opts: { serverInstanceId: string; liveThreadIds: string[]; inFlightTaskIds?: string[] }
  ): TaskRecord[] {
    const project = this.getProject(projectId);
    if (!project) return [];
    const db = this.getProjectDb(project);
    const liveThreads = new Set(opts.liveThreadIds);
    const inFlight = new Set(opts.inFlightTaskIds);
    const recovered = withTransaction(db, () => {
      const ts = nowIso();
      const rows = db.prepare(
        `SELECT id, codex_thread_id, claim_token, claimed_by, lease_expires_at
         FROM tasks WHERE owner = 'codex' AND status = 'running'`
      ).all();
      const update = db.prepare(
        `UPDATE tasks
         SET status = CASE WHEN rework_count >= max_reworks THEN 'awaiting_human' ELSE 'rework' END,
             claim_token = NULL, claimed_by = NULL, lease_expires_at = NULL, version = version + 1, updated_at = ?
         WHERE id = ? AND owner = 'codex' AND status = 'running' AND claim_token IS ?`
      );
      const ids = new Set<string>();
      for (const row of rows) {
        const id = String(row.id);
        const threadId = row.codex_thread_id;
        const leaseExpiresAt = row.lease_expires_at;
        const expired = typeof leaseExpiresAt === "string" && leaseExpiresAt <= ts;
        if (inFlight.has(id) && typeof leaseExpiresAt === "string" && !expired) continue;
        if (typeof threadId === "string" && liveThreads.has(threadId)) continue;
        if (row.claimed_by === opts.serverInstanceId && threadId === null && !expired) continue;
        if (update.run(ts, id, row.claim_token ?? null).changes === 1) ids.add(id);
      }
      return ids.size ? this.listTasks(project.id).filter((task) => ids.has(task.id)) : [];
    });
    if (recovered.length) this.touchProject(project.id);
    return recovered;
  }

  /**
   * Atomically claim up to `limit` ready tasks inside a SQLite BEGIN IMMEDIATE transaction.
   * Prevents duplicate concurrent dispatch under parallel calls to team_auto_dispatch.
   */
  public claimReadyTasks(
    projectId: string,
    opts: {
      owner: AgentActor;
      limit: number;
      claimedBy: string;
      leaseMs?: number;
      taskIds?: string[];
    }
  ): Array<{ task: TaskRecord; claimToken: string; previousStatus: "todo" | "rework" }> {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const limit = Math.max(0, Math.floor(opts.limit));
    if (limit === 0) return [];

    const leaseMs = Math.max(5_000, Math.min(72 * 60 * 60 * 1000, opts.leaseMs ?? 30 * 60 * 1000));
    const ts = nowIso();
    const expiresAt = new Date(Date.now() + leaseMs).toISOString();
    const filterOrder = opts.taskIds && opts.taskIds.length > 0 ? new Map(opts.taskIds.map((id, idx) => [id, idx])) : null;

    const claimedMeta: Array<{ id: string; claimToken: string; previousStatus: "todo" | "rework" }> = [];

    withTransaction(db, () => {
      // Reclaim orphaned claims whose lease expired BEFORE any Codex thread was attached (crash mid-dispatch)
      db.prepare(
        `UPDATE tasks
         SET status = CASE WHEN rework_count > 0 THEN 'rework' ELSE 'todo' END,
             claim_token = NULL, claimed_by = NULL, lease_expires_at = NULL,
             version = version + 1, updated_at = ?
         WHERE status = 'running' AND codex_thread_id IS NULL AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?`
      ).run(ts, ts);

      const rows = db.prepare("SELECT * FROM tasks ORDER BY created_at ASC").all() as Record<string, unknown>[];
      const doneIds = new Set(rows.filter((r) => r.status === "done").map((r) => String(r.id)));
      const orderedRows = filterOrder
        ? rows
            .filter((r) => filterOrder.has(String(r.id)))
            .sort((a, b) => (filterOrder.get(String(a.id)) ?? 9999) - (filterOrder.get(String(b.id)) ?? 9999))
        : rows;

      const updateStmt = db.prepare(
        `UPDATE tasks
         SET status = 'running', claim_token = ?, claimed_by = ?, lease_expires_at = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND version = ? AND status IN ('todo', 'rework')
           AND (status = 'todo' OR rework_count < max_reworks)`
      );

      for (const r of orderedRows) {
        if (claimedMeta.length >= limit) break;
        const id = String(r.id);
        const status = String(r.status);
        if (status !== "todo" && status !== "rework") continue;
        if (String(r.owner) !== opts.owner) continue;

        const dependsOn = safeJsonParse<string[]>(r.depends_on, []);
        if (!dependsOn.every((dep) => doneIds.has(dep))) continue;

        const token = randomUUID();
        const ver = Number(r.version ?? 1);
        const info = updateStmt.run(token, opts.claimedBy, expiresAt, ts, id, ver);
        if (Number(info.changes ?? 0) === 1) {
          claimedMeta.push({ id, claimToken: token, previousStatus: status });
        }
      }
    });

    if (claimedMeta.length > 0) this.touchProject(project.id);
    const allTasks = new Map(this.listTasks(project.id).map((t) => [t.id, t]));
    return claimedMeta
      .map((m) => {
        const task = allTasks.get(m.id);
        return task ? { task, claimToken: m.claimToken, previousStatus: m.previousStatus } : null;
      })
      .filter((x): x is { task: TaskRecord; claimToken: string; previousStatus: "todo" | "rework" } => Boolean(x));
  }

  /**
   * Heartbeat-renew an active task claim lease (supports 24h-72h persistent marathon runs without expiry).
   */
  public renewTaskLease(
    projectId: string,
    taskId: string,
    claimToken: string,
    leaseMs = 6 * 60 * 60 * 1000
  ): boolean {
    const project = this.getProject(projectId);
    if (!project) return false;
    const db = this.getProjectDb(project);
    const boundedMs = Math.max(5_000, Math.min(72 * 60 * 60 * 1000, leaseMs));
    const ts = nowIso();
    const nextExpiresAt = new Date(Date.now() + boundedMs).toISOString();
    const changed = withTransaction(db, () => {
      const info = db
        .prepare(
          `UPDATE tasks
           SET lease_expires_at = ?, updated_at = ?
           WHERE id = ? AND status = 'running' AND claim_token = ?`
        )
        .run(nextExpiresAt, ts, taskId, claimToken);
      return Number(info.changes ?? 0) === 1;
    });
    return changed;
  }

  /**
   * Release a previously acquired atomic claim cleanly (e.g. if Codex spawn fails).
   */
  public releaseTaskClaim(
    projectId: string,
    taskId: string,
    claimToken: string,
    fallbackStatus: "todo" | "rework" = "todo"
  ): boolean {
    const project = this.getProject(projectId);
    if (!project) return false;
    const db = this.getProjectDb(project);
    const ts = nowIso();
    const changed = withTransaction(db, () => {
      const info = db
        .prepare(
          `UPDATE tasks
           SET status = ?, claim_token = NULL, claimed_by = NULL, lease_expires_at = NULL, version = version + 1, updated_at = ?
           WHERE id = ? AND status = 'running' AND claim_token = ?`
        )
        .run(fallbackStatus, ts, taskId, claimToken);
      return Number(info.changes ?? 0) === 1;
    });
    if (changed) this.touchProject(project.id);
    return changed;
  }

  public postMessage(
    projectId: string,
    input: {
      taskId?: string | null;
      fromAgent: string;
      toAgent: string;
      kind: MessageKind;
      round?: number;
      side?: MessageRecord["side"];
      content: string;
      refs?: string[];
    }
  ): MessageRecord {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const id = `M-${randomUUID().slice(0, 8)}`;
    const ts = nowIso();
    db.prepare(
      `INSERT INTO messages (id, task_id, from_agent, to_agent, kind, round, side, content, refs, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.taskId ?? null,
      input.fromAgent,
      input.toAgent,
      input.kind,
      input.round ?? 1,
      input.side ?? null,
      input.content,
      JSON.stringify(input.refs ?? []),
      ts
    );
    this.touchProject(project.id);
    return {
      id,
      taskId: input.taskId ?? null,
      fromAgent: input.fromAgent,
      toAgent: input.toAgent,
      kind: input.kind,
      round: input.round ?? 1,
      side: input.side ?? null,
      content: input.content,
      refs: input.refs ?? [],
      createdAt: ts,
    };
  }

  public listMessages(projectId: string, opts?: { taskId?: string; limit?: number }): MessageRecord[] {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const limit = opts?.limit ?? 100;
    // Always fetch the LATEST N messages, then return in ascending chronological order (fixes P0-3 truncation bug)
    const rows = (
      opts?.taskId
        ? db
            .prepare(
              `SELECT * FROM (
                 SELECT *, rowid AS _rid FROM messages WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
               ) ORDER BY created_at ASC, _rid ASC`
            )
            .all(opts.taskId, limit)
        : db
            .prepare(
              `SELECT * FROM (
                 SELECT *, rowid AS _rid FROM messages ORDER BY created_at DESC, rowid DESC LIMIT ?
               ) ORDER BY created_at ASC, _rid ASC`
            )
            .all(limit)
    ) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      taskId: r.task_id ? String(r.task_id) : null,
      fromAgent: String(r.from_agent),
      toAgent: String(r.to_agent),
      kind: String(r.kind) as MessageKind,
      round: Number(r.round ?? 1),
      side: r.side ? (String(r.side) as MessageRecord["side"]) : null,
      content: String(r.content),
      refs: safeJsonParse<string[]>(r.refs, []),
      createdAt: String(r.created_at),
    }));
  }

  public getRevision(projectId?: string | null): number {
    const key = projectId ?? "__global__";
    return this.revisions.get(key) ?? 1;
  }

  public bumpRevision(projectId?: string | null): number {
    const key = projectId ?? "__global__";
    const next = (this.revisions.get(key) ?? 1) + 1;
    this.revisions.set(key, next);
    return next;
  }

  public findProjectByThreadId(threadId: string): ProjectRecord | null {
    for (const p of this.listProjects()) {
      try {
        const db = this.getProjectDb(p);
        const row = db.prepare("SELECT thread_id FROM runs WHERE thread_id = ? LIMIT 1").get(threadId);
        if (row) return p;
      } catch {
        // ignore
      }
    }
    return null;
  }

  public getSwarmState(projectId: string): SwarmSessionState {
    const project = this.getProject(projectId);
    if (!project) return createEmptySwarmState();
    const db = this.getProjectDb(project);
    const ts = nowIso();
    // Auto-purge expired file lock leases
    db.prepare("DELETE FROM file_locks WHERE expires_at IS NOT NULL AND expires_at <= ?").run(ts);

    const sRow = db.prepare("SELECT * FROM swarm_session WHERE id = 1").get() as Record<string, unknown> | undefined;
    const mRows = db.prepare("SELECT * FROM swarm_members ORDER BY updated_at DESC").all() as Record<string, unknown>[];
    const lRows = db.prepare("SELECT * FROM file_locks ORDER BY claimed_at DESC").all() as Record<string, unknown>[];
    const rRows = db.prepare("SELECT * FROM swarm_relays ORDER BY created_at DESC LIMIT 30").all() as Record<string, unknown>[];

    return {
      sessionId: sRow ? String(sRow.session_id ?? "") : "",
      title: sRow ? String(sRow.title ?? "") : "",
      goal: sRow ? String(sRow.goal ?? "") : "",
      coordinatorName: sRow ? String(sRow.coordinator_name ?? "coordinator") : "coordinator",
      planPath: sRow?.plan_path ? String(sRow.plan_path) : null,
      members: mRows.map((r) => ({
        name: String(r.name),
        engine: (String(r.engine) === "codex" ? "codex" : "gemini") as "gemini" | "codex",
        role: String(r.role ?? ""),
        model: String(r.model ?? ""),
        workspaceMode: (String(r.workspace_mode || "inherit") as SwarmMemberRecord["workspaceMode"]),
        status: (String(r.status || "waiting") as SwarmMemberStatus),
        focus: String(r.focus ?? ""),
        ownedPaths: safeJsonParse<string[]>(r.owned_paths, []),
        threadId: r.thread_id ? String(r.thread_id) : null,
        updatedAt: String(r.updated_at),
      })),
      fileLocks: lRows.map((r) => ({
        relPath: String(r.rel_path),
        ownerName: String(r.owner_name),
        engine: (String(r.engine) === "codex" ? "codex" : "gemini") as "gemini" | "codex",
        note: String(r.note ?? ""),
        claimedAt: String(r.claimed_at),
        expiresAt: r.expires_at ? String(r.expires_at) : new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      })),
      recentRelays: rRows.map((r) => ({
        id: String(r.id),
        direction: String(r.direction) as SwarmRelayEvent["direction"],
        fromMember: String(r.from_member),
        toTarget: String(r.to_target),
        summary: String(r.summary),
        artifacts: safeJsonParse<string[]>(r.artifacts, []),
        threadId: r.thread_id ? String(r.thread_id) : null,
        createdAt: String(r.created_at),
        readAt: r.read_at ? String(r.read_at) : null,
      })),
      updatedAt: sRow ? String(sRow.updated_at) : ts,
    };
  }

  public upsertSwarmSession(
    projectId: string,
    input: {
      sessionId?: string;
      title?: string;
      goal?: string;
      coordinatorName?: string;
      planPath?: string | null;
      members?: Array<{
        name: string;
        engine?: "gemini" | "codex";
        role?: string;
        model?: string;
        workspaceMode?: "inherit" | "share" | "branch";
        status?: SwarmMemberStatus;
        focus?: string;
        ownedPaths?: string[];
        threadId?: string | null;
      }>;
    }
  ): SwarmSessionState {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const cur = this.getSwarmState(project.id);
    const ts = nowIso();
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO swarm_session (id, session_id, title, goal, coordinator_name, plan_path, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           session_id = excluded.session_id,
           title = excluded.title,
           goal = excluded.goal,
           coordinator_name = excluded.coordinator_name,
           plan_path = excluded.plan_path,
           updated_at = excluded.updated_at`
      ).run(
        input.sessionId ?? (cur.sessionId || `swarm-${randomUUID().slice(0, 6)}`),
        input.title !== undefined ? input.title : cur.title,
        input.goal !== undefined ? input.goal : cur.goal,
        input.coordinatorName ?? (cur.coordinatorName || "coordinator"),
        input.planPath !== undefined ? input.planPath : cur.planPath,
        ts
      );
      if (input.members?.length) {
        const stmt = db.prepare(
          `INSERT INTO swarm_members (name, engine, role, model, workspace_mode, status, focus, owned_paths, thread_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(name) DO UPDATE SET
             engine = excluded.engine,
             role = excluded.role,
             model = excluded.model,
             workspace_mode = excluded.workspace_mode,
             status = excluded.status,
             focus = excluded.focus,
             owned_paths = excluded.owned_paths,
             thread_id = excluded.thread_id,
             updated_at = excluded.updated_at`
        );
        for (const m of input.members) {
          stmt.run(
            m.name.trim(),
            m.engine ?? "gemini",
            m.role ?? "",
            m.model ?? "",
            m.workspaceMode ?? "inherit",
            m.status ?? "working",
            m.focus ?? "",
            JSON.stringify(m.ownedPaths ?? []),
            m.threadId ?? null,
            ts
          );
        }
      }
    });
    this.touchProject(project.id);
    return this.getSwarmState(project.id);
  }

  public claimFileLocks(
    projectId: string,
    ownerName: string,
    engine: "gemini" | "codex",
    paths: string[],
    note = "",
    leaseMs = 15 * 60 * 1000
  ): { ok: boolean; claimed: FileLockRecord[]; conflicts: FileLockRecord[] } {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const normalized = [...new Set(paths.map((p) => normalizeLockPath(p, project.rootPath)).filter(Boolean))];
    const ts = nowIso();
    const boundedLeaseMs = Math.max(200, Math.min(72 * 60 * 60 * 1000, leaseMs));
    const expiresAt = new Date(Date.now() + boundedLeaseMs).toISOString();
    const conflicts: FileLockRecord[] = [];
    const claimed: FileLockRecord[] = [];

    withTransaction(db, () => {
      // Purge expired lock leases before checking overlaps
      db.prepare("DELETE FROM file_locks WHERE expires_at IS NOT NULL AND expires_at <= ?").run(ts);

      const allExisting = db.prepare("SELECT * FROM file_locks").all() as Record<string, unknown>[];
      const conflictKeys = new Set<string>();
      for (const rel of normalized) {
        for (const existing of allExisting) {
          const existingOwner = String(existing.owner_name);
          if (existingOwner === ownerName) continue;
          const existingRel = String(existing.rel_path);
          if (lockPathsOverlap(rel, existingRel)) {
            const key = `${existingRel}::${existingOwner}`;
            if (!conflictKeys.has(key)) {
              conflictKeys.add(key);
              conflicts.push({
                relPath: existingRel,
                ownerName: existingOwner,
                engine: String(existing.engine) === "codex" ? "codex" : "gemini",
                note: String(existing.note ?? ""),
                claimedAt: String(existing.claimed_at),
                expiresAt: existing.expires_at ? String(existing.expires_at) : expiresAt,
              });
            }
          }
        }
      }

      if (conflicts.length === 0) {
        const upsert = db.prepare(
          `INSERT INTO file_locks (rel_path, owner_name, engine, note, claimed_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(rel_path) DO UPDATE SET note = excluded.note, claimed_at = excluded.claimed_at, expires_at = excluded.expires_at`
        );
        for (const rel of normalized) {
          upsert.run(rel, ownerName, engine, note, ts, expiresAt);
          claimed.push({ relPath: rel, ownerName, engine, note, claimedAt: ts, expiresAt });
        }
      }
    });

    if (conflicts.length === 0) this.touchProject(project.id);
    return { ok: conflicts.length === 0, claimed, conflicts };
  }

  public renewFileLocks(
    projectId: string,
    ownerName: string,
    paths?: string[],
    leaseMs = 15 * 60 * 1000
  ): FileLockRecord[] {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const ts = nowIso();
    const boundedLeaseMs = Math.max(200, Math.min(72 * 60 * 60 * 1000, leaseMs));
    const expiresAt = new Date(Date.now() + boundedLeaseMs).toISOString();

    withTransaction(db, () => {
      db.prepare("DELETE FROM file_locks WHERE expires_at IS NOT NULL AND expires_at <= ?").run(ts);
      if (paths && paths.length > 0) {
        const stmt = db.prepare("UPDATE file_locks SET expires_at = ? WHERE rel_path = ? AND owner_name = ?");
        for (const p of paths) {
          const rel = normalizeLockPath(p, project.rootPath);
          if (rel) stmt.run(expiresAt, rel, ownerName);
        }
      } else {
        db.prepare("UPDATE file_locks SET expires_at = ? WHERE owner_name = ?").run(expiresAt, ownerName);
      }
    });
    this.touchProject(project.id);
    return this.getSwarmState(project.id).fileLocks.filter((l) => l.ownerName === ownerName);
  }

  public releaseFileLocks(projectId: string, ownerName: string, paths?: string[]): number {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    let released = 0;
    withTransaction(db, () => {
      if (paths && paths.length > 0) {
        const stmt = db.prepare("DELETE FROM file_locks WHERE rel_path = ? AND owner_name = ?");
        for (const p of paths) {
          const rel = normalizeLockPath(p, project.rootPath);
          if (!rel) continue;
          released += Number(stmt.run(rel, ownerName).changes ?? 0);
        }
      } else {
        released = Number(db.prepare("DELETE FROM file_locks WHERE owner_name = ?").run(ownerName).changes ?? 0);
      }
    });
    if (released > 0) this.touchProject(project.id);
    return released;
  }

  public recordSwarmRelay(
    projectId: string,
    input: {
      direction: SwarmRelayEvent["direction"];
      fromMember: string;
      toTarget: string;
      summary: string;
      artifacts?: string[];
      threadId?: string | null;
      markRead?: boolean;
    }
  ): SwarmRelayEvent {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const id = `SW-${randomUUID().slice(0, 6).toUpperCase()}`;
    const ts = nowIso();
    const readAt = input.markRead ? ts : null;
    db.prepare(
      `INSERT INTO swarm_relays (id, direction, from_member, to_target, summary, artifacts, thread_id, read_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.direction,
      input.fromMember,
      input.toTarget,
      input.summary,
      JSON.stringify(input.artifacts ?? []),
      input.threadId ?? null,
      readAt,
      ts
    );
    this.touchProject(project.id);
    return {
      id,
      direction: input.direction,
      fromMember: input.fromMember,
      toTarget: input.toTarget,
      summary: input.summary,
      artifacts: input.artifacts ?? [],
      threadId: input.threadId ?? null,
      createdAt: ts,
      readAt,
    };
  }

  public listUnreadSwarmRelays(
    projectId: string,
    direction?: SwarmRelayEvent["direction"]
  ): SwarmRelayEvent[] {
    const project = this.getProject(projectId);
    if (!project) return [];
    const db = this.getProjectDb(project);
    const rows = (
      direction
        ? db
            .prepare("SELECT * FROM swarm_relays WHERE read_at IS NULL AND direction = ? ORDER BY created_at ASC LIMIT 50")
            .all(direction)
        : db
            .prepare("SELECT * FROM swarm_relays WHERE read_at IS NULL ORDER BY created_at ASC LIMIT 50")
            .all()
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      direction: String(r.direction) as SwarmRelayEvent["direction"],
      fromMember: String(r.from_member),
      toTarget: String(r.to_target),
      summary: String(r.summary),
      artifacts: safeJsonParse<string[]>(r.artifacts, []),
      threadId: r.thread_id ? String(r.thread_id) : null,
      createdAt: String(r.created_at),
      readAt: r.read_at ? String(r.read_at) : null,
    }));
  }

  public markSwarmRelaysRead(projectId: string, ids: string[]): number {
    const project = this.getProject(projectId);
    if (!project || ids.length === 0) return 0;
    const db = this.getProjectDb(project);
    const ts = nowIso();
    let updated = 0;
    withTransaction(db, () => {
      const stmt = db.prepare("UPDATE swarm_relays SET read_at = ? WHERE id = ? AND read_at IS NULL");
      for (const id of ids) {
        updated += Number(stmt.run(ts, id).changes ?? 0);
      }
    });
    if (updated > 0) this.touchProject(project.id);
    return updated;
  }

  public saveRun(projectId: string, run: PersistedRunRecord): void {
    const project = this.getProject(projectId);
    if (!project) return;
    const db = this.getProjectDb(project);
    db.prepare(
      `INSERT INTO runs (thread_id, task_id, role, model, effort, cwd, status, last_summary, final_output, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(thread_id) DO UPDATE SET
         task_id = excluded.task_id,
         role = excluded.role,
         model = excluded.model,
         effort = excluded.effort,
         cwd = excluded.cwd,
         status = excluded.status,
         last_summary = excluded.last_summary,
         final_output = excluded.final_output,
         updated_at = excluded.updated_at`
    ).run(
      run.threadId,
      run.taskId,
      run.role,
      run.model,
      run.effort,
      run.cwd,
      run.status,
      run.lastSummary,
      run.finalOutput,
      run.updatedAt
    );
  }

  public listRuns(projectId: string): PersistedRunRecord[] {
    const project = this.getProject(projectId);
    if (!project) return [];
    const db = this.getProjectDb(project);
    const rows = db.prepare("SELECT * FROM runs ORDER BY updated_at DESC LIMIT 50").all() as Record<string, unknown>[];
    return rows.map((r) => ({
      threadId: String(r.thread_id),
      taskId: r.task_id ? String(r.task_id) : null,
      role: String(r.role),
      model: r.model ? String(r.model) : null,
      effort: r.effort ? String(r.effort) : null,
      cwd: String(r.cwd),
      status: String(r.status),
      lastSummary: String(r.last_summary ?? ""),
      finalOutput: String(r.final_output ?? ""),
      updatedAt: String(r.updated_at),
    }));
  }

  public isVerifyCommandApproved(projectId: string, command: string): boolean {
    const project = this.getProject(projectId);
    if (!project) return false;
    const db = this.getProjectDb(project);
    const trimmed = command.trim();
    if (!trimmed) return true;
    const row = db.prepare("SELECT command FROM approved_verify_commands WHERE command = ?").get(trimmed);
    return Boolean(row);
  }

  public approveVerifyCommand(projectId: string, command: string): void {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const trimmed = command.trim();
    if (!trimmed) return;
    db.prepare(
      `INSERT INTO approved_verify_commands (command, approved_at) VALUES (?, ?)
       ON CONFLICT(command) DO UPDATE SET approved_at = excluded.approved_at`
    ).run(trimmed, nowIso());
    this.touchProject(project.id);
  }

  public listApprovedVerifyCommands(projectId: string): Array<{ command: string; approvedAt: string }> {
    const project = this.getProject(projectId);
    if (!project) return [];
    const db = this.getProjectDb(project);
    const rows = db.prepare("SELECT * FROM approved_verify_commands ORDER BY approved_at DESC").all() as Record<string, unknown>[];
    return rows.map((r) => ({ command: String(r.command), approvedAt: String(r.approved_at) }));
  }

  public async runVerification(
    projectId: string,
    taskId: string,
    opts?: string | { overrideCommand?: string; approveOnce?: boolean; approveAlways?: boolean }
  ): Promise<VerificationResult> {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const task = this.getTask(project.id, taskId);
    if (!task) throw new Error(`任务不存在: ${taskId}`);

    const overrideCommand = typeof opts === "string" ? opts : opts?.overrideCommand;
    const approveOnce = typeof opts === "object" && Boolean(opts?.approveOnce);
    const approveAlways = typeof opts === "object" && Boolean(opts?.approveAlways);

    const cwd = task.worktreePath && fs.existsSync(task.worktreePath) ? task.worktreePath : project.rootPath;
    const realCwd = fs.realpathSync(cwd);
    const command = overrideCommand ?? task.verifyCommand;
    const trimmedCmd = command?.trim() ?? "";
    let exitCode: number | null = null;
    let stdout = "";
    let stderr = "";
    let cmdPassed = true;
    let riskLevel: VerifyRiskLevel | undefined;
    let riskReason: string | undefined;
    let sandboxed = false;

    if (trimmedCmd) {
      const assessment = assessVerificationCommand(trimmedCmd);
      riskLevel = assessment.risk;
      riskReason = assessment.reason;

      if (assessment.risk === "blocked") {
        const blockedRes: VerificationResult = {
          passed: false,
          checkedAt: nowIso(),
          command: trimmedCmd,
          exitCode: 126,
          stdout: "",
          stderr: `[安全拦截] ${assessment.reason}。已禁止执行该验收命令。`,
          blocked: true,
          requiresApproval: false,
          riskLevel: "blocked",
          riskReason: assessment.reason,
          sandboxed: false,
          artifacts: [],
        };
        this.updateTask(project.id, taskId, { status: "awaiting_human", lastVerify: blockedRes });
        return blockedRes;
      }

      if (assessment.risk === "requires_approval") {
        if (approveAlways) {
          this.approveVerifyCommand(project.id, trimmedCmd);
        }
        const approved =
          approveOnce ||
          approveAlways ||
          project.defaultApprovalPolicy === "never" ||
          this.isVerifyCommandApproved(project.id, trimmedCmd);
        if (!approved) {
          const pendingRes: VerificationResult = {
            passed: false,
            checkedAt: nowIso(),
            command: trimmedCmd,
            exitCode: null,
            stdout: "",
            stderr: `[等待人工审批] ${assessment.reason}。请在工作台点击「仅本次放行」或「加入项目白名单」后再运行。`,
            requiresApproval: true,
            blocked: false,
            riskLevel: "requires_approval",
            riskReason: assessment.reason,
            sandboxed: false,
            artifacts: [],
          };
          this.updateTask(project.id, taskId, { status: "awaiting_human", lastVerify: pendingRes });
          return pendingRes;
        }
      }

      // Sandboxed, env-sanitized execution (shell=false for safe_direct, macOS Seatbelt when supported)
      const cmdRes = await executeSandboxedVerificationCommand({
        command: trimmedCmd,
        assessment,
        realCwd,
        timeoutMs: 120_000,
      });
      exitCode = cmdRes.exitCode;
      stdout = cmdRes.stdout;
      stderr = cmdRes.stderr;
      sandboxed = cmdRes.sandboxed;
      cmdPassed = exitCode === 0;
    }

    const artifactChecks = await Promise.all(
      task.artifacts.map(async (relPath) => {
        const candidate = path.isAbsolute(relPath) ? relPath : path.resolve(realCwd, relPath);
        if (!fs.existsSync(candidate)) {
          return { path: relPath, exists: false, sizeBytes: 0, sha256: null };
        }
        try {
          const realAbs = fs.realpathSync(candidate);
          const relCheck = path.relative(realCwd, realAbs);
          if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
            return { path: relPath, exists: false, sizeBytes: 0, sha256: "outside-workspace-blocked" };
          }
          const stat = fs.statSync(realAbs);
          if (!stat.isFile()) {
            return { path: relPath, exists: false, sizeBytes: 0, sha256: null };
          }
          const hash = stat.size <= 50 * 1024 * 1024 ? await hashFileStream(realAbs) : "large-file";
          return { path: relPath, exists: true, sizeBytes: stat.size, sha256: hash };
        } catch {
          return { path: relPath, exists: false, sizeBytes: 0, sha256: null };
        }
      })
    );

    const artifactsPassed = artifactChecks.every((a) => a.exists && a.sizeBytes > 0);
    const result: VerificationResult = {
      passed: cmdPassed && artifactsPassed,
      checkedAt: nowIso(),
      command: trimmedCmd || null,
      exitCode,
      stdout,
      stderr,
      requiresApproval: false,
      blocked: false,
      riskLevel,
      riskReason,
      sandboxed,
      artifacts: artifactChecks,
    };

    this.updateTask(project.id, taskId, { lastVerify: result });
    return result;
  }

  private mapExperiment(row: Record<string, unknown>): ExperimentRecord {
    return {
      id: String(row.id),
      title: String(row.title),
      hypothesis: String(row.hypothesis ?? ""),
      method: String(row.method ?? ""),
      dataset: String(row.dataset ?? ""),
      sampleSize: String(row.sample_size ?? ""),
      scriptPath: String(row.script_path ?? ""),
      command: String(row.command ?? ""),
      metrics: safeJsonParse<Record<string, string | number | boolean | null>>(row.metrics_json, {}),
      verdict: String(row.verdict || "inconclusive") as ExperimentVerdict,
      citations: safeJsonParse<CitationRecord[]>(row.citations_json, []),
      artifacts: safeJsonParse<string[]>(row.artifacts_json, []),
      notes: String(row.notes ?? ""),
      recordedBy: String(row.recorded_by ?? "Team"),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public addExperiment(
    projectId: string,
    input: {
      id?: string;
      title: string;
      hypothesis?: string;
      method?: string;
      dataset?: string;
      sampleSize?: string;
      scriptPath?: string;
      command?: string;
      metrics?: Record<string, string | number | boolean | null>;
      verdict?: ExperimentVerdict;
      citations?: Array<{
        key: string;
        citation: string;
        doi?: string;
        url?: string;
        verified?: CitationStatus;
        evidenceNote?: string;
      }>;
      artifacts?: string[];
      notes?: string;
      recordedBy?: string;
    }
  ): ExperimentRecord {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const db = this.getProjectDb(project);
    const id = input.id?.trim() || `EXP-${randomUUID().slice(0, 6).toUpperCase()}`;
    const existing = db.prepare("SELECT * FROM experiments WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    const ts = nowIso();

    const citations: CitationRecord[] = (input.citations ?? []).map((c) => ({
      key: c.key.trim() || `REF-${randomUUID().slice(0, 4).toUpperCase()}`,
      citation: c.citation.trim(),
      doi: c.doi?.trim() || undefined,
      url: c.url?.trim() || undefined,
      verified: c.verified ?? "unverified",
      evidenceNote: c.evidenceNote?.trim() || undefined,
      checkedAt: c.verified && c.verified !== "unverified" ? ts : undefined,
    }));
    const artifacts = [...new Set((input.artifacts ?? []).map((a) => a.trim()).filter(Boolean))];

    if (existing) {
      const prev = this.mapExperiment(existing);
      db.prepare(
        `UPDATE experiments SET
           title = ?, hypothesis = ?, method = ?, dataset = ?, sample_size = ?,
           script_path = ?, command = ?, metrics_json = ?, verdict = ?,
           citations_json = ?, artifacts_json = ?, notes = ?, recorded_by = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        input.title.trim() || prev.title,
        input.hypothesis !== undefined ? input.hypothesis.trim() : prev.hypothesis,
        input.method !== undefined ? input.method.trim() : prev.method,
        input.dataset !== undefined ? input.dataset.trim() : prev.dataset,
        input.sampleSize !== undefined ? input.sampleSize.trim() : prev.sampleSize,
        input.scriptPath !== undefined ? input.scriptPath.trim() : prev.scriptPath,
        input.command !== undefined ? input.command.trim() : prev.command,
        JSON.stringify(input.metrics !== undefined ? input.metrics : prev.metrics),
        input.verdict ?? prev.verdict,
        JSON.stringify(input.citations !== undefined ? citations : prev.citations),
        JSON.stringify(input.artifacts !== undefined ? artifacts : prev.artifacts),
        input.notes !== undefined ? input.notes.trim() : prev.notes,
        input.recordedBy ?? prev.recordedBy,
        ts,
        id
      );
    } else {
      db.prepare(
        `INSERT INTO experiments (
           id, title, hypothesis, method, dataset, sample_size, script_path, command,
           metrics_json, verdict, citations_json, artifacts_json, notes, recorded_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        input.title.trim(),
        (input.hypothesis ?? "").trim(),
        (input.method ?? "").trim(),
        (input.dataset ?? "").trim(),
        (input.sampleSize ?? "").trim(),
        (input.scriptPath ?? "").trim(),
        (input.command ?? "").trim(),
        JSON.stringify(input.metrics ?? {}),
        input.verdict ?? "inconclusive",
        JSON.stringify(citations),
        JSON.stringify(artifacts),
        (input.notes ?? "").trim(),
        input.recordedBy ?? "Team",
        ts,
        ts
      );
    }
    this.touchProject(project.id);
    return this.getExperiment(project.id, id)!;
  }

  public listExperiments(projectId: string, opts?: { verdict?: string; limit?: number }): ExperimentRecord[] {
    const project = this.getProject(projectId);
    if (!project) return [];
    const db = this.getProjectDb(project);
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 200);
    const rows = (
      opts?.verdict && opts.verdict !== "all"
        ? db.prepare("SELECT * FROM experiments WHERE verdict = ? ORDER BY updated_at DESC LIMIT ?").all(opts.verdict, limit)
        : db.prepare("SELECT * FROM experiments ORDER BY updated_at DESC LIMIT ?").all(limit)
    ) as Record<string, unknown>[];
    return rows.map((r) => this.mapExperiment(r));
  }

  public getExperiment(projectId: string, experimentId: string): ExperimentRecord | null {
    const project = this.getProject(projectId);
    if (!project) return null;
    const db = this.getProjectDb(project);
    const row = db.prepare("SELECT * FROM experiments WHERE id = ?").get(experimentId) as Record<string, unknown> | undefined;
    return row ? this.mapExperiment(row) : null;
  }

  public verifyExperimentCitation(
    projectId: string,
    experimentId: string,
    citationKey: string,
    patch: { verified: CitationStatus; doi?: string; url?: string; evidenceNote?: string; citation?: string }
  ): ExperimentRecord {
    const exp = this.getExperiment(projectId, experimentId);
    if (!exp) throw new Error(`实验记录不存在: ${experimentId}`);
    const ts = nowIso();
    let found = false;
    const nextCitations = exp.citations.map((c) => {
      if (c.key.toLowerCase() !== citationKey.trim().toLowerCase()) return c;
      found = true;
      return {
        ...c,
        citation: patch.citation?.trim() || c.citation,
        doi: patch.doi !== undefined ? patch.doi.trim() || undefined : c.doi,
        url: patch.url !== undefined ? patch.url.trim() || undefined : c.url,
        verified: patch.verified,
        evidenceNote: patch.evidenceNote !== undefined ? patch.evidenceNote.trim() : c.evidenceNote,
        checkedAt: ts,
      };
    });
    if (!found) {
      nextCitations.push({
        key: citationKey.trim(),
        citation: patch.citation?.trim() || citationKey.trim(),
        doi: patch.doi?.trim() || undefined,
        url: patch.url?.trim() || undefined,
        verified: patch.verified,
        evidenceNote: patch.evidenceNote?.trim() || undefined,
        checkedAt: ts,
      });
    }
    const project = this.getProject(projectId)!;
    const db = this.getProjectDb(project);
    db.prepare("UPDATE experiments SET citations_json = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(nextCitations),
      ts,
      experimentId
    );
    this.touchProject(project.id);
    return this.getExperiment(project.id, experimentId)!;
  }

  public compareExperimentsMarkdown(projectId: string, experimentIds?: string[]): { markdown: string; experiments: ExperimentRecord[] } {
    const all = this.listExperiments(projectId, { limit: 100 });
    const selected =
      experimentIds && experimentIds.length > 0
        ? experimentIds.map((id) => all.find((e) => e.id === id)).filter((e): e is ExperimentRecord => Boolean(e))
        : all.slice(0, 12);

    if (selected.length === 0) {
      return { markdown: "暂无可对比的科研实验/回归记录。", experiments: [] };
    }

    const metricKeys: string[] = [];
    for (const exp of selected) {
      for (const k of Object.keys(exp.metrics)) {
        if (!metricKeys.includes(k)) metricKeys.push(k);
      }
    }
    const headers = ["ID", "实验/回归名称", "识别方法", "数据集 / 样本", ...metricKeys, "结论", "文献核验"];
    const sep = headers.map(() => "---");
    const esc = (v: unknown) => String(v ?? "—").replace(/\|/g, "\\|").replace(/\n/g, " ");

    const verdictLabel: Record<ExperimentVerdict, string> = {
      supported: "✅ 支持假设",
      rejected: "❌ 证伪/拒绝",
      inconclusive: "⚠️ 待定",
      baseline: "📌 基准回归",
      robustness: "🛡️ 稳健性检验",
    };

    const rows = selected.map((e) => {
      const verifiedCount = e.citations.filter((c) => c.verified === "verified").length;
      const suspiciousCount = e.citations.filter((c) => c.verified === "suspicious").length;
      const citeCell =
        e.citations.length === 0
          ? "—"
          : `${verifiedCount}/${e.citations.length} 已核验${suspiciousCount > 0 ? ` (${suspiciousCount} 存疑)` : ""}`;
      return [
        `\`${e.id}\``,
        e.title,
        e.method || "—",
        [e.dataset, e.sampleSize].filter(Boolean).join(" · ") || "—",
        ...metricKeys.map((k) => (e.metrics[k] !== undefined && e.metrics[k] !== null ? String(e.metrics[k]) : "—")),
        verdictLabel[e.verdict] ?? e.verdict,
        citeCell,
      ].map(esc);
    });

    const lines = [
      `| ${headers.join(" | ")} |`,
      `| ${sep.join(" | ")} |`,
      ...rows.map((r) => `| ${r.join(" | ")} |`),
    ];
    return { markdown: lines.join("\n"), experiments: selected };
  }

  public exportExperimentsMarkdown(
    projectId: string,
    relOutPath?: string
  ): { path: string; markdown: string; count: number } {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    this.getProjectDb(project);
    const { markdown: tableMd, experiments } = this.compareExperimentsMarkdown(project.id);
    const lines: string[] = [
      `# AI 科研实验与证据溯源台账 · ${project.name}`,
      "",
      `> 导出时间：${nowIso()} · 共 ${experiments.length} 条实验/回归记录`,
      "",
      "## 1. 核心结果横向对比表",
      "",
      tableMd,
      "",
      "## 2. 实验明细与参考文献核验记录",
    ];
    for (const e of experiments) {
      lines.push("", `### ${e.id} · ${e.title}`);
      if (e.hypothesis) lines.push(`- **研究假设**：${e.hypothesis}`);
      if (e.method) lines.push(`- **计量/实验方法**：${e.method}`);
      if (e.dataset || e.sampleSize) lines.push(`- **数据与样本**：${[e.dataset, e.sampleSize].filter(Boolean).join(" / ")}`);
      if (e.scriptPath || e.command) lines.push(`- **复现入口**：\`${e.scriptPath || ""}\` ${e.command ? `（命令：\`${e.command}\`）` : ""}`);
      if (e.artifacts.length > 0) lines.push(`- **产出文件**：${e.artifacts.map((a) => `\`${a}\``).join("、")}`);
      if (e.notes) lines.push(`- **分析备注**：${e.notes}`);
      if (e.citations.length > 0) {
        lines.push("- **参考文献真实性核验**：");
        for (const c of e.citations) {
          const icon = c.verified === "verified" ? "✅" : c.verified === "suspicious" ? "🚨" : "⏳";
          lines.push(
            `  - ${icon} **[${c.key}]** ${c.citation}${c.doi ? ` (DOI: ${c.doi})` : ""}${c.evidenceNote ? ` — ${c.evidenceNote}` : ""}`
          );
        }
      }
    }

    const fullMd = `${lines.join("\n")}\n`;
    let outPath = path.join(this.teamDir(project), "artifacts", "research-ledger.md");
    if (relOutPath && relOutPath.trim()) {
      const rootReal = fs.realpathSync(project.rootPath);
      const candidate = path.resolve(rootReal, relOutPath.trim());
      const relCheck = path.relative(rootReal, candidate);
      if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
        throw new Error(`导出路径越界（必须位于项目目录内）：${relOutPath}`);
      }
      fs.mkdirSync(path.dirname(candidate), { recursive: true });
      outPath = candidate;
    }
    writeFileAtomic(outPath, fullMd);
    return { path: outPath, markdown: fullMd, count: experiments.length };
  }

  public ensureWorktree(projectId: string, taskId: string): { worktreePath: string; branch: string } {
    const project = this.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    const task = this.getTask(project.id, taskId);
    if (!task) throw new Error(`任务不存在: ${taskId}`);
    if (task.worktreePath && fs.existsSync(task.worktreePath)) {
      return { worktreePath: task.worktreePath, branch: `duo-team/${taskId.toLowerCase()}` };
    }

    try {
      execSync("git rev-parse --is-inside-work-tree", { cwd: project.rootPath, stdio: "ignore" });
    } catch {
      throw new Error("当前项目不是 Git 仓库，无需创建 worktree，请直接在项目目录协作。");
    }

    const worktreeRoot = path.join(this.teamDir(project), "worktrees");
    fs.mkdirSync(worktreeRoot, { recursive: true });
    const safeId = taskId.replace(/[^A-Za-z0-9_-]/g, "_");
    const worktreePath = path.join(worktreeRoot, safeId);
    const branch = `duo-team/${safeId.toLowerCase()}`;

    if (!fs.existsSync(worktreePath)) {
      const checkBranch = spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], {
        cwd: project.rootPath,
      });
      const args = checkBranch.status === 0
        ? ["worktree", "add", worktreePath, branch]
        : ["worktree", "add", "-b", branch, worktreePath];
      const addRes = spawnSync("git", args, { cwd: project.rootPath, encoding: "utf8" });
      if (addRes.status !== 0) {
        throw new Error(`创建 Git worktree 失败: ${addRes.stderr || addRes.stdout}`);
      }
    }

    this.updateTask(project.id, taskId, { worktreePath });
    return { worktreePath, branch };
  }
}
