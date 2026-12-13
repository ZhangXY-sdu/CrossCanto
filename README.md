<p align="center">
  <img src="assets/logo.svg" width="104" height="104" alt="CrossCanto Logo" />
</p>

<h1 align="center">CrossCanto · 交鸣</h1>

<p align="center">
  <strong>Different minds. Better outcomes.</strong><br/>
  The open-source, subscription-native multi-agent workbench for research and engineering.<br/>
  <em>和而不同，协作求真。</em> <sub>(formerly Duo-Team · 100% backward-compatible)</sub>
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-0.10.0-3b4cca?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/Extra%20API%20Cost-%240-047857?style=flat-square" alt="Zero Extra API Cost" />
  <img src="https://img.shields.io/badge/Tests-34%20Passing%20(8--Class%20Chaos)-047857?style=flat-square" alt="34 Tests Passing" />
  <img src="https://img.shields.io/badge/Multi--Agent-Gemini%20Swarm%20%C3%97%20GPT%20Codex-3b4cca?style=flat-square" alt="Hybrid Swarm" />
  <img src="https://img.shields.io/badge/MCP%20Tools-36%20Ready-0284c7?style=flat-square" alt="36 MCP Tools" />
  <img src="https://img.shields.io/badge/Node-%3E%3D22.5%20(node%3Asqlite)-339933?style=flat-square" alt="Node 22.5+" />
  <img src="https://img.shields.io/badge/License-MIT-b45309?style=flat-square" alt="MIT License" />
</p>

> **Why CrossCanto (交鸣)?**
> *Cross* (counterpoint, cross-examination, independent verification) + *Canto* (polyphonic voices composing a shared work). Multi-agent intelligence shines not when models flatter each other, but when independent minds preserve their differences — turning disagreement, blind research, and sandboxed verification into rigorously verified research and software.
>
> *(Rebranded from `Duo-Team` to `CrossCanto` in `v0.8.0` while preserving 100% backward compatibility with existing `.duo-team/` project ledgers and MCP tool IDs.)*

---

## Table of Contents

