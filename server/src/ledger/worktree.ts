import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { TaskRecord } from "./store.js";

export interface WorktreeStatusItem {
  path: string;
  branch: string;
  head: string;
  isMain: boolean;
  isDuoTeam: boolean;
  taskId: string | null;
  taskTitle: string | null;
  taskStatus: string | null;
  verifyPassed: boolean | null;
  commitsAhead: number;
  dirtyFiles: number;
  baseBranch: string;
}

export interface WorktreeDiffResult {
  worktreePath: string;
  branch: string;
  baseBranch: string;
  commitsAhead: number;
  dirtyFiles: number;
  diffStat: string;
  diff: string;
  truncated: boolean;
}

export interface WorktreeMergeResult {
  merged: boolean;
  branch: string;
  baseBranch: string;
  strategy: "no-ff" | "squash";
  message: string;
  conflicts: string[];
  commitHash: string | null;
}

export interface WorktreeCleanupResult {
  cleaned: boolean;
  worktreePath: string;
  branch: string;
  branchDeleted: boolean;
  message: string;
}

function runGit(cwd: string, args: string[]): { status: number; stdout: string; stderr: string } {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

export function isGitRepo(rootPath: string): boolean {
  return runGit(rootPath, ["rev-parse", "--is-inside-work-tree"]).status === 0;
}

export function getCurrentBranch(rootPath: string): string {
  const res = runGit(rootPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (res.status === 0 && res.stdout.trim() && res.stdout.trim() !== "HEAD") {
    return res.stdout.trim();
  }
  const fallback = runGit(rootPath, ["symbolic-ref", "--short", "HEAD"]);
  return fallback.status === 0 && fallback.stdout.trim() ? fallback.stdout.trim() : "main";
}

function parsePorcelainWorktrees(stdout: string): Array<{ path: string; head: string; branch: string }> {
  const items: Array<{ path: string; head: string; branch: string }> = [];
  const blocks = stdout.trim().split(/\n\n+/);
  for (const block of blocks) {
    if (!block.trim()) continue;
    let wtPath = "";
    let head = "";
    let branch = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("worktree ")) wtPath = line.slice("worktree ".length).trim();
      else if (line.startsWith("HEAD ")) head = line.slice("HEAD ".length).trim().slice(0, 10);
      else if (line.startsWith("branch ")) branch = line.slice("branch ".length).trim().replace(/^refs\/heads\//, "");
    }
    if (wtPath) items.push({ path: wtPath, head, branch });
  }
  return items;
}

function realOrResolve(p: string): string {
  try {
    return fs.existsSync(p) ? fs.realpathSync(p) : path.resolve(p);
  } catch {
    return path.resolve(p);
  }
}

export function listWorktreesStatus(rootPath: string, tasks: TaskRecord[]): {
  isGit: boolean;
  baseBranch: string;
  mainDirtyFiles: number;
  worktrees: WorktreeStatusItem[];
} {
  if (!isGitRepo(rootPath)) {
    return { isGit: false, baseBranch: "", mainDirtyFiles: 0, worktrees: [] };
  }
  const baseBranch = getCurrentBranch(rootPath);
  const mainStatus = runGit(rootPath, ["status", "--porcelain"]);
  const mainDirtyFiles = mainStatus.stdout
    .split("\n")
    .filter((l) => l.trim().length > 0 && !/\.duo-team(\/|$)/.test(l)).length;

  const listRes = runGit(rootPath, ["worktree", "list", "--porcelain"]);
  if (listRes.status !== 0) {
    return { isGit: true, baseBranch, mainDirtyFiles, worktrees: [] };
  }

  const realRoot = realOrResolve(rootPath);
  const taskByPath = new Map<string, TaskRecord>();
  const taskByBranch = new Map<string, TaskRecord>();
  for (const t of tasks) {
    if (t.worktreePath) taskByPath.set(realOrResolve(t.worktreePath), t);
    const safeId = t.id.replace(/[^A-Za-z0-9_-]/g, "_").toLowerCase();
    taskByBranch.set(`duo-team/${safeId}`, t);
  }

  const parsed = parsePorcelainWorktrees(listRes.stdout);
  const worktrees: WorktreeStatusItem[] = parsed.map((wt) => {
    const wtReal = realOrResolve(wt.path);
    const isMain = wtReal === realRoot;
    const linkedTask = taskByPath.get(wtReal) ?? (wt.branch ? taskByBranch.get(wt.branch) : undefined);
    const isDuoTeam = !isMain && (wt.branch.startsWith("duo-team/") || wtReal.includes(".duo-team") || Boolean(linkedTask));

    let commitsAhead = 0;
    if (!isMain && wt.branch) {
      const aheadRes = runGit(rootPath, ["rev-list", "--count", `${baseBranch}..${wt.branch}`]);
      if (aheadRes.status === 0) commitsAhead = Number(aheadRes.stdout.trim()) || 0;
    }

    let dirtyFiles = 0;
    if (fs.existsSync(wt.path)) {
      const st = runGit(wt.path, ["status", "--porcelain"]);
      dirtyFiles = st.stdout.split("\n").filter((l) => l.trim().length > 0).length;
    }

    return {
      path: wt.path,
      branch: wt.branch || "(detached)",
      head: wt.head,
      isMain,
      isDuoTeam,
      taskId: linkedTask?.id ?? null,
      taskTitle: linkedTask?.title ?? null,
      taskStatus: linkedTask?.status ?? null,
      verifyPassed: linkedTask?.lastVerify ? linkedTask.lastVerify.passed : null,
      commitsAhead,
      dirtyFiles,
      baseBranch,
    };
  });

  return { isGit: true, baseBranch, mainDirtyFiles, worktrees };
}

function resolveTargetWorktree(
  rootPath: string,
  tasks: TaskRecord[],
  ref: { taskId?: string; branch?: string; worktreePath?: string }
): WorktreeStatusItem {
  const status = listWorktreesStatus(rootPath, tasks);
  if (!status.isGit) {
    throw new Error("当前项目目录不是 Git 仓库。");
  }
  const match = status.worktrees.find((w) => {
    if (w.isMain) return false;
    if (ref.taskId && w.taskId === ref.taskId) return true;
    if (ref.branch && w.branch === ref.branch) return true;
    if (ref.worktreePath && realOrResolve(w.path) === realOrResolve(ref.worktreePath)) return true;
    return false;
  });
  if (!match) {
    throw new Error(`找不到目标 Worktree（taskId=${ref.taskId ?? ""}, branch=${ref.branch ?? ""}）`);
  }
  return match;
}

export function getWorktreeDiff(
  rootPath: string,
  tasks: TaskRecord[],
  ref: { taskId?: string; branch?: string; worktreePath?: string; maxBytes?: number }
): WorktreeDiffResult {
  const target = resolveTargetWorktree(rootPath, tasks, ref);
  const maxBytes = Math.min(Math.max(ref.maxBytes ?? 16_000, 1024), 64_000);

  const statRes = runGit(rootPath, ["diff", "--stat", `${target.baseBranch}...${target.branch}`]);
  const diffRes = runGit(rootPath, ["diff", `${target.baseBranch}...${target.branch}`]);
  // Also include uncommitted changes inside the worktree if any
  let workingDiff = "";
  if (target.dirtyFiles > 0 && fs.existsSync(target.path)) {
    const wtDiff = runGit(target.path, ["diff"]);
    if (wtDiff.stdout.trim()) {
      workingDiff = `\n\n# --- Worktree 内尚未提交的改动 ---\n${wtDiff.stdout}`;
    }
  }

  const combined = `${diffRes.stdout}${workingDiff}`;
  const truncated = Buffer.byteLength(combined, "utf8") > maxBytes;
  const boundedDiff = truncated ? `${combined.slice(0, maxBytes)}\n\n... [Diff 已截断，仅展示前 ${maxBytes} 字符]` : combined;

  return {
    worktreePath: target.path,
    branch: target.branch,
    baseBranch: target.baseBranch,
    commitsAhead: target.commitsAhead,
    dirtyFiles: target.dirtyFiles,
    diffStat: statRes.stdout.trim() || "(分支间无已提交差异)",
    diff: boundedDiff.trim() || "(无文本 Diff)",
    truncated,
  };
}

export function mergeWorktree(
  rootPath: string,
  tasks: TaskRecord[],
  ref: { taskId?: string; branch?: string; worktreePath?: string; strategy?: "no-ff" | "squash"; message?: string }
): WorktreeMergeResult {
  const target = resolveTargetWorktree(rootPath, tasks, ref);
  const strategy = ref.strategy ?? "no-ff";

  // 1. Refuse to merge if the worktree itself has uncommitted files
  if (target.dirtyFiles > 0) {
    return {
      merged: false,
      branch: target.branch,
      baseBranch: target.baseBranch,
      strategy,
      message: `目标 Worktree (${target.branch}) 还有 ${target.dirtyFiles} 个未提交改动，请先在 Worktree 内提交后再合并。`,
      conflicts: [],
      commitHash: null,
    };
  }

  // 2. Refuse to merge if main working tree has uncommitted tracked changes (ignoring .duo-team/)
  const mainStatus = runGit(rootPath, ["status", "--porcelain"]);
  const dirtyLines = mainStatus.stdout
    .split("\n")
    .filter((l) => l.trim().length > 0 && !/\.duo-team(\/|$)/.test(l));
  if (dirtyLines.length > 0) {
    return {
      merged: false,
      branch: target.branch,
      baseBranch: target.baseBranch,
      strategy,
      message: `主工作区 (${target.baseBranch}) 存在 ${dirtyLines.length} 个未提交改动，为防覆盖已阻止合并，请先 commit 或 stash。`,
      conflicts: [],
      commitHash: null,
    };
  }

  if (target.commitsAhead === 0) {
    return {
      merged: true,
      branch: target.branch,
      baseBranch: target.baseBranch,
      strategy,
      message: `分支 ${target.branch} 已与 ${target.baseBranch} 同步，无需新增合并提交。`,
      conflicts: [],
      commitHash: runGit(rootPath, ["rev-parse", "--short", "HEAD"]).stdout.trim() || null,
    };
  }

  const commitMsg = ref.message?.trim() || `Merge ${target.branch} (${target.taskId ?? "duo-team"}) into ${target.baseBranch}`;
  const mergeArgs =
    strategy === "squash"
      ? ["merge", "--squash", target.branch]
      : ["merge", "--no-ff", "-m", commitMsg, target.branch];

  const mergeRes = runGit(rootPath, mergeArgs);
  if (mergeRes.status !== 0) {
    // Detect conflict files & cleanly abort so main repo is NEVER left half-merged!
    const unmerged = runGit(rootPath, ["diff", "--name-only", "--diff-filter=U"]);
    const conflicts = unmerged.stdout
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (strategy === "squash") {
      runGit(rootPath, ["reset", "--hard", "HEAD"]);
    } else {
      runGit(rootPath, ["merge", "--abort"]);
    }
    return {
      merged: false,
      branch: target.branch,
      baseBranch: target.baseBranch,
      strategy,
      message:
        conflicts.length > 0
          ? `检测到合并冲突（${conflicts.length} 个文件），已自动执行回滚（git merge --abort）保护主分支！冲突文件：${conflicts.join("、")}`
          : `合并失败并已回滚：${(mergeRes.stderr || mergeRes.stdout).trim().slice(0, 400)}`,
      conflicts,
      commitHash: null,
    };
  }

  if (strategy === "squash") {
    const commitRes = runGit(rootPath, ["commit", "-m", commitMsg]);
    if (commitRes.status !== 0) {
      runGit(rootPath, ["reset", "--hard", "HEAD"]);
      return {
        merged: false,
        branch: target.branch,
        baseBranch: target.baseBranch,
        strategy,
        message: `Squash 提交失败并已回滚：${(commitRes.stderr || commitRes.stdout).trim().slice(0, 400)}`,
        conflicts: [],
        commitHash: null,
      };
    }
  }

  const hash = runGit(rootPath, ["rev-parse", "--short", "HEAD"]).stdout.trim() || null;
  return {
    merged: true,
    branch: target.branch,
    baseBranch: target.baseBranch,
    strategy,
    message: `已将 ${target.branch} 安全合入 ${target.baseBranch}（策略：${strategy}，提交 ${hash ?? "OK"}）。`,
    conflicts: [],
    commitHash: hash,
  };
}

export function cleanupWorktree(
  rootPath: string,
  tasks: TaskRecord[],
  ref: { taskId?: string; branch?: string; worktreePath?: string; deleteBranch?: boolean; force?: boolean }
): WorktreeCleanupResult {
  const target = resolveTargetWorktree(rootPath, tasks, ref);
  if (!target.isDuoTeam) {
    throw new Error(`安全保护：仅允许清理 Duo-Team 创建的任务 Worktree，拒绝移除 ${target.path}`);
  }
  const removeArgs = ["worktree", "remove"];
  if (ref.force) removeArgs.push("--force");
  removeArgs.push(target.path);

  const rmRes = runGit(rootPath, removeArgs);
  if (rmRes.status !== 0) {
    return {
      cleaned: false,
      worktreePath: target.path,
      branch: target.branch,
      branchDeleted: false,
      message: `移除 Worktree 失败（如有未提交改动可开启 force）：${(rmRes.stderr || rmRes.stdout).trim().slice(0, 400)}`,
    };
  }
  runGit(rootPath, ["worktree", "prune"]);

  let branchDeleted = false;
  if (ref.deleteBranch !== false && target.branch.startsWith("duo-team/")) {
    const delFlag = ref.force ? "-D" : "-d";
    const brRes = runGit(rootPath, ["branch", delFlag, target.branch]);
    branchDeleted = brRes.status === 0;
  }

  return {
    cleaned: true,
    worktreePath: target.path,
    branch: target.branch,
    branchDeleted,
    message: `已清理 Worktree ${target.path}${branchDeleted ? ` 并删除分支 ${target.branch}` : ""}。`,
  };
}
