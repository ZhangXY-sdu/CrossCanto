import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type SwarmMemberStatus = "working" | "waiting" | "done" | "blocked" | "stopped";

export interface SwarmMemberRecord {
  name: string;
  engine: "gemini" | "codex";
  role: string;
  model: string;
  workspaceMode: "inherit" | "share" | "branch";
  status: SwarmMemberStatus;
  focus: string;
  ownedPaths: string[];
  threadId?: string | null;
  updatedAt: string;
}

export interface FileLockRecord {
  relPath: string;
  ownerName: string;
  engine: "gemini" | "codex";
  note: string;
  claimedAt: string;
  expiresAt: string;
}

export interface SwarmRelayEvent {
  id: string;
  direction: "swarm_to_gpt" | "gpt_to_swarm" | "swarm_board";
  fromMember: string;
  toTarget: string;
  summary: string;
  artifacts: string[];
  threadId: string | null;
  createdAt: string;
  readAt?: string | null;
}

export interface SwarmSessionState {
  sessionId: string;
  title: string;
  goal: string;
  coordinatorName: string;
  planPath: string | null;
  members: SwarmMemberRecord[];
  fileLocks: FileLockRecord[];
  recentRelays: SwarmRelayEvent[];
  updatedAt: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function normalizeLockPath(relOrAbs: string, rootPath: string): string {
  const trimmed = relOrAbs.trim();
  if (!trimmed) return "";
  const rootResolved = fs.existsSync(rootPath) ? fs.realpathSync(rootPath) : path.resolve(rootPath);
  const candidate = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(rootResolved, trimmed);
  const resolvedCandidate = fs.existsSync(candidate) ? fs.realpathSync(candidate) : candidate;
  const rel = path.relative(rootResolved, resolvedCandidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`文件锁路径越界（必须位于当前项目目录内）：${relOrAbs}`);
  }
  // Canonical POSIX-style relative path without trailing slash
  return rel.split(path.sep).join("/").replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");
}

/**
 * Bidirectional overlap check: locking "scripts" conflicts with "scripts/01_did.py" and vice versa.
 */
export function lockPathsOverlap(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/**
 * Strictly opt-in mirror into Antigravity Swarm's native plan.json.
 * Enforces strict path containment under ~/.gemini/antigravity/brain/<convId>/.system_generated/swarm/plan.json
 * (or test override via DUO_TEAM_SWARM_BRAIN_ROOT).
 */
export function syncSwarmOverviewPlan(state: SwarmSessionState): { synced: boolean; reason?: string } {
  if (!state.planPath) return { synced: false, reason: "未设置 planPath（默认解耦，仅显式指定时写入）" };
  try {
    const resolved = path.resolve(state.planPath);
    const allowedBrainRoot = path.resolve(
      process.env.DUO_TEAM_SWARM_BRAIN_ROOT || path.join(os.homedir(), ".gemini", "antigravity", "brain")
    );
    const rel = path.relative(allowedBrainRoot, resolved).split(path.sep).join("/");
    if (
      rel.startsWith("..") ||
      path.isAbsolute(rel) ||
      !/^[a-zA-Z0-9_-]+\/\.system_generated\/swarm\/plan\.json$/.test(rel)
    ) {
      return {
        synced: false,
        reason: `安全拦截：planPath 必须严格位于 ${allowedBrainRoot}/<conversation-id>/.system_generated/swarm/plan.json`,
      };
    }
    const tasks: Record<string, string> = {};
    const geminiIds: string[] = [];
    const gptIds: string[] = [];
    for (const m of state.members) {
      tasks[m.name] = (m.focus || m.role).slice(0, 60);
      if (m.engine === "gemini") geminiIds.push(m.name);
      else gptIds.push(m.name);
    }
    const threads: Array<{ id: string; title: string; goal: string; tasks: string[] }> = [];
    if (geminiIds.length > 0) {
      threads.push({
        id: "t-gemini-swarm",
        title: "Gemini Swarm Workers",
        goal: "Parallel Gemini research, planning, review & synthesis.",
        tasks: geminiIds,
      });
    }
    if (gptIds.length > 0) {
      threads.push({
        id: "t-gpt-codex",
        title: "GPT Codex Subagents",
        goal: "Parallel GPT execution, coding, data analysis & verification.",
        tasks: gptIds,
      });
    }
    const planDoc = {
      goal: {
        title: state.title.slice(0, 50) || "Multi-Gemini × Multi-GPT Swarm",
        line: state.goal.slice(0, 90) || "Hybrid Antigravity Swarm + Duo-Team Codex collaboration.",
      },
      tasks,
      threads,
    };
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, `${JSON.stringify(planDoc, null, 2)}\n`, "utf8");
    return { synced: true };
  } catch (err) {
    return { synced: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

export function formatSwarmBoardDigest(params: {
  projectName: string;
  mentionTarget: string;
  events: Array<{
    role: string;
    threadId: string;
    status: string;
    summary: string;
    artifacts: string[];
    inspectedImages: string[];
  }>;
}): string {
  if (params.events.length === 0) {
    return `暂无新的 GPT/Codex 线程动态需要同步到 Swarm 留言板。`;
  }
  const lines: string[] = [
    `${params.mentionTarget} 【Duo-Team × Swarm 跨模型同步 · ${params.projectName}】`,
  ];
  for (const ev of params.events) {
    lines.push(`- **GPT「${ev.role}」** (\`${ev.threadId.slice(0, 8)}\` · ${ev.status})：${ev.summary.slice(0, 260)}`);
    if (ev.artifacts.length > 0) {
      lines.push(`  - 产出文件：${ev.artifacts.map((a) => `\`${a}\``).join("、")}`);
    }
    for (const img of ev.inspectedImages.slice(0, 2)) {
      if (path.isAbsolute(img)) {
        lines.push(`Screenshot: ${img} | GPT ${ev.role} 产物/视觉检查`);
      }
    }
  }
  return lines.join("\n");
}

export function createEmptySwarmState(): SwarmSessionState {
  return {
    sessionId: "",
    title: "",
    goal: "",
    coordinatorName: "coordinator",
    planPath: null,
    members: [],
    fileLocks: [],
    recentRelays: [],
    updatedAt: nowIso(),
  };
}
