import fs from "node:fs";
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
  if (path.isAbsolute(trimmed)) {
    const rel = path.relative(path.resolve(rootPath), path.resolve(trimmed));
    return rel.replace(/^\/+/, "");
  }
  return trimmed.replace(/^\.\//, "").replace(/^\/+/, "");
}

/**
 * Optionally mirror hybrid Gemini + GPT roster into Antigravity Swarm's native plan.json
 * when the Swarm coordinator provides a valid planPath inside its brain/.system_generated/swarm/ folder.
 */
export function syncSwarmOverviewPlan(state: SwarmSessionState): { synced: boolean; reason?: string } {
  if (!state.planPath) return { synced: false, reason: "未设置 planPath" };
  try {
    const resolved = path.resolve(state.planPath);
    if (!resolved.includes(".system_generated") || !resolved.endsWith("plan.json")) {
      return { synced: false, reason: "planPath 必须指向 Antigravity Swarm 的 .system_generated/swarm/plan.json" };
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
