import React, { useEffect, useMemo, useRef, useState } from "react";
import { UiIconEye } from "./Icons";

export interface FlowGraphTask {
  id: string;
  title: string;
  owner: string;
  reviewer: string;
  status: string;
  codexThreadId: string | null;
  artifacts: string[];
  updatedAt: string;
}

export interface FlowGraphMessage {
  id: string;
  taskId: string | null;
  fromAgent: string;
  toAgent: string;
  kind: string;
  round: number;
  side: "pro" | "con" | "branch_a" | "branch_b" | null;
  content: string;
  refs: string[];
  createdAt: string;
}

export interface FlowGraphRun {
  threadId: string;
  taskId: string | null;
  role: string;
  model: string | null;
  effort: string | null;
  status: string;
  lastSummary?: string;
  finalOutput?: string;
  updatedAt: string;
}

export interface FlowGraphThread {
  threadId: string;
  role: string;
  taskId: string | null;
  model: string | null;
  effort: string | null;
  status: string;
  latestOutput: string;
  producedArtifacts?: Array<{ path: string; name: string }>;
  updatedAt: string;
}

export interface FlowGraphSwarm {
  sessionId: string;
  title: string;
  goal: string;
  coordinatorName: string;
  members: Array<{
    name: string;
    engine: "gemini" | "codex";
    role: string;
    model: string;
    status: string;
    focus: string;
    ownedPaths: string[];
    threadId?: string | null;
    updatedAt: string;
  }>;
  fileLocks: Array<{
    relPath: string;
    ownerName: string;
    engine: "gemini" | "codex";
    note: string;
    claimedAt: string;
  }>;
  recentRelays: Array<{
    id: string;
    direction: string;
    fromMember: string;
    toTarget: string;
    summary: string;
    artifacts: string[];
    threadId: string | null;
    createdAt: string;
  }>;
}

interface SwarmFlowGraphProps {
  projectName: string;
  tasks: FlowGraphTask[];
  messages: FlowGraphMessage[];
  runs: FlowGraphRun[];
  activeThreads: FlowGraphThread[];
  swarm?: FlowGraphSwarm | null;
  onPreviewArtifact?: (relPath: string) => void;
}

type NodeEngine = "gemini" | "codex" | "human" | "system";
type GraphViewMode = "hive" | "mentions";
type PacingMode = "even" | "realtime";

interface GraphNode {
  id: string;
  label: string;
  engine: NodeEngine;
  role: string;
  model: string | null;
  status: "active" | "waiting" | "done" | "failed";
  isCoordinator: boolean;
  threadId?: string | null;
  taskIds: string[];
  ownedPaths: string[];
}

interface FlowEvent {
  id: string;
  index: number;
  timestampMs: number;
  timestampIso: string;
  fromId: string;
  toIds: string[];
  isBroadcast: boolean;
  isSelfNote: boolean;
  kind: string;
  label: string;
  summary: string;
  fullText: string;
  taskId: string | null;
  artifacts: string[];
  source: "message" | "relay" | "dispatch" | "deliver";
}

interface EdgeAgg {
  key: string;
  fromId: string;
  toId: string;
  count: number;
  isBroadcast: boolean;
  isStructural: boolean;
  lastEventIndex: number;
  kinds: string[];
}

const KIND_ZH: Record<string, string> = {
  plan: "计划方案",
  challenge: "架构质询",
  proposal: "分析提案",
  review: "代码/稿件评审",
  rework: "返工指令",
  rebuttal: "辩论反驳",
  verdict: "最终裁决",
  human_note: "人工指令",
  system: "系统动态",
  swarm_to_gpt: "Swarm → GPT",
  gpt_to_swarm: "GPT → Swarm",
  dispatch: "任务派发",
  deliver: "产出交付",
};

const CANVAS_W = 680;
const CANVAS_H = 380;

function parseTs(iso: string | undefined): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

