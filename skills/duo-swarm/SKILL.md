---
name: duo-swarm
description: >-
  Bridge Antigravity's native /swarm (Multi-Gemini workers on a shared message
  board) with Duo-Team (Multi-GPT Codex CLI subagents, shared ledger, file locks,
  and embedded visual workbench) for true Multi-Gemini × Multi-GPT collaboration.
  Activate whenever the user runs /swarm alongside Duo-Team or asks multiple
  Gemini Swarm workers and GPT/Codex subagents to collaborate on the same project.
---

# Duo-Team × Antigravity Swarm (Multi-Gemini × Multi-GPT 混合蜂群协作)

You can combine **Antigravity's native `/swarm`** (multiple Gemini workers coordinating on the Swarm board) with **Duo-Team (`duo-team_bridge`)** (multiple GPT/Codex subagents via local `codex app-server`) into ONE unified **Multi-Gemini × Multi-GPT** team with shared memory, strict file write locks, and real-time bidirectional relay.

> **Important**: Only call the native `swarm` tool when the user explicitly invoked `/swarm` or the conversation already has an active Swarm. Outside `/swarm`, use Duo-Team's normal orchestration (`duo-orchestrate`) with `invoke_subagent` + `codex_spawn_batch`.

## Architecture & Roles

1. **Single Source of Truth (`ledger.sqlite` + `memory.md`)**:
   - Every Gemini Swarm worker and GPT Codex subagent shares the same isolated project ledger (`team_project_init` → always pass explicit `project` ID!).
2. **Who Dispatches GPT? (Prevent Quota Storms)**:
   - Only the **Swarm Coordinator** (or a designated `gpt-dispatcher` worker) should bulk-spawn Codex threads via `codex_spawn_batch` / `team_auto_dispatch` so multiple Gemini workers do not race and exhaust ChatGPT rate limits.
   - Any Gemini Swarm worker may send targeted follow-ups, questions, or review challenges to an existing GPT thread via `team_swarm_relay(action="to_gpt", ...)`.
3. **Zero Cross-Model File Collisions (`claim_files` + Git Worktrees)**:
   - Before editing shared files in the main workspace, Gemini Swarm workers MUST claim paths via `team_swarm_sync(action="claim_files", memberName="<your-roster-name>", paths=[...])` (or work in `workspace:"share"`).
   - If another Gemini worker or GPT subagent already holds a write lock on those files, Duo-Team immediately reports the exact conflict owner. Release locks via `release_files` when done.

## Step-by-Step Hybrid Swarm Protocol

### Step 1: Coordinator Initializes Project & Registers Swarm
1. Call `team_project_init(rootPath=..., name=..., forceNew=true)` (if starting a brand-new topic in an existing folder) and note `project.id`.
2. Call `team_swarm_sync`:
   - `action: "register"`
   - `project`: `<project.id>`
   - `title` / `goal`: Swarm goal
   - `planPath` (optional): `<appData>/brain/<coordinator-conv-id>/.system_generated/swarm/plan.json` so Duo-Team can mirror both Gemini Swarm and GPT Codex workers into the Swarm Overview!
   - `members`: list all Gemini Swarm workers (`name`, `engine: "gemini"`, `role`, `workspaceMode`, `focus`, `ownedPaths`).
3. Include the exact `project.id` in every Swarm worker's `brief` so every worker passes `project` explicitly.

### Step 2: Run Multi-Gemini + Multi-GPT in Parallel
- **Gemini Swarm Workers**:
  - Update their live status with `team_swarm_sync(action="update_member", ...)` and claim edited files via `claim_files`.
  - Send tasks, review challenges, or mid-flight steering to GPT subagents via `team_swarm_relay(action="to_gpt", project=..., fromMember="@<my-name>", threadId=..., prompt=...)`.
- **GPT Codex Subagents**:
  - Launched via `codex_spawn_batch` / `team_auto_dispatch` with `project` and `createWorktree: true` (for Git repos).
  - Their live reasoning steps, commands, viewed/generated images, and deliverables (`.pptx` / `.docx` / `.tex` / `.pdf` / `.png`) appear in the Duo-Team Workbench with built-in previews.

### Step 3: Pull GPT Results Back to the Swarm Message Board
- Periodically (or after `codex_wait`), call:
  `team_swarm_relay(action="to_swarm", project=..., mentionTarget="@coordinator")`
- Duo-Team returns a ready-to-post **Swarm Board Digest** summarizing each GPT thread's status, key findings, produced deliverables (PPT/Word/TeX/PDF/Images), and `Screenshot:` lines when visual artifacts exist.
- Post that digest directly to the Antigravity Swarm board so all Gemini Swarm workers immediately see GPT's progress and deliverables!