1. [One-Prompt AI Installation (Easiest Way!)](#1-one-prompt-ai-installation-easiest-way)
2. [Highlights & Core Capabilities (v0.7.0 — Reliability, Benchmarks & Dogfooding)](#2-highlights--core-capabilities-v070--reliability-benchmarks--dogfooding)
3. [Design Philosophy, Compliance & Multi-Tier Subscription Matrix](#3-design-philosophy-compliance--multi-tier-subscription-matrix)
4. [Technical Architecture & Engineering Roadmap](#4-technical-architecture--engineering-roadmap)
5. [The 6 Collaboration Modes — Comparison & Ready-to-Use Prompts](#5-the-6-collaboration-modes--comparison--ready-to-use-prompts)
6. [Complete Usage Guide (Workbench Tabs / Swarm Bridge / Built-In Previewer / Isolation / Custom Workflows)](#6-complete-usage-guide-workbench-tabs--swarm-bridge--built-in-previewer--isolation--custom-workflows)
7. [Real-World Playbooks (Research / Engineering / Slides & Visual Inspection)](#7-real-world-playbooks-research--engineering--slides--visual-inspection)
8. [Custom Workflow JSON Schema](#8-custom-workflow-json-schema)
9. [Complete Reference of All 35 MCP Tools](#9-complete-reference-of-all-35-mcp-tools)
10. [Project Layout, Testing, Security & FAQ](#10-project-layout-testing-security--faq)

---

## 1. One-Prompt AI Installation (Easiest Way!)

### Prerequisites
1. **Antigravity** signed into your **Google AI** account (Free / Pro / Ultra / Workspace).
2. **OpenAI Codex CLI** installed and logged into your **ChatGPT** subscription (Go / Plus / Pro / Team / Edu / Enterprise — verify via `codex login status`).
3. **Node.js `>= 22.5.0`** (uses built-in `node:sqlite`, zero native C++ compilation).

### Option A: Paste One Prompt into Antigravity (Fully Automated)

Copy and send this single prompt to Antigravity — it will verify your environment, clone the repository, build server + UI, mount the plugin, and open the workbench for you:

```text
Please install and set up the CrossCanto (交鸣, formerly Duo-Team) plugin from https://github.com/ZhangXY-sdu/duo-team.git:
1. Check that Node.js >= 22.5.0 and OpenAI Codex CLI are installed and logged in (node -v && codex --version && codex login status); if anything is missing, tell me how to install it.
2. Clone the repo into a clean folder (e.g. ~/Documents/crosscanto) and run ./install.sh to build and mount it into Antigravity.
3. Verify the plugin is ready and open the CrossCanto Visual Workbench for me!
```

### Option B: Manual 3-Command Terminal Install

```bash
git clone https://github.com/ZhangXY-sdu/duo-team.git
cd duo-team
./install.sh
```

Refresh plugins in **Antigravity → Plugins Manager** (or restart Antigravity once) and all **35 MCP tools** + the embedded workbench will be live.

---

## 2. Highlights & Core Capabilities (v0.7.0 — Reliability, Benchmarks & Dogfooding)

- **∞ GPT-6.3-Astra + `persistent` Long-Horizon Marathon Scheduler (v0.10.0)**: Native support for Codex CLI `0.177.3+`, `gpt-6.3-astra`, and multi-hour/24h+ `persistent` reasoning — featuring **DAG fan-out priority ordering + fast-lane slot reservation** (preventing marathon runs from starving reviews/short tasks), **6–72h rolling heartbeat task lease renewal**, **12h overnight approval timeout**, **effort- and `clock.sleep`-aware stall watchdog**, **auto-async non-blocking spawn**, and live `sleep` / `contextCompaction` / `tokenUsage` / `patchUpdated` telemetry.
- **🔥 Crash Recovery Kernel & 8-Class Chaos Fault-Injection Suite (v0.7.0 Reliability Release)**: Shifts from feature-driven to reliability-driven engineering — `claim_token`-guarded atomic thread binding & failure recovery, `serverInstanceId` MCP cold-start orphan reconciliation (protecting live in-flight spawns), instant `429`/0%-quota circuit breaker bypassing the 60s status cache, and approval-timeout watchdogs. Battle-tested across **8 fault classes** (real `SIGKILL` crashes, stale-event replay races, live `StdioClientTransport` cold restarts, RPC timeouts, 0% quota & 429 bursts, dual `worker_threads` SQLite write contention, dirty-main/Git merge conflict auto-abort, approval timeout & crash-while-waiting) — **27/27 tests green with zero flake**.
- **🧪 Public Reproducible 4-Domain Benchmark & Real Dogfooding Case Study**:
  - 📊 **[Live Benchmark Scorecard (`benchmarks/RESULTS.md`)](./benchmarks/RESULTS.md)** (deterministic zero-LLM-judge scorer, [reproduction guide](./benchmarks/README.md)): Across 12 live isolated runs spanning Research, Concurrency Engineering, Data→PPTX, and a 5-file Cross-Discipline Adversarial Audit (18 verified defects), Single-Gemini caught **13/18 (72.2%)**, Single-GPT caught **15/18 (83.3%)**, and **Duo-Team caught 18/18 (100%, +16.7 to +27.8 pp lift)** while pruning 5 speculative overclaims — while honestly reporting that compact tasks saturate at 100/100 for single models.
  - 🏗️ **[Building Duo-Team with Duo-Team (`docs/case-study-dogfooding.md`)](./docs/case-study-dogfooding.md)**: Full trace of `v0.7.0` built by Duo-Team itself — Codex read-only review caught **4 subtle race conditions** in Gemini's plan in 63s; Gemini's independent CR caught **2 edge bugs** in Codex's `xhigh` patch; live `turn/steer` unstuck a stalled thread in 15s; entire production sprint + 8 live benchmark threads consumed only **`+1%` weekly ChatGPT Pro quota (`$0` extra API cost)**.
- **🛡️ VerifyGuard Sandboxed Verification (P0 Security)**: Replaces raw `shell: true` execution with 3-tier command risk classification (`safe_direct` with `shell: false` argv spawning / `requires_approval` paused for 1-click once or project-whitelist UI approval / `blocked` hard-denying `sudo`, `rm -rf`, `$(...)`, `curl|sh`, `git push`), strips 13 secret env vars, and applies macOS `/usr/bin/sandbox-exec` Seatbelt confinement (no network, no `~/.ssh` or `~/.codex` reads, workspace-only writes).
- **⚛️ Atomic Task Claiming, Lease Overlap File Locks & Event-Driven Swarm Wakeup**: `team_auto_dispatch` claims ready tasks atomically inside SQLite `BEGIN IMMEDIATE` with `claim_token`, optimistic `version`, and clean rollback on spawn error (stress-tested 5-way concurrent with zero duplicates). Cross-model file locks enforce canonical paths, **bidirectional directory ↔ subfile overlap detection**, 15-min TTL expiration + `renew_locks` heartbeat. `team_swarm_relay(to_swarm)` adds reactive `waitForEvent: true` wakeup + unread queue consumption, while `plan.json` sync is strictly confined to Antigravity's official brain directory.
- **🔬 AI Research Experiment, Regression & Citation Provenance Ledger (`team_research_log` + UI)**: Purpose-built for empirical papers and scientific research — log hypotheses, methods (DID/IV/RDD/TWFE/ML), datasets, sample sizes, metrics, verdicts, clickable artifacts, and **citation verification statuses (`verified` / `unverified` / `suspicious` + DOI/evidence notes)**, generate side-by-side Markdown comparison tables, and export reproducible audit reports.
- **🌿 Git Worktree Diff Reviewer & Conflict-Safe Merge Wizard (`team_worktree_manage` + UI)**: Inspect parallel agent worktrees, review bounded unified diffs inline, safely merge via `--no-ff` or `--squash` with **automatic `git merge --abort` rollback on conflicts** (listing exact conflicting files), and clean up worktrees + branches in 1 click.
- **$0 Extra API Cost · Official Protocols Only**: Antigravity stays the human-initiated interactive host while `codex app-server --listen stdio://` explicitly strips `OPENAI_API_KEY` and `CODEX_API_KEY`.
- **True Multi-Gemini × Multi-GPT Hybrid Swarm Bridge + Codex Rich Trace + Multi-Format Previewer**: Real-time `reasoning`, `commandExecution`, `fileChange` diffs, `imageView`, and built-in secure previewing for **Images, PPTX, DOCX, PDF, LaTeX, and CSV/XLSX**.
- **🕸️ Swarm-Style Interactive Flow Graph + Project Management Center (`v0.7.1`)**:
  - **Interactive Relationship & Flow Graph Tab**: Timeline playback/stepping (`0.5×–4×`, even vs. real-time pacing, Live mode), **Hive** topology vs. **Mentions** flow modes, Hide Inactive & Expand `@all` switches, frequency-weighted curved edges with animated information packets, draggable capsules, click-to-inspect history, and 1-click **PNG/SVG** export.
  - **Project Management Center (`team_project_manage` + Header `⚙️ Manage` Modal)**: Inspect per-project stats, rename, safely delete projects (optional `.duo-team` ledger purge that never touches user code and guards running threads & sibling ledgers), and **losslessly merge two projects in one SQLite transaction** (auto-remapping colliding task IDs & dependencies, deduplicating memory + FTS5 sync, migrating live bridge threads).
  - **Smart Same-Folder Reuse & Click-to-Expand DAG**: Same-folder collaboration stages automatically reuse the existing project & shared memory; narrow-pane DAG cards wrap cleanly and expand inline on click.

---

## 3. Design Philosophy, Compliance & Multi-Tier Subscription Matrix

| Subscription Pairing | Rec. Codex Concurrency | Adaptive Effort Ceiling | Low-Quota Alert | Optimal Delegation Strategy |
| :--- | :---: | :---: | :---: | :--- |
| **Google AI Ultra × ChatGPT Pro / Enterprise** | `4 ~ 6` | `max` | `15%` | **Full-Throttle Dual Flagship**: High concurrency on both sides for Hybrid Swarm, Autonomous Team, Blind Research & Debate |
| **Google AI Ultra × ChatGPT Plus** | `2` | `high` | `25%` | **Gemini-Heavy + Precision GPT**: Offload 70% exploration/synthesis/parallel checks to Gemini Ultra; reserve Codex Plus for core coding & critical review |
| **Google AI Pro × ChatGPT Pro** | `4` | `max` | `15%` | **GPT Heavy-Lift + Gemini Lead**: Delegate heavy coding, econometrics, and self-healing loops to Codex Pro while Gemini leads planning & verification |
| **Google AI Pro × ChatGPT Plus** | `2` | `high` | `25%` | **Quota-Smart Balanced**: Enable adaptive routing so light tasks drop to `low/medium` while critical path tasks use `high` |
| **Google AI Pro × ChatGPT Team / Edu** | `3` | `xhigh` | `20%` | **Balanced Team / Lab**: 50/50 comparative-advantage split for Co-Creation and Custom Workflow presets |
| **Google AI Free × ChatGPT Pro** | `4` | `max` | `15%` | **Codex Primary Engine**: Keep Antigravity focused on lightweight coordination and approvals while Codex Pro handles bulk execution |

---

## 4. Technical Architecture & Engineering Roadmap

```mermaid
flowchart TB
    User["👤 User (Full Control · Live Steering & Built-In Previews)"]

    subgraph AGY["Google Antigravity Host (Google AI Free / Pro / Ultra / Workspace)"]
        Gemini["🧠 Gemini Lead + /swarm Multi-Gemini Workers"]
        UI["🎨 Duo-Team Embedded MCP App Workbench (v0.7.0)\n(React 19 Single-File · Expandable DAG · Research Ledger · Worktree Merge · Preview)"]
    end

    subgraph Server["Duo-Team MCP Server (Node >= 22.5 · 35 Tools)"]
        SwarmBridge["🐝 Hybrid Swarm Bridge\n(team_swarm_sync / team_swarm_relay / Atomic File Locks)"]
        Scheduler["⚡ Intelligent DAG Scheduler & Async Self-Heal\n(Cycle Check / Kahn Waves / Critical Path / Slot Limiter)"]
        Previewer["👁️ Multi-Format Secure Previewer\n(Image / PPTX / DOCX / PDF / LaTeX / CSV · Traversal & Zip Guards)"]
        Ledger["📚 Strictly Isolated Ledger (node:sqlite WAL + FTS5)\n(Multi-Project Same-Folder / Transactions / Revision Counter)"]
        Bridge["🔌 Codex App-Server Multiplexer\n(JSON-RPC 2.0 · connGen Guard · Cold/Hot Step Trace)"]
        Updater["🔄 Lock-Free Async CLI Updater\n(Sync Lock / 5-min Timeout / Semver Compare / Reconnect)"]
    end

    subgraph Codex["Local OpenAI Codex CLI (Any ChatGPT Subscription Tier)"]
        T1["🤖 GPT Subagent #1 (Thread / Worktree)"]
        T2["🤖 GPT Subagent #2 (imageView / Output Stream / Diff)"]
        TN["🤖 GPT Subagent #N (Live Steer / Approvals / Resume)"]
    end

    User <--> Gemini
    User <--> UI
    Gemini <-->|35 MCP Tools| Server
    UI <-->|MCP App + knownRevision| Server
    SwarmBridge --> Ledger
    SwarmBridge --> Bridge
    Scheduler --> Ledger
    Scheduler --> Bridge
    Bridge <-->|codex app-server stdio://| T1 & T2 & TN
```

---

## 5. The 6 Collaboration Modes — Comparison & Ready-to-Use Prompts

| Mode ID | Name | Summary | Parallelism | First-Round Isolation | Best-Fit Scenarios |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `plan_execute` | **Plan & Execute** (Free Role Swap) | Plan DAG → cross-model critique gate → parallel execution & self-healing verify; freely swap Gemini vs. Codex as Lead Architect | Wave-parallel by DAG | Mandatory Plan Challenge Gate | Feature builds, refactors, strict empirical replication |
| `co_create` | **Co-Creation** | Split by comparative advantage (Gemini: search/framing/writing; Codex: heavy code/stats/tests) with shared notes & milestone reviews | Mixed Gemini + Codex | Cross-model milestone review | Academic papers, technical specs, full-stack + docs |
| `parallel_research` | **Blind Parallel Research** | Freeze the brief, launch Gemini & Codex independently with zero first-round anchoring, then compare side-by-side & synthesize | True dual-branch concurrency | **Strict first-round blindness** | High-stakes architecture choices, tough root-cause bugs |
| `debate` | **Structured Debate** | Blind Round 1 Pro/Con openings → stateful Round 2..N cross-examination on the same thread → evidence-ranked verdict | Concurrent R1 + stateful R2..N | Blind Round 1 | Trade-off analysis, stress-testing hypotheses, mock Referee #2 |
| `autonomous_team` | **Autonomous Team** | Auto-wave DAG dispatch with Git Worktrees, async self-healing rework loops, escalating only for true human judgment | Multi-wave max concurrency | Automated verify + cross review | End-to-end projects (pairs great with `/goal` or `/swarm`) |
| `custom` | **Custom Workflow** | Visual or JSON reusable SOP templates defining stages, owners, dependencies & verifiers, instantiated in 1 click | Automatic from preset `stages` | Custom per-stage reviewer & scripts | Lab econometrics pipelines, team TDD sprints, repeatable SOPs |

---

## 6. Complete Usage Guide (Workbench Tabs / Swarm Bridge / Built-In Previewer / Isolation / Custom Workflows)

Say **"Open Duo-Team Workbench"** in Antigravity to launch the embedded side pane:

1. **Models & Strategy Tab**: Configure GPT model, dynamic reasoning effort, forced lock vs. adaptive routing, per-role routing (`planner` / `executor` / `reviewer`), Google × ChatGPT subscription tier selector + **1-Click Optimize**, background Codex CLI updater, and **6-Mode Feature Showcase Cards**.
2. **Intelligent DAG Board Tab**: Active mode summary banner, **Visual Custom Workflow Builder** (3 starter templates + clickable dependency chips, no manual JSON needed), plain-language **Execution Flow Diagram** (Wave 1 → Wave 2 with wrapped titles, click-to-expand inline details & Expand/Collapse All), 1-click wave dispatch, async `self_heal`, and artifact **👁️ Preview** buttons.
3. **GPT Squad Tab (Hybrid Swarm + Detailed Codex Trace)**:
   - Running & pending-approval threads always pinned to the top (newest first), with completed threads auto-collapsed;
   - **Multi-Gemini × Multi-GPT Swarm Card** showing registered Gemini Swarm workers, active cross-model file write locks, recent relays, and a **Sync to Gemini Swarm** digest button;
   - Every GPT thread displays **🖼️ Viewed Images (`imageView`)**, **📦 Produced Deliverables** (`.pptx`/`.docx`/`.pdf`/`.tex`/`.png`/`.xlsx`/`.csv` with 1-click preview), and an expandable **Step-by-Step Execution Timeline** (reasoning, command stdout/stderr, unified diffs), plus Enter-to-send live **Steer**, project-scoped **Broadcast**, inline approvals, and historical **Resume**.
4. **Feed & Debate Tab**: Newest-first cross-model timeline (toggleable to chronological) with automatic side-by-side comparison mode for Blind Research & Debate.
5. **Files & Notes Tab**: Plain-language **Project Files & Must-Read Context** (visual file-type summary + **Recent Deliverables Quick-Preview Strip** + 1-click file preview & Must-Read pinning) paired with **Shared Team Notes** (`Decision` / `Pitfall` / `Fact` / `Convention`, FTS5 searchable, auto-synced to `memory.md`).
6. **Smart Same-Folder Reuse & Opt-In Multi-Topic Isolation**: Working across multiple stages in the same folder automatically reuses your existing project and shared notes so context is never lost. When you deliberately want a separate topic in the same directory (e.g. `Contest PPT` vs. `Empirical Paper`), click **`+ New Project`**, enable **Isolated Ledger** (`forceNew: true`), and create — stored cleanly in `.duo-team/projects/<id>/` with 100% isolated tasks, GPT threads, broadcasts, and notes.

---

## 7. Real-World Playbooks (Research / Engineering / Slides & Visual Inspection)

- **Academic Research & Econometrics (`duo-research`)**: Pin your data dictionary & outline → run `parallel_research` for identification strategy → execute reproducible Python/R/Stata/LaTeX stages → preview charts, `.tex` outlines, and compiled `.pdf` right in the workbench → run `debate` as mock Referee #2.
- **Software Engineering (`duo-dev`)**: `plan_execute` architecture critique → `autonomous_team` in isolated Git Worktrees → async `team_self_heal` verification → inspect exact command output & unified file diffs inline.
- **Hybrid `/swarm` + PPT/Report Generation (`duo-swarm`)**: Run Antigravity `/swarm` for multi-Gemini drafting & fact-checking while Duo-Team runs parallel GPT workers for slide decks/scripts/visual checks — coordinated with atomic `claim_files` locks and `team_swarm_relay`, with instant slide-by-slide `.pptx` & `.docx` preview!

---

## 8. Custom Workflow JSON Schema

Stored in `<workspace>/.duo-team/workflows/<presetId>.json` (generated automatically by the visual builder or editable by hand):

```json
{
  "id": "fullstack-tdd-sprint",
  "name": "Full-Stack TDD Sprint",
  "description": "Spec -> Parallel Backend & Frontend -> Cross-Model Audit",
  "maxReworks": 3,
  "roleModels": {
    "planner": { "model": null, "effort": "high" },
    "executor": { "model": null, "effort": "high" },
    "reviewer": { "model": null, "effort": "xhigh" }
  },
  "stages": [
    { "id": "S1", "title": "API Contract & Schema", "owner": "gemini", "reviewer": "codex", "dependsOn": [], "artifacts": ["docs/api-contract.md"] },
    { "id": "S2", "title": "Backend Implementation & Tests", "owner": "codex", "reviewer": "gemini", "dependsOn": ["S1"], "verifyCommand": "npm test" },
    { "id": "S3", "title": "Frontend UI & Typecheck", "owner": "codex", "reviewer": "gemini", "dependsOn": ["S1"], "verifyCommand": "npm run typecheck" },
    { "id": "S4", "title": "Cross-Model Final Review", "owner": "gemini", "reviewer": "codex", "dependsOn": ["S2", "S3"], "verifyCommand": "npm test" }
  ]
}
```

---

## 9. Complete Reference of All 35 MCP Tools

<details>
<summary>Expand all 35 registered MCP tools</summary>

- **Codex Control & Squads (7)**: `codex_status`, `codex_spawn`, `codex_spawn_batch`, `codex_broadcast`, `codex_wait`, `codex_message`, `codex_control` (`interrupt`, `approve`, `approve_session`, `decline`, `cancel`)
- **Hybrid Swarm Bridge (2)**: `team_swarm_sync` (`register`, `update_member`, `status`, `sync_overview`, `claim_files`, `renew_locks`, `release_files`), `team_swarm_relay` (`to_gpt`, `to_swarm` with `waitForEvent` & `onlyUnread`)
- **Ledger, DAG Scheduling, Research & Worktree Merge (13)**: `team_project_init` (`forceNew`), `team_project_manage` (`list`, `rename`, `delete`, `merge`), `team_board_read`, `team_task_upsert`, `team_message_post`, `team_verify_task` (VerifyGuard sandbox + whitelist), `team_schedule_plan`, `team_auto_dispatch` (atomic SQLite claim + rollback), `team_self_heal`, `team_workflow_preset`, `team_research_log` (`add`, `list`, `compare`, `verify_citation`, `export_md`), `team_worktree_manage` (`list`, `diff`, `merge`, `cleanup`), `open_workbench`
- **Memory & Workspace Intelligence (4)**: `team_memory`, `team_memory_search`, `team_memory_add`, `team_project_map`
- **Embedded Workbench App-Only Tools (10)**: `ui_dashboard_state` (`knownRevision`), `ui_update_model_config`, `ui_human_decision`, `ui_approve_verify`, `ui_check_codex_update`, `ui_upgrade_codex_cli`, `ui_toggle_pin_file`, `ui_workspace_inspect`, `ui_thread_activity_detail`, `ui_preview_artifact`

</details>

---

## 10. Project Layout, Testing, Security & FAQ

```bash
npm run typecheck   # Type-check server + React UI
npm run build       # Compile TypeScript server + single-file Vite workbench HTML
npm test            # Run all 28 automated tests (8-class Chaos Fault-Injection, project delete/merge, SIGKILL crash recovery, MCP cold-start reconciliation, 429 circuit breaker, dual-worker SQLite stress, VerifyGuard, real Git Worktree merge & isolation)
```

- **Zero Credential Handling & VerifyGuard Sandbox**: Never requests or stores API keys/OAuth tokens; strips 13 secret env vars on verification and applies `shell: false` direct argv execution + macOS Seatbelt confinement + human approval gates.
- **Hardened Built-In Previewer**: Strict `realpath` workspace containment, sensitive file blacklist (`.env`, `*.pem`, `*.key`, `id_rsa*`), Zip Bomb entry/byte caps, 256KB bounded text reads, and script-safe SVG `<img>` rendering.
- **Roadmap**:
  - **v0.6.0**: VerifyGuard Sandboxed Verification, Atomic Task Claiming, Lease Overlap File Locks, Event-Driven GPT→Swarm Wakeup, AI Research Experiment & Citation Ledger, Git Worktree Diff/Safe-Merge Wizard.
  - **v0.7.0**: Crash Recovery & Cold-Start Orphan Reconciliation, 429/0% Quota Circuit Breaker, Approval Timeout Watchdog, 8-Class Chaos Fault-Injection Suite, [Real Dogfooding Case Study](./docs/case-study-dogfooding.md), [4-Domain Public Benchmark Suite & Live Results](./benchmarks/RESULTS.md), Click-to-Expand DAG & Smart Same-Folder Project Reuse.
  - **v0.8.0**: Rebrand to CrossCanto · 交鸣 (*Different minds. Better outcomes.*) with 100% backward compatibility, bespoke polyphonic emblem, Swarm-Style Interactive Flow Graph Tab, and Project Management Center (rename, safe delete, transactional lossless merge).
  - **v0.9.1 (Current)**: **Industrial UI Polish & Race-Free Draft Store** — unified `1.65px` stroke SVG icon library (zero emoji clutter), **`oklch()` 5-palette perceptual theme engine** (`System / Paper / Obsidian / Grove / Iris`), **inline line-level Diff & slide/page/paragraph PPTX/PDF/DOCX/LaTeX/Image review annotations with floating rework chip dock**, **3-state compact Squad Radar (`Pinned / Active / Settled`) with event-time project-scoped draft persistence** (eliminating cross-project write races), and full [`CHANGELOG.md`](./CHANGELOG.md).
  - **v1.0.0 (Next)**: Budgeted Portable Handoffs across providers, pre-wave Git Checkpoints & rollback, Provider Adapter / ACP abstraction, and cross-platform verification sandboxes.

---

## License

[MIT](./LICENSE) © 2026 ZhangXY-sdu