function formatShortTime(ms: number): string {
  if (!ms) return "—";
  const d = new Date(ms);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${m}月${day}日 ${hh}:${mm}`;
}

function formatDelta(ms: number): string {
  if (ms <= 0) return "+0s";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `+${sec}s`;
  const min = Math.floor(sec / 60);
  const remS = sec % 60;
  if (min < 60) return remS > 0 ? `+${min}m${remS}s` : `+${min}m`;
  const hr = Math.floor(min / 60);
  const remM = min % 60;
  return remM > 0 ? `+${hr}h${remM}m` : `+${hr}h`;
}

function truncateLabel(s: string, max = 16): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

function isBroadcastTarget(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  return !v || v === "all" || v === "@all" || v === "team" || v === "全体" || v === "broadcast" || v === "swarm" || v === "all/team";
}

function inferEngine(raw: string): NodeEngine {
  const v = raw.toLowerCase();
  if (v.includes("codex") || v.includes("gpt") || v.includes("openai")) return "codex";
  if (v.includes("human") || v.includes("user") || v.includes("用户") || v.includes("人工")) return "human";
  if (v.includes("system") || v.includes("系统")) return "system";
  return "gemini";
}

function normalizeStatus(raw?: string | null): GraphNode["status"] {
  const v = (raw ?? "").toLowerCase();
  if (v === "running" || v === "working" || v === "waiting_approval") return "active";
  if (v === "failed" || v === "error" || v === "interrupted") return "failed";
  if (v === "completed" || v === "done" || v === "stopped" || v === "killed") return "done";
  return "waiting";
}

export function SwarmFlowGraph({
  projectName,
  tasks,
  messages,
  runs,
  activeThreads,
  swarm,
  onPreviewArtifact,
}: SwarmFlowGraphProps) {
  const [viewMode, setViewMode] = useState<GraphViewMode>("mentions");
  const [hideInactive, setHideInactive] = useState(false);
  const [expandAll, setExpandAll] = useState(false);
  const [pacing, setPacing] = useState<PacingMode>("even");
  const [speed, setSpeed] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLive, setIsLive] = useState(true);
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [dragOffsets, setDragOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const [dragging, setDragging] = useState<{ id: string; startX: number; startY: number; origDx: number; origDy: number } | null>(null);
  const [exportNote, setExportNote] = useState<string>("");
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Build unified GraphNode registry + chronological FlowEvent timeline
  const { nodes, events, structuralEdges } = useMemo(() => {
    const nodeMap = new Map<string, GraphNode>();
    const coordLabel = swarm?.coordinatorName?.trim() || "coordinator";

    const ensureNode = (
      id: string,
      patch: Partial<Omit<GraphNode, "id">> & { label: string; engine: NodeEngine }
    ): GraphNode => {
      const existing = nodeMap.get(id);
      if (existing) {
        if (patch.status === "active") existing.status = "active";
        else if (patch.status === "waiting" && existing.status === "done") existing.status = "waiting";
        if (patch.model && !existing.model) existing.model = patch.model;
        if (patch.role && (!existing.role || existing.role === "Agent")) existing.role = patch.role;
        if (patch.threadId && !existing.threadId) existing.threadId = patch.threadId;
        if (patch.taskIds) {
          for (const t of patch.taskIds) {
            if (!existing.taskIds.includes(t)) existing.taskIds.push(t);
          }
        }
        if (patch.ownedPaths) {
          for (const p of patch.ownedPaths) {
            if (!existing.ownedPaths.includes(p)) existing.ownedPaths.push(p);
          }
        }
        return existing;
      }
      const created: GraphNode = {
        id,
        label: patch.label,
        engine: patch.engine,
        role: patch.role ?? (patch.engine === "codex" ? "GPT Worker" : patch.engine === "human" ? "决策人" : "Gemini"),
        model: patch.model ?? null,
        status: patch.status ?? "waiting",
        isCoordinator: Boolean(patch.isCoordinator),
        threadId: patch.threadId ?? null,
        taskIds: patch.taskIds ? [...patch.taskIds] : [],
        ownedPaths: patch.ownedPaths ? [...patch.ownedPaths] : [],
      };
      nodeMap.set(id, created);
      return created;
    };

    // 1. Always register coordinator (Gemini lead)
    ensureNode("coordinator", {
      label: coordLabel === "coordinator" ? "Gemini 主控" : coordLabel,
      engine: "gemini",
      role: "Coordinator · 规划与编排",
      status: activeThreads.some((t) => t.status === "running" || t.status === "waiting_approval") ? "active" : "waiting",
      isCoordinator: true,
    });

    // 2. Register Swarm members
    const threadToNodeId = new Map<string, string>();
    const nameToNodeId = new Map<string, string>([
      ["coordinator", "coordinator"],
      ["gemini", "coordinator"],
      ["gemini (lead)", "coordinator"],
      ["gemini lead", "coordinator"],
      ["gemini 主控", "coordinator"],
      ["antigravity", "coordinator"],
      [coordLabel.toLowerCase(), "coordinator"],
    ]);

    for (const m of swarm?.members ?? []) {
      const lower = m.name.trim().toLowerCase();
      if (lower === "coordinator" || lower === coordLabel.toLowerCase()) {
        const c = nodeMap.get("coordinator")!;
        c.status = normalizeStatus(m.status);
        if (m.model) c.model = m.model;
        continue;
      }
      const nid = `swarm:${lower}`;
      ensureNode(nid, {
        label: m.name,
        engine: m.engine === "codex" ? "codex" : "gemini",
        role: m.role || (m.engine === "codex" ? "GPT Swarm" : "Gemini Swarm"),
        model: m.model || null,
        status: normalizeStatus(m.status),
        threadId: m.threadId ?? null,
        ownedPaths: m.ownedPaths ?? [],
      });
      nameToNodeId.set(lower, nid);
      if (m.threadId) threadToNodeId.set(m.threadId, nid);
    }

    // 3. Register active Codex threads & historical runs
    const allThreadsMap = new Map<string, {
      threadId: string;
      role: string;
      taskId: string | null;
      model: string | null;
      effort: string | null;
      status: string;
      summary: string;
      artifacts: string[];
      updatedAt: string;
    }>();

    for (const r of runs) {
      allThreadsMap.set(r.threadId, {
        threadId: r.threadId,
        role: r.role || "Codex",
        taskId: r.taskId,
        model: r.model,
        effort: r.effort,
        status: r.status,
        summary: r.lastSummary || r.finalOutput || "",
        artifacts: [],
        updatedAt: r.updatedAt,
      });
    }
    for (const t of activeThreads) {
      allThreadsMap.set(t.threadId, {
        threadId: t.threadId,
        role: t.role || "Codex",
        taskId: t.taskId,
        model: t.model,
        effort: t.effort,
        status: t.status,
        summary: t.latestOutput || "",
        artifacts: (t.producedArtifacts ?? []).map((a) => a.path),
        updatedAt: t.updatedAt,
      });
    }

    for (const tr of allThreadsMap.values()) {
      const existingSwarmId = threadToNodeId.get(tr.threadId);
      const nid = existingSwarmId ?? `gpt:${tr.threadId.slice(0, 8)}`;
      const shortRole = tr.role.replace(/\s*\(.*?\)\s*/g, "").trim() || "Codex";
      const label = tr.taskId ? `${shortRole} (${tr.taskId})` : `${shortRole} · ${tr.threadId.slice(0, 4)}`;
      ensureNode(nid, {
        label,
        engine: "codex",
        role: `${tr.role}${tr.effort ? ` · ${tr.effort}` : ""}`,
        model: tr.model,
        status: normalizeStatus(tr.status),
        threadId: tr.threadId,
        taskIds: tr.taskId ? [tr.taskId] : [],
      });
      threadToNodeId.set(tr.threadId, nid);
      nameToNodeId.set(tr.threadId.toLowerCase(), nid);
      nameToNodeId.set(tr.threadId.slice(0, 8).toLowerCase(), nid);
      if (!nameToNodeId.has(tr.role.toLowerCase())) {
        nameToNodeId.set(tr.role.toLowerCase(), nid);
      }
    }

    // Attach task ownership to coordinator / codex nodes
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    for (const t of tasks) {
      if (t.codexThreadId && threadToNodeId.has(t.codexThreadId)) {
        const nid = threadToNodeId.get(t.codexThreadId)!;
        ensureNode(nid, { label: nodeMap.get(nid)!.label, engine: "codex", taskIds: [t.id] });
      } else if (t.owner === "gemini") {
        nodeMap.get("coordinator")!.taskIds.push(t.id);
      } else if (t.owner === "codex" && allThreadsMap.size === 0) {
        ensureNode("codex-hub", {
          label: "Codex (GPT)",
          engine: "codex",
          role: "GPT 执行引擎",
          status: t.status === "running" ? "active" : t.status === "done" ? "done" : "waiting",
          taskIds: [t.id],
        });
        nameToNodeId.set("codex", "codex-hub");
        nameToNodeId.set("gpt", "codex-hub");
      }
    }

    // Attach Swarm file locks to matching nodes
    for (const lock of swarm?.fileLocks ?? []) {
      const nid = nameToNodeId.get(lock.ownerName.toLowerCase());
      if (nid && nodeMap.has(nid)) {
        const n = nodeMap.get(nid)!;
        if (!n.ownedPaths.includes(lock.relPath)) n.ownedPaths.push(lock.relPath);
      }
    }

    // Helper: resolve any agent name string to a GraphNode id (creating if needed)
    const resolveActor = (raw: string, fallbackTaskId?: string | null): string => {
      const trimmed = raw.trim();
      const lower = trimmed.toLowerCase();
      if (!trimmed || lower === "system" || lower === "系统") {
        return "coordinator";
      }
      if (nameToNodeId.has(lower)) return nameToNodeId.get(lower)!;

      // Match exact human / user
      if (lower === "human" || lower === "user" || lower === "用户" || lower.startsWith("human")) {
        ensureNode("human", {
          label: "用户 (Human)",
          engine: "human",
          role: "项目决策人",
          status: "waiting",
        });
        nameToNodeId.set(lower, "human");
        return "human";
      }

      // If refers to generic Codex / GPT and task has bound codexThreadId, map to that exact thread!
      if ((lower === "codex" || lower === "gpt" || lower.startsWith("codex") || lower.startsWith("gpt")) && fallbackTaskId) {
        const t = taskById.get(fallbackTaskId);
        if (t?.codexThreadId && threadToNodeId.has(t.codexThreadId)) {
          return threadToNodeId.get(t.codexThreadId)!;
        }
      }

      // Match generic Codex / GPT to single codex node if only one exists, else create codex-hub / role node
      if (lower === "codex" || lower === "gpt") {
        const codexNodes = [...nodeMap.values()].filter((n) => n.engine === "codex");
        if (codexNodes.length === 1) return codexNodes[0].id;
        ensureNode("codex-hub", {
          label: "Codex (GPT)",
          engine: "codex",
          role: "GPT 协作引擎",
          status: codexNodes.some((c) => c.status === "active") ? "active" : "waiting",
        });
        nameToNodeId.set(lower, "codex-hub");
        return "codex-hub";
      }

      // Match partial substring against known swarm/thread names
      for (const [k, nid] of nameToNodeId.entries()) {
        if (k.length >= 3 && (lower.includes(k) || k.includes(lower))) {
          return nid;
        }
      }

      // Create dedicated node for distinct named roles (e.g. "Codex (Architect)", "Gemini (Reviewer)")
      const engine = inferEngine(trimmed);
      if (engine === "gemini" && (lower === "gemini" || lower.startsWith("gemini (lead)"))) {
        return "coordinator";
      }
      const slug = `agent:${lower.replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "_").slice(0, 28)}`;
      ensureNode(slug, {
        label: trimmed,
        engine,
        role: engine === "codex" ? "GPT 角色" : engine === "human" ? "决策人" : "Gemini 角色",
        status: "done",
      });
      nameToNodeId.set(lower, slug);
      return slug;
    };

    const rawEvents: Omit<FlowEvent, "index">[] = [];

    // A. Ledger messages
    const orderedMsgs = [...messages].sort((a, b) => parseTs(a.createdAt) - parseTs(b.createdAt));
    for (const msg of orderedMsgs) {
      const fromId = resolveActor(msg.fromAgent, msg.taskId);
      const broadcast = isBroadcastTarget(msg.toAgent);
      const toIds: string[] = [];

      if (!broadcast) {
        const primaryTo = resolveActor(msg.toAgent, msg.taskId);
        if (primaryTo && primaryTo !== fromId) toIds.push(primaryTo);
      }

      // Also scan @mentions in message content
      const mentionRe = /@([A-Za-z0-9_\-\u4e00-\u9fa5]{2,28})/g;
      let match: RegExpExecArray | null;
      while ((match = mentionRe.exec(msg.content)) !== null) {
        const token = match[1].toLowerCase();
        if (token === "all") continue;
        const matched = nameToNodeId.get(token);
        if (matched && matched !== fromId && !toIds.includes(matched)) {
          toIds.push(matched);
        }
      }

      const isSelfNote = !broadcast && toIds.length === 0;
      rawEvents.push({
        id: `msg:${msg.id}`,
        timestampMs: parseTs(msg.createdAt),
        timestampIso: msg.createdAt,
        fromId,
        toIds,
        isBroadcast: broadcast,
        isSelfNote,
        kind: msg.kind,
        label: KIND_ZH[msg.kind] ?? msg.kind,
        summary: msg.content.replace(/\s+/g, " ").trim().slice(0, 140),
        fullText: msg.content,
        taskId: msg.taskId,
        artifacts: msg.refs ?? [],
        source: "message",
      });
    }

    // B. Swarm relays
    for (const rel of swarm?.recentRelays ?? []) {
      const isToSwarm = rel.direction === "gpt_to_swarm";
      const fromId =
        isToSwarm && rel.threadId && threadToNodeId.has(rel.threadId)
          ? threadToNodeId.get(rel.threadId)!
          : resolveActor(rel.fromMember);
      const broadcast = isBroadcastTarget(rel.toTarget);
      const toIds: string[] = [];
      if (!broadcast) {
        const resolvedTo =
          !isToSwarm && rel.threadId && threadToNodeId.has(rel.threadId)
            ? threadToNodeId.get(rel.threadId)!
            : resolveActor(rel.toTarget);
        if (resolvedTo && resolvedTo !== fromId) toIds.push(resolvedTo);
      }
      rawEvents.push({
        id: `relay:${rel.id}`,
        timestampMs: parseTs(rel.createdAt),
        timestampIso: rel.createdAt,
        fromId,
        toIds,
        isBroadcast: broadcast,
        isSelfNote: !broadcast && toIds.length === 0,
        kind: rel.direction,
        label: KIND_ZH[rel.direction] ?? "Swarm 接力",
        summary: rel.summary.replace(/\s+/g, " ").trim().slice(0, 140),
        fullText: rel.summary,
        taskId: null,
        artifacts: rel.artifacts ?? [],
        source: "relay",
      });
    }

    // C. Codex Thread dispatches & deliverable returns (so pure DAG/Codex workflows also display rich flow!)
    for (const tr of allThreadsMap.values()) {
      const nid = threadToNodeId.get(tr.threadId);
      if (!nid || nid === "coordinator") continue;
      const task = tr.taskId ? taskById.get(tr.taskId) : undefined;
      const tsMs = parseTs(tr.updatedAt) || Date.now();
      const dispatchTs = Math.max(0, tsMs - 2000);
      rawEvents.push({
        id: `dispatch:${tr.threadId}`,
        timestampMs: dispatchTs,
        timestampIso: new Date(dispatchTs).toISOString(),
        fromId: "coordinator",
        toIds: [nid],
        isBroadcast: false,
        isSelfNote: false,
        kind: "dispatch",
        label: "任务派发",
        summary: task
          ? `派发 ${task.id}「${task.title}」→ ${tr.role}${tr.model ? ` (${tr.model})` : ""}`
          : `启动 GPT 线程 ${tr.role}${tr.model ? ` (${tr.model})` : ""}`,
        fullText: task
          ? `由主控派发任务 ${task.id}「${task.title}」给线程 ${tr.threadId.slice(0, 8)}（角色：${tr.role}，模型：${tr.model ?? "默认"}）`
          : `由主控启动线程 ${tr.threadId.slice(0, 8)}（角色：${tr.role}，模型：${tr.model ?? "默认"}）`,
        taskId: tr.taskId,
        artifacts: [],
        source: "dispatch",
      });
      if (tr.status === "completed" || tr.status === "failed" || tr.summary.trim()) {
        rawEvents.push({
          id: `deliver:${tr.threadId}`,
          timestampMs: tsMs,
          timestampIso: tr.updatedAt,
          fromId: nid,
          toIds: ["coordinator"],
          isBroadcast: false,
          isSelfNote: false,
          kind: "deliver",
          label: tr.status === "failed" ? "异常回报" : "产出交付",
          summary: tr.summary
            ? tr.summary.replace(/\s+/g, " ").trim().slice(0, 140)
            : `${tr.role} 线程状态：${tr.status}`,
          fullText: tr.summary || `${tr.role} 线程（${tr.threadId.slice(0, 8)}）当前状态：${tr.status}`,
          taskId: tr.taskId,
          artifacts: [...(task?.artifacts ?? []), ...tr.artifacts].slice(0, 8),
          source: "deliver",
        });
      }
    }

    rawEvents.sort((a, b) => a.timestampMs - b.timestampMs || a.id.localeCompare(b.id));
    const indexedEvents: FlowEvent[] = rawEvents.map((ev, idx) => ({ ...ev, index: idx }));

    // D. Structural edges for "蜂巢 (Hive)" mode: coordinator <-> all workers + task owner <-> reviewer
    const structEdges: EdgeAgg[] = [];
    const seenStruct = new Set<string>();
    const addStruct = (fromId: string, toId: string) => {
      if (fromId === toId) return;
      const k = `${fromId}->${toId}`;
      if (seenStruct.has(k)) return;
      seenStruct.add(k);
      structEdges.push({
        key: `struct:${k}`,
        fromId,
        toId,
        count: 1,
        isBroadcast: false,
        isStructural: true,
        lastEventIndex: -1,
        kinds: ["topology"],
      });
    };
    for (const n of nodeMap.values()) {
      if (!n.isCoordinator && n.engine !== "human") {
        addStruct("coordinator", n.id);
      }
    }

    return {
      nodes: [...nodeMap.values()],
      events: indexedEvents,
      structuralEdges: structEdges,
    };
  }, [tasks, messages, runs, activeThreads, swarm]);

  // Keep stepIdx synced with latest event when in Live mode
  useEffect(() => {
    if (events.length === 0) {
      setStepIdx(0);
      return;
    }
    if (isLive) {
      setStepIdx(events.length - 1);
    } else if (stepIdx >= events.length) {
      setStepIdx(events.length - 1);
    }
  }, [events.length, isLive]);

  // Timeline playback engine
  useEffect(() => {
    if (!isPlaying || events.length <= 1) return;
    if (stepIdx >= events.length - 1) {
      setIsPlaying(false);
      setIsLive(true);
      return;
    }
    const cur = events[stepIdx];
    const next = events[stepIdx + 1];
    let delayMs = 950;
    if (pacing === "realtime" && cur && next && next.timestampMs > cur.timestampMs) {
      const realDelta = next.timestampMs - cur.timestampMs;
      delayMs = Math.max(320, Math.min(2400, realDelta / 20));
    }
    const timer = window.setTimeout(() => {
      setStepIdx((prev) => {
        const nxt = Math.min(events.length - 1, prev + 1);
        if (nxt === events.length - 1) {
          setIsPlaying(false);
          setIsLive(true);
        }
        return nxt;
      });
    }, Math.max(180, Math.round(delayMs / speed)));
    return () => window.clearTimeout(timer);
  }, [isPlaying, stepIdx, events, pacing, speed]);

  // Compute default radial / hierarchical coordinates (Coordinator top-center, workers in balanced arc below)
  const basePositions = useMemo(() => {
    const pos = new Map<string, { x: number; y: number }>();
    const coord = nodes.find((n) => n.isCoordinator);
    const human = nodes.find((n) => n.engine === "human");
    const others = nodes.filter((n) => !n.isCoordinator && n.engine !== "human");

    if (coord) {
      pos.set(coord.id, { x: CANVAS_W / 2, y: 58 });
    }
    if (human) {
      pos.set(human.id, { x: 118, y: 58 });
    }

    // Order Gemini Swarm workers on left arc, GPT Codex workers on right/bottom arc
    const geminiWorkers = others.filter((n) => n.engine === "gemini");
    const codexWorkers = others.filter((n) => n.engine !== "gemini");
    const ordered = [...geminiWorkers, ...codexWorkers];
    const count = ordered.length;

    if (count === 1) {
      pos.set(ordered[0].id, { x: CANVAS_W / 2, y: 268 });
    } else if (count === 2) {
      pos.set(ordered[0].id, { x: CANVAS_W * 0.27, y: 235 });
      pos.set(ordered[1].id, { x: CANVAS_W * 0.73, y: 235 });
    } else if (count === 3) {
      pos.set(ordered[0].id, { x: CANVAS_W * 0.2, y: 205 });
      pos.set(ordered[1].id, { x: CANVAS_W * 0.5, y: 312 });
      pos.set(ordered[2].id, { x: CANVAS_W * 0.8, y: 205 });
    } else if (count > 3) {
      const innerCap = Math.min(count, 6);
      const outerCount = Math.max(0, count - innerCap);
      ordered.forEach((n, i) => {
        if (i < innerCap) {
          const t = innerCap === 1 ? 0.5 : i / (innerCap - 1);
          const angle = Math.PI * (0.13 + t * 0.74); // bottom semicircle left->right
          const rx = 248;
          const ry = 175;
          pos.set(n.id, {
            x: CANVAS_W / 2 - Math.cos(angle) * rx,
            y: 122 + Math.sin(angle) * ry,
          });
        } else {
          const oi = i - innerCap;
          const t = outerCount === 1 ? 0.5 : oi / (outerCount - 1);
          const angle = Math.PI * (0.18 + t * 0.64);
          const rx = 275;
          const ry = 236;
          pos.set(n.id, {
            x: CANVAS_W / 2 - Math.cos(angle) * rx,
            y: 108 + Math.sin(angle) * ry,
          });
        }
      });
    }
    return pos;
  }, [nodes]);

  const getNodePos = (id: string) => {
    const base = basePositions.get(id) ?? { x: CANVAS_W / 2, y: CANVAS_H / 2 };
    const off = dragOffsets[id];
    return {
      x: Math.max(76, Math.min(CANVAS_W - 76, base.x + (off?.dx ?? 0))),
      y: Math.max(32, Math.min(CANVAS_H - 32, base.y + (off?.dy ?? 0))),
    };
  };

  // Visible slice of events up to stepIdx
  const visibleEvents = useMemo(() => {
    if (events.length === 0) return [];
    const end = Math.min(events.length - 1, Math.max(0, stepIdx));
    return events.slice(0, end + 1);
  }, [events, stepIdx]);

  const currentEvent = visibleEvents.length > 0 ? visibleEvents[visibleEvents.length - 1] : null;
  const firstTs = events[0]?.timestampMs ?? 0;

  // Aggregate edges, per-node broadcast counts, self-note halos, and active node set up to stepIdx
  const { edges, activeNodeIds, broadcastCounts, selfNoteCounts, edgePairSet } = useMemo(() => {
    const map = new Map<string, EdgeAgg>();
    const activeSet = new Set<string>(["coordinator"]);
    const bCounts = new Map<string, number>();
    const sCounts = new Map<string, number>();
    const allNodeIds = nodes.map((n) => n.id);

    for (const ev of visibleEvents) {
      activeSet.add(ev.fromId);
      if (ev.isBroadcast) {
        bCounts.set(ev.fromId, (bCounts.get(ev.fromId) ?? 0) + 1);
        if (expandAll) {
          for (const targetId of allNodeIds) {
            if (targetId === ev.fromId) continue;
            activeSet.add(targetId);
            const k = `${ev.fromId}->${targetId}:bc`;
            const prev = map.get(k);
            if (prev) {
              prev.count += 1;
              prev.lastEventIndex = ev.index;
            } else {
              map.set(k, {
                key: k,
                fromId: ev.fromId,
                toId: targetId,
                count: 1,
                isBroadcast: true,
                isStructural: false,
                lastEventIndex: ev.index,
                kinds: [ev.kind],
              });
            }
          }
        }
      }
      if (ev.isSelfNote) {
        sCounts.set(ev.fromId, (sCounts.get(ev.fromId) ?? 0) + 1);
      }
      for (const toId of ev.toIds) {
        activeSet.add(toId);
        const k = `${ev.fromId}->${toId}:dir`;
        const prev = map.get(k);
        if (prev) {
          prev.count += 1;
          prev.lastEventIndex = ev.index;
          if (!prev.kinds.includes(ev.kind)) prev.kinds.push(ev.kind);
        } else {
          map.set(k, {
            key: k,
            fromId: ev.fromId,
            toId,
            count: 1,
            isBroadcast: false,
            isStructural: false,
            lastEventIndex: ev.index,
            kinds: [ev.kind],
          });
        }
      }
    }

    // In Hive mode, include structural coordinator->worker edges underneath if no direct edge exists
    if (viewMode === "hive") {
      for (const se of structuralEdges) {
        const directKey = `${se.fromId}->${se.toId}:dir`;
        const reverseKey = `${se.toId}->${se.fromId}:dir`;
        if (!map.has(directKey) && !map.has(reverseKey)) {
          map.set(se.key, se);
        }
      }
    }

    const pairSet = new Set<string>();
    for (const e of map.values()) pairSet.add(`${e.fromId}->${e.toId}`);

    return {
      edges: [...map.values()],
      activeNodeIds: activeSet,
      broadcastCounts: bCounts,
      selfNoteCounts: sCounts,
      edgePairSet: pairSet,
    };
  }, [visibleEvents, nodes, expandAll, viewMode, structuralEdges]);

  const visibleNodes = useMemo(() => {
    if (!hideInactive) return nodes;
    return nodes.filter((n) => n.isCoordinator || n.status === "active" || activeNodeIds.has(n.id));
  }, [nodes, hideInactive, activeNodeIds]);

  const visibleNodeSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  // Compute curved SVG path between two capsule pills, trimming endpoints cleanly to pill edges
  function buildEdgeGeometry(fromId: string, toId: string) {
    const p1 = getNodePos(fromId);
    const p2 = getNodePos(toId);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    // Trim start/end to capsule boundary (half-width ~ 66, half-height ~ 21)
    const trimAt = (vx: number, vy: number) => {
      const rx = 68;
      const ry = 22;
      const denom = Math.hypot(vx / rx, vy / ry) || 1;
      return 1 / denom;
    };
    const startTrim = trimAt(ux, uy);
    const endTrim = trimAt(-ux, -uy) + 4;
    const sx = p1.x + ux * startTrim;
    const sy = p1.y + uy * startTrim;
    const ex = p2.x - ux * endTrim;
    const ey = p2.y - uy * endTrim;

    // Gentle quadratic curve; offset more when reverse edge exists so A->B and B->A never overlap
    const hasReverse = edgePairSet.has(`${toId}->${fromId}`);
    const curveSign = hasReverse ? 1 : p1.x <= p2.x ? -1 : 1;
    const curveMag = hasReverse ? Math.min(46, dist * 0.22) : Math.min(28, dist * 0.12);
    const nx = -uy * curveSign;
    const ny = ux * curveSign;
    const cx = (sx + ex) / 2 + nx * curveMag;
    const cy = (sy + ey) / 2 + ny * curveMag;

    return {
      d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      ex,
      ey,
      mx: 0.25 * sx + 0.5 * cx + 0.25 * ex,
      my: 0.25 * sy + 0.5 * cy + 0.25 * ey,
    };
  }

  function handlePointerDown(e: React.PointerEvent, nodeId: string) {
    e.stopPropagation();
    const svg = svgRef.current;
    if (!svg) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const cur = dragOffsets[nodeId] ?? { dx: 0, dy: 0 };
    setDragging({ id: nodeId, startX: e.clientX, startY: e.clientY, origDx: cur.dx, origDy: cur.dy });
  }

  function handlePointerMove(e: React.PointerEvent) {
    if (!dragging || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const scaleX = CANVAS_W / Math.max(1, rect.width);
    const scaleY = CANVAS_H / Math.max(1, rect.height);
    const dx = dragging.origDx + (e.clientX - dragging.startX) * scaleX;
    const dy = dragging.origDy + (e.clientY - dragging.startY) * scaleY;
    setDragOffsets((prev) => ({ ...prev, [dragging.id]: { dx, dy } }));
  }

  function handlePointerUp() {
    if (dragging) setDragging(null);
  }

  function exportGraph(format: "svg" | "png") {
    const svg = svgRef.current;
    if (!svg) return;
    try {
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(CANVAS_W * 2));
      clone.setAttribute("height", String(CANVAS_H * 2));
      const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      bg.setAttribute("width", "100%");
      bg.setAttribute("height", "100%");
      bg.setAttribute("fill", "#ffffff");
      clone.insertBefore(bg, clone.firstChild);
      const xml = new XMLSerializer().serializeToString(clone);

      if (format === "svg") {
        const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `crosscanto-graph-${projectName.replace(/\s+/g, "_")}.svg`;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setExportNote("已导出 SVG 关系图");
        window.setTimeout(() => setExportNote(""), 2500);
        return;
      }

      const img = new Image();
      const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(svgBlob);
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = CANVAS_W * 2;
        canvas.height = CANVAS_H * 2;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0);
          const pngUrl = canvas.toDataURL("image/png");
          const a = document.createElement("a");
          a.href = pngUrl;
          a.download = `crosscanto-graph-${projectName.replace(/\s+/g, "_")}.png`;
          a.click();
          setExportNote("已导出高清 PNG 关系图");
          window.setTimeout(() => setExportNote(""), 2500);
        }
        URL.revokeObjectURL(url);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        setExportNote("PNG 导出受限，请改用 SVG 导出");
        window.setTimeout(() => setExportNote(""), 2500);
      };
      img.src = url;
    } catch {
      setExportNote("导出失败");
      window.setTimeout(() => setExportNote(""), 2500);
    }
  }

  const selectedNode = selectedNodeId ? nodes.find((n) => n.id === selectedNodeId) ?? null : null;
  const nodeHistory = useMemo(() => {
    if (!selectedNodeId) return [];
    return events
      .filter((ev) => ev.fromId === selectedNodeId || ev.toIds.includes(selectedNodeId) || ev.isBroadcast)
      .slice(-12)
      .reverse();
  }, [events, selectedNodeId]);

  const nodeLabelOf = (id: string) => nodes.find((n) => n.id === id)?.label ?? id;

  return (
    <div className="flow-graph-wrap">
      {/* Row 1: Timeline Transport Bar (Swarm-inspired) */}
      <div className="card" style={{ padding: "12px 14px", gap: 10 }}>
        <div className="flow-toolbar">
          <div className="flow-transport">
            <button
              type="button"
              className="btn sm ghost flow-icon-btn"
              disabled={events.length === 0 || stepIdx <= 0}
              onClick={() => {
                setIsPlaying(false);
                setIsLive(false);
                setStepIdx(0);
              }}
              title="回到第 1 条动态"
            >
              |◀
            </button>
            <button
              type="button"
              className="btn sm ghost flow-icon-btn"
              disabled={events.length === 0 || stepIdx <= 0}
              onClick={() => {
                setIsPlaying(false);
                setIsLive(false);
                setStepIdx((i) => Math.max(0, i - 1));
              }}
              title="上一步"
            >
              ◀
            </button>
            <button
              type="button"
              className={`btn sm ${isPlaying ? "primary" : ""}`}
              style={{ minWidth: 34, padding: "4px 10px" }}
              disabled={events.length <= 1}
              onClick={() => {
                if (isPlaying) {
                  setIsPlaying(false);
                } else {
                  setIsLive(false);
                  if (stepIdx >= events.length - 1) setStepIdx(0);
                  setIsPlaying(true);
                }
              }}
              title={isPlaying ? "暂停回放" : "按时间轴播放信息流"}
            >
              {isPlaying ? "⏸" : "▶"}
            </button>
            <button
              type="button"
              className="btn sm ghost flow-icon-btn"
              disabled={events.length === 0 || stepIdx >= events.length - 1}
              onClick={() => {
                setIsPlaying(false);
                const nxt = Math.min(events.length - 1, stepIdx + 1);
                setStepIdx(nxt);
                setIsLive(nxt === events.length - 1);
              }}
              title="下一步"
            >
              ▶
            </button>
          </div>

          <input
            type="range"
            className="flow-slider"
            min={0}
            max={Math.max(0, events.length - 1)}
            value={Math.min(stepIdx, Math.max(0, events.length - 1))}
            disabled={events.length <= 1}
            onChange={(e) => {
              const v = Number(e.target.value);
              setIsPlaying(false);
              setStepIdx(v);
              setIsLive(v >= events.length - 1);
            }}
            aria-label="信息流时间轴进度"
          />

          <button
            type="button"
            className={`btn sm ${isLive ? "primary" : "ghost"}`}
            onClick={() => {
              setIsPlaying(false);
              setIsLive(true);
              if (events.length > 0) setStepIdx(events.length - 1);
            }}
            title="追踪最新实时信息流"
          >
            <span
              className={`dot ${isLive ? "pulse" : ""}`}
              style={{ color: isLive ? "#fff" : "var(--emerald)" }}
            />
            <span>实时</span>
          </button>
        </div>

        {/* Row 2: Progress meta + Hive/Mentions Segmented Switch + Hide Inactive */}
        <div className="flow-subbar">
          <div className="flow-meta">
            {events.length > 0 && currentEvent ? (
              <>
                <strong>{stepIdx + 1}</strong> / {events.length} · #{currentEvent.index + 1} ·{" "}
                {formatShortTime(currentEvent.timestampMs)} ({formatDelta(currentEvent.timestampMs - firstTs)})
              </>
            ) : (
              <span>暂无跨 Agent 通信事件（派发任务或发送协作消息后自动呈现）</span>
            )}
          </div>

          <div className="row" style={{ gap: 8 }}>
            <div className="flow-seg" role="group" aria-label="视图模式">
              <button
                type="button"
                className={viewMode === "hive" ? "active" : ""}
                onClick={() => setViewMode("hive")}
                title="蜂巢视图：同时展示团队拓扑骨架与实时消息流"
              >
                蜂巢
              </button>
              <button
                type="button"
                className={viewMode === "mentions" ? "active" : ""}
                onClick={() => setViewMode("mentions")}
                title="提及视图：仅聚焦实际发生的通信、派发与接力连线"
              >
                提及
              </button>
            </div>

            <button
              type="button"
              className="switch"
              onClick={() => setHideInactive((v) => !v)}
              title="隐藏当前时间点尚未参与且非活跃的节点"
            >
              <span className={`switch-track ${hideInactive ? "on" : ""}`}>
                <span className="switch-thumb" />
              </span>
              <span style={{ fontSize: 11.5 }}>隐藏非活跃</span>
            </button>
          </div>
        </div>

        {/* Row 3: Expand @all + Pacing + Speed + Export */}
        <div className="flow-subbar" style={{ borderTop: "1px dashed var(--border)", paddingTop: 8 }}>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="switch"
              onClick={() => setExpandAll((v) => !v)}
              title="开启后将广播 / @all 消息绘制为指向所有成员的虚线"
            >
              <span className={`switch-track ${expandAll ? "on" : ""}`}>
                <span className="switch-thumb" />
              </span>
              <span style={{ fontSize: 11.5 }}>展开 @all</span>
            </button>

            <select
              value={pacing}
              onChange={(e) => setPacing(e.target.value as PacingMode)}
              style={{ fontSize: 11.5, padding: "3px 8px" }}
              aria-label="回放节奏"
            >
              <option value="even">均匀节奏</option>
              <option value="realtime">真实间隔</option>
            </select>

            <select
              value={String(speed)}
              onChange={(e) => setSpeed(Number(e.target.value))}
              style={{ fontSize: 11.5, padding: "3px 8px" }}
              aria-label="回放倍速"
            >
              <option value="0.5">0.5×</option>
              <option value="1">1×</option>
              <option value="2">2×</option>
              <option value="4">4×</option>
            </select>
          </div>

          <div className="row" style={{ gap: 6 }}>
            {Object.keys(dragOffsets).length > 0 && (
              <button
                type="button"
                className="btn sm ghost"
                onClick={() => setDragOffsets({})}
                title="恢复默认蜂巢布局"
              >
                重置布局
              </button>
            )}
            <button type="button" className="btn sm ghost" onClick={() => exportGraph("png")} title="导出高清 PNG 图片">
              ↓ 导出 PNG
            </button>
            <button type="button" className="btn sm ghost" onClick={() => exportGraph("svg")} title="导出矢量 SVG">
              SVG
            </button>
            {exportNote && <span className="pill done" style={{ fontSize: 10.5 }}>{exportNote}</span>}
          </div>
        </div>
      </div>

      {/* Interactive SVG Graph Canvas */}
      <div className="card flow-canvas-card" style={{ padding: 0, overflow: "hidden" }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
          className="flow-svg"
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          onClick={() => setSelectedNodeId(null)}
        >
          <defs>
            <filter id="dtFlowGlow" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle dot grid background */}
          <pattern id="dtDotGrid" width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="1.5" cy="1.5" r="0.9" fill="var(--graph-grid, rgba(100,116,139,0.2))" />
          </pattern>
          <rect width={CANVAS_W} height={CANVAS_H} fill="url(#dtDotGrid)" />

          {/* Edges Layer */}
          <g>
            {edges.map((edge) => {
              if (!visibleNodeSet.has(edge.fromId) || !visibleNodeSet.has(edge.toId)) return null;
              const geom = buildEdgeGeometry(edge.fromId, edge.toId);
              const isCurrent =
                currentEvent !== null &&
                edge.fromId === currentEvent.fromId &&
                ((!edge.isBroadcast && currentEvent.toIds.includes(edge.toId)) ||
                  (edge.isBroadcast && currentEvent.isBroadcast));
              const isSelectedEdge =
                selectedNodeId !== null && (edge.fromId === selectedNodeId || edge.toId === selectedNodeId);
              const dimmed = selectedNodeId !== null && !isSelectedEdge;

              const fromNode = nodes.find((n) => n.id === edge.fromId);
              const activeStroke =
                fromNode?.engine === "codex"
                  ? "var(--emerald, #047857)"
                  : fromNode?.engine === "human"
                    ? "var(--amber, #b45309)"
                    : "var(--indigo, #3b4cca)";
              const baseStroke = edge.isStructural
                ? "var(--graph-grid, rgba(100,116,139,0.28))"
                : edge.isBroadcast
                  ? "var(--indigo, #3b4cca)"
                  : "var(--graph-edge, #181c28)";
              const stroke = isCurrent ? activeStroke : isSelectedEdge ? activeStroke : baseStroke;
              const strokeWidth = edge.isStructural
                ? 1.4
                : Math.min(5.2, 1.8 + Math.log2(edge.count + 1) * 1.15);

              return (
                <g key={edge.key} style={{ opacity: dimmed ? 0.18 : 1, transition: "opacity 0.2s ease" }}>
                  <path
                    id={`edge-path-${edge.key.replace(/[^a-zA-Z0-9_-]/g, "_")}`}
                    d={geom.d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isCurrent ? strokeWidth + 0.8 : strokeWidth}
                    strokeDasharray={edge.isBroadcast ? "6 4" : edge.isStructural ? "3 4" : undefined}
                    strokeLinecap="round"
                    filter={isCurrent ? "url(#dtFlowGlow)" : undefined}
                  />
                  {/* Terminal dot at target capsule boundary (signature Swarm look) */}
                  <circle
                    cx={geom.ex}
                    cy={geom.ey}
                    r={isCurrent ? 4.4 : edge.isStructural ? 2.5 : 3.5}
                    fill={stroke}
                  />
                  {/* Count pill on high-traffic edges */}
                  {edge.count > 1 && !edge.isStructural && (
                    <g transform={`translate(${geom.mx.toFixed(1)}, ${geom.my.toFixed(1)})`}>
                      <rect x={-11} y={-8} width={22} height={16} rx={8} fill="var(--graph-canvas, #ffffff)" stroke={stroke} strokeWidth={1.1} />
                      <text
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={9.5}
                        fontWeight={700}
                        fill={stroke}
                      >
                        {edge.count}
                      </text>
                    </g>
                  )}
                  {/* Animated glowing information packet on the active timeline step */}
                  {isCurrent && (
                    <circle r={4.8} fill={activeStroke} filter="url(#dtFlowGlow)">
                      <animateMotion dur="1.15s" repeatCount="indefinite" path={geom.d} />
                    </circle>
                  )}
                </g>
              );
            })}
          </g>

          {/* Nodes Layer (Swarm Capsule Style) */}
          <g>
            {visibleNodes.map((node) => {
              const p = getNodePos(node.id);
              const isSpeaker = currentEvent?.fromId === node.id;
              const isReceiver =
                currentEvent !== null &&
                (currentEvent.toIds.includes(node.id) || (currentEvent.isBroadcast && expandAll && currentEvent.fromId !== node.id));
              const hasParticipated = activeNodeIds.has(node.id);
              const isAlive = node.isCoordinator || node.status === "active" || isSpeaker || isReceiver;
              const isSelected = selectedNodeId === node.id;
              const bCount = broadcastCounts.get(node.id) ?? 0;
              const hasSelfNote = (selfNoteCounts.get(node.id) ?? 0) > 0;

              const accent =
                node.engine === "codex"
                  ? "var(--emerald, #047857)"
                  : node.engine === "human"
                    ? "var(--amber, #b45309)"
                    : "var(--indigo, #3b4cca)";
              const glyphCode = node.isCoordinator
                ? "CC"
                : node.engine === "codex"
                  ? "G"
                  : node.engine === "human"
                    ? "H"
                    : "S";

              const labelText = truncateLabel(node.label, 15);
              const pillW = Math.max(122, Math.min(176, labelText.length * 8.6 + 52));
              const pillH = 38;
              const x0 = -pillW / 2;
              const y0 = -pillH / 2;

              const statusDotColor =
                node.status === "active"
                  ? "#10b981"
                  : node.status === "failed"
                    ? "#e11d48"
                    : node.status === "done"
                      ? "#94a3b8"
                      : "#6366f1";

              const opacity = !hasParticipated && !node.isCoordinator && node.status !== "active" ? 0.42 : 1;

              return (
                <g
                  key={node.id}
                  transform={`translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`}
                  style={{ cursor: dragging?.id === node.id ? "grabbing" : "pointer", opacity, transition: "opacity 0.2s ease" }}
                  onPointerDown={(e) => handlePointerDown(e, node.id)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                  }}
                >
                  {/* Self-note / unmentioned halo */}
                  {hasSelfNote && (
                    <rect
                      x={x0 - 5}
                      y={y0 - 5}
                      width={pillW + 10}
                      height={pillH + 10}
                      rx={24}
                      fill="none"
                      stroke="rgba(100,116,139,0.45)"
                      strokeWidth={1.2}
                      strokeDasharray="3 3"
                    />
                  )}

                  {/* Active speaker / selected glow ring */}
                  {(isSpeaker || isReceiver || isSelected) && (
                    <rect
                      x={x0 - 4}
                      y={y0 - 4}
                      width={pillW + 8}
                      height={pillH + 8}
                      rx={23}
                      fill="none"
                      stroke={accent}
                      strokeOpacity={isSpeaker ? 0.55 : 0.35}
                      strokeWidth={isSpeaker ? 2.5 : 1.8}
                      filter={isSpeaker ? "url(#dtFlowGlow)" : undefined}
                    />
                  )}

                  {/* Main Capsule */}
                  <rect
                    x={x0}
                    y={y0}
                    width={pillW}
                    height={pillH}
                    rx={19}
                    fill={
                      isSpeaker
                        ? node.engine === "codex"
                          ? "var(--graph-node-active-b, #ecfdf5)"
                          : "var(--graph-node-active-a, #eef2ff)"
                        : "var(--graph-node-bg, #f8fafc)"
                    }
                    stroke={isSelected || isSpeaker ? accent : isAlive ? "var(--graph-node-stroke, #1e293b)" : "var(--graph-node-muted, #64748b)"}
                    strokeWidth={isSelected || isSpeaker || node.isCoordinator ? 2 : 1.5}
                    strokeDasharray={isAlive ? undefined : "3.5 3"}
                  />

                  {/* Crisp Monochrome Vector Monogram + Status Dot (zero OS emoji fuzziness) */}
                  <circle
                    cx={x0 + 19}
                    cy={0}
                    r={10.5}
                    fill={accent}
                    fillOpacity={isAlive ? 0.16 : 0.08}
                    stroke={accent}
                    strokeOpacity={isAlive ? 0.65 : 0.3}
                    strokeWidth={1.1}
                  />
                  <text
                    x={x0 + 19}
                    y={0.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={glyphCode.length > 1 ? 7.8 : 9.2}
                    fontWeight={750}
                    letterSpacing="-0.02em"
                    fill={accent}
                  >
                    {glyphCode}
                  </text>
                  <circle
                    cx={x0 + 27.5}
                    cy={y0 + 10.5}
                    r={3.2}
                    fill={statusDotColor}
                    stroke="var(--graph-canvas, #ffffff)"
                    strokeWidth={1.2}
                  />

                  {/* Node Label */}
                  <text
                    x={x0 + 36}
                    y={node.model ? -3 : 1}
                    dominantBaseline="central"
                    fontSize={12.2}
                    fontWeight={node.isCoordinator || isSpeaker ? 700 : 600}
                    fill={isAlive ? "var(--text, #0f172a)" : "var(--graph-node-muted, #64748b)"}
                    textDecoration={!isAlive && node.status === "done" ? "line-through" : undefined}
                  >
                    {labelText}
                  </text>

                  {/* Tiny model/engine sublabel inside capsule when present */}
                  {node.model && (
                    <text
                      x={x0 + 36}
                      y={10.5}
                      dominantBaseline="central"
                      fontSize={9.2}
                      fontWeight={550}
                      fill={accent}
                    >
                      {truncateLabel(node.model, 16)}
                    </text>
                  )}

                  {/* @all N broadcast badge on top-right of capsule */}
                  {bCount > 0 && (
                    <g transform={`translate(${pillW / 2 - 8}, ${y0 - 2})`}>
                      <rect x={-18} y={-8} width={40} height={16} rx={8} fill="var(--graph-node-active-a, #eef2ff)" stroke="var(--indigo, #3b4cca)" strokeWidth={1} />
                      <text textAnchor="middle" x={2} dominantBaseline="central" fontSize={9.2} fontWeight={700} fill="var(--indigo, #3b4cca)">
                        @all {bCount}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {/* Legend Footer (matching Swarm's clean legend) */}
        <div className="flow-legend">
          <span><strong style={{ color: "var(--graph-edge)" }}>——●</strong> 直接通信 / 派发（粗细表示次数）</span>
          <span><strong style={{ color: "var(--indigo)" }}>- - ●</strong> 通过 @all 广播（开启“展开 @all”时绘制）</span>
          <span><strong style={{ color: "var(--text-faint)" }}>◌</strong> 虚线胶囊：已完成 / 非活跃</span>
          <span className="pill xs todo">@all N</span>
          <span className="muted">CC 主控 · S Swarm · G GPT · H 人工 · 可拖拽微调</span>
        </div>
      </div>

      {/* Active Step Inspector OR Selected Node Inspector */}
      {selectedNode ? (
        <div className="card" style={{ padding: "12px 14px", gap: 8 }}>
          <div className="row-between">
            <div className="row" style={{ gap: 8 }}>
              <span className={`pill ${selectedNode.engine === "codex" ? "done" : "running"}`}>
                {selectedNode.engine === "codex" ? "GPT" : selectedNode.engine === "human" ? "Human" : "Gemini"}
              </span>
              <strong style={{ fontSize: 13 }}>{selectedNode.label}</strong>
              <span className="muted" style={{ fontSize: 11.5 }}>{selectedNode.role}</span>
              {selectedNode.model && <span className="pill todo">{selectedNode.model}</span>}
            </div>
            <button type="button" className="btn sm ghost" onClick={() => setSelectedNodeId(null)}>
              关闭节点筛选
            </button>
          </div>
          {selectedNode.taskIds.length > 0 && (
            <div className="row" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 11.5 }}>关联任务：</span>
              {selectedNode.taskIds.map((tid) => (
                <span key={tid} className="pill todo">{tid}</span>
              ))}
            </div>
          )}
          {selectedNode.ownedPaths.length > 0 && (
            <div className="row" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 11.5 }}>持有文件锁：</span>
              {selectedNode.ownedPaths.map((fp) => (
                <span key={fp} className="pill awaiting_human">{fp}</span>
              ))}
            </div>
          )}
          <div className="list" style={{ gap: 6, maxHeight: 210, overflowY: "auto" }}>
            {nodeHistory.length === 0 ? (
              <div className="muted" style={{ fontSize: 12 }}>该节点暂无通信记录。</div>
            ) : (
              nodeHistory.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  className="flow-event-row"
                  onClick={() => {
                    setIsPlaying(false);
                    setIsLive(ev.index === events.length - 1);
                    setStepIdx(ev.index);
                  }}
                >
                  <div className="row-between" style={{ width: "100%" }}>
                    <span style={{ fontWeight: 600, fontSize: 11.5 }}>
                      #{ev.index + 1} · {nodeLabelOf(ev.fromId)} → {ev.isBroadcast ? "@all 全体" : ev.toIds.map(nodeLabelOf).join(", ") || "自我记录"}
                    </span>
                    <span className="pill todo" style={{ fontSize: 10 }}>{ev.label}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, textAlign: "left" }}>{ev.summary}</div>
                </button>
              ))
            )}
          </div>
        </div>
      ) : currentEvent ? (
        <div className="card" style={{ padding: "12px 14px", gap: 8 }}>
          <div className="row-between">
            <div className="row" style={{ gap: 6 }}>
              <span className="pill running">#{currentEvent.index + 1}</span>
              <span className="pill todo">{currentEvent.label}</span>
              <strong style={{ fontSize: 12.5 }}>
                {nodeLabelOf(currentEvent.fromId)} →{" "}
                {currentEvent.isBroadcast
                  ? "@all 全体广播"
                  : currentEvent.toIds.length > 0
                    ? currentEvent.toIds.map(nodeLabelOf).join("、")
                    : "进度动态"}
              </strong>
              {currentEvent.taskId && <span className="pill in_review">{currentEvent.taskId}</span>}
            </div>
            <span className="muted" style={{ fontSize: 11 }}>
              {formatShortTime(currentEvent.timestampMs)} ({formatDelta(currentEvent.timestampMs - firstTs)})
            </span>
          </div>
          <div className="flow-event-body">{currentEvent.fullText}</div>
          {currentEvent.artifacts.length > 0 && (
            <div className="row" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 11 }}>关联产物：</span>
              {currentEvent.artifacts.map((art) => (
                <button
                  key={art}
                  type="button"
                  className="btn xs ghost"
                  onClick={() => onPreviewArtifact?.(art)}
                >
                  <UiIconEye size={11} /> {art.split("/").pop()}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
