# 更新日志（Changelog）

本文件记录 **CrossCanto · 交鸣**（原名 **Duo-Team**）自首个公开发布版本以来的所有重要变更。  
格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [语义化版本（SemVer）](https://semver.org/lang/zh-CN/)。

> **维护约定**：每次功能迭代、Bug 修复、安全加固或发布新 Tag 前，均须在此文件顶部新增对应版本条目（包含日期、分类变更与关键提交/测试说明）。

---

## [v0.10.0] - 2026-12-13

### Added & Optimized（GPT-6.3-Astra + `persistent` 持久长程模式与调度引擎全面升级）
- **原生适配 GPT-6.3-Astra 与 `persistent`（∞ 持久长程推理）**：
  - 订阅与强度引擎（[`server/src/scheduler/subscriptions.ts`](./server/src/scheduler/subscriptions.ts)）：`EFFORT_RANK` 新增 `persistent: 7` 与 `isPersistentEffort` / `isLongHorizonEffort` 辅助判定；完整适配 Codex CLI `0.177.3` 全量 `PlanType`（精准识别 `prolite`、`promax`、`self_serve_business_prolite`、`edu_pro`、`sci_plus`、`ent26`、`hc_consumption` 等订阅档位），并为各订阅档位定义 `supportsPersistent` 与 `maxConcurrentPersistent` 配额护栏。
  - 自适应路由引擎（[`server/src/scheduler/engine.ts`](./server/src/scheduler/engine.ts)）：高复杂度与关键路径优先路由至 **`gpt-6.3-astra`**；新增 `classifyTaskHorizon()` 识别长周期自主马拉松任务，仅在模型支持 `persistent`、订阅档位允许、剩余配额 `≥ 35%` 且未触达长程槽位上限时自动分配 `gpt-6.3-astra (persistent)`，否则安全降档并给出明确路由理由。
- **面向数十小时连续作业的长程调度与保活优化**：
  - **DAG 优先级排序 + 快车道槽位预留**：计算每个任务的传递下游解锁数（`computeDownstreamCounts`），按「返工修复 → 关键路径 → 最大下游解锁面」排序，并在 `claimReadyTasks` 与 `team_auto_dispatch` 中严格按优先级认领；强制限制并发 `persistent` 槽位数（`computePersistentSlotCap`，并发 `≥ 2` 时始终预留至少 1 路快车道），超出槽位的长程任务自动进入 `deferredPersistent` 排队，防止饿死常规评审与短任务。
  - **6–72 小时滚动心跳租约保活**：SQLite 任务租约与文件锁上限提升至 **72 小时**，新增 `TeamLedger.renewTaskLease()` 与服务端 60 秒后台心跳保活器，防止连续运行数十小时的持久任务租约过期被误回收。
  - **强度 & 休眠感知看门狗**：`getStallThresholdMs()` 按思考强度分级放宽静音阈值（`low/medium`: 5m、`high/xhigh`: 8m、`max/ultra`: 20m、`persistent`: 60m），并对正在执行 `clock.sleep` 定时等待的线程自动豁免停滞误报；健康运行中的长程线程以不扣健康分的 `long_running_active` 信息条呈现，低余量（`< 30%`）自动发出 `persistent_quota_guard` 提示。
  - **过夜审批保护与自动异步发车**：`persistent` 线程的默认审批超时由 10 分钟放宽至 **12 小时**（仍严格遵循 `DUO_TEAM_APPROVAL_TIMEOUT_MS` 显式覆盖）；`codex_spawn` 与 `codex_message` 在 `effort="persistent"` 且省略 `async` 时自动异步返回（`persistentAutoAsync: true`、`recommendedPollSec: 120`），并自动注入「结构化计划 + 阶段落盘 + 自验闭环」长程协作协议；`codex_wait` 返回运行耗时、休眠截止、压缩次数与 Token 消耗摘要；Swarm 桥新增每 ≥10 分钟一次的 `persistent` 长程进度里程碑接力。
- **Codex CLI `0.177.3` App-Server 协议全面对齐（[`server/src/codex/client.ts`](./server/src/codex/client.ts)）**：
  - 完整解析并展示 `sleep`（`clock.sleep` 定时休眠）、`contextCompaction` / `thread/compacted`（长程上下文自动压缩计数）、`thread/tokenUsage/updated`（实时 Token / 上下文窗口用量）、`model/rerouted`（模型重路由）与新版 `item/fileChange/patchUpdated`（替代废弃的 `outputDelta`，保障实时 Diff 与产出文件追踪）。
- **工作台 UI 持久长程视觉与遥测升级（[`ui/src/App.tsx`](./ui/src/App.tsx)、[`ui/src/components/Icons.tsx`](./ui/src/components/Icons.tsx)）**：
  - 模型卡片新增 `∞ 持久` 能力标签、推理强度栏新增带无限大矢量图标的 `∞ persistent` 档位与调度保护说明条；看板图例新增 `长程槽位 / 快车道保留` 徽章；活跃线程卡片与编队雷达实时展示 `∞ 持久` 标识、已运行时长、休眠倒计时、自动压缩次数与累计 Token 用量，并支持点击 `long_running_active` 信息条直达监控。
- **全量回归测试**：新增 [`server/src/tests/persistent-scheduling.test.ts`](./server/src/tests/persistent-scheduling.test.ts)（5 组端到端与单测覆盖订阅识别、长程护栏、休眠/强度看门狗、72h 租约续期、0.177.3 协议遥测、自动异步与快车道槽位保留；全套测试增至 **34 / 34**）。

---

## [v0.9.1] - 2026-12-09

### Fixed（修复）
- **修复切换项目时的跨项目草稿持久化竞态（由跨模型 GPT 评审发现）**：
  - **根因**：`v0.9.0` 在 `activeProject.id` 从 `A` 切到 `B` 时，加载 `useEffect` 同步将 `loadedDraftPidRef.current` 改为 `B`，而 `setState` 延迟到下一帧生效；同一帧内紧随其后的 5 个写入 `useEffect` 误判 `ref === B`，把闭包中仍属于 `A` 的旧草稿覆盖写入 `B` 的 `localStorage` 键。
  - **根治方案**：抽离纯函数状态模块 [`ui/src/state/projectDrafts.ts`](./ui/src/state/projectDrafts.ts)，彻底移除延迟镜像写入 `useEffect`，改为**事件触发时绑定显式 `projectId` 同步落盘**（`mutateScopedDraft`）。
  - **异步发送后清理隔离**：`dispatchReviewAnnotations`、`broadcastToTeam`、`steerCodex`、`resumeHistoricalThread` 在 `await` 前捕获 `originPid`；即便请求返回前用户已切往其他项目，也仅清理原项目的 `localStorage` 键，不干扰当前活跃项目的 UI 状态与草稿（并按内容/ID 比对防止误清用户新输入）。
  - **首帧零闪烁与跨项目状态重置**：切换项目时同步回退读取目标项目草稿，并自动重置 `reviewTarget`、`selectedRadarThreadId` 与 `wtDiffs`；删除项目或合并并移除源项目时自动清理对应 `localStorage` 键；自动裁剪空字符串草稿并容错损坏/异常类型的本地存储 JSON。
  - **补充持久化**：`reviewExtraNote`（返工队列补充总要求）现同样按项目独立持久化。

### Added（新增）
- 新增 [`server/src/tests/draft-persistence.test.ts`](./server/src/tests/draft-persistence.test.ts) 回归测试（覆盖 `A → B → A` 切换隔离、离屏异步清理、`null` 空项目切换、删项清理、空值裁剪、损坏 JSON 容错，以及防止 `loadedDraftPidRef`/`writeLocalJson` 回退的静态断言；全套测试增至 **29 / 29**）。
- 新增本更新日志文件 [`CHANGELOG.md`](./CHANGELOG.md)（完整回溯 `v0.4.0` 至 `v0.9.1` 真实发布记录），并在中英文 `README` 顶部添加直达链接。

---

## [v0.9.0] - 2026-12-07

> 对应提交：`64f976e` · 标签：`v0.9.0`

### Changed & Added（工业级 UI 精修，灵感汲取 T3 Code）
- **统一 `1.65px` 线性 SVG 图标库（全站去 Emoji）**：新增 `ui/src/components/Icons.tsx`（含 `CategoryIcon` 与 `ActivityIcon`），零外部依赖替换全部 68 处 UI 装饰性 Emoji；关系图胶囊内升级为单色矢量字标（`CC` / `S` / `G` / `H`）。
- **`oklch()` 感知均匀 5 主题调色板引擎**：新增 `ui/src/theme/palettes.ts`，顶栏新增带实时双声部色卡预览的主题切换菜单，内置 **`跟随宿主 (System)` / `纸墨 (Paper)` / `黑曜 (Obsidian)` / `苍松 (Grove)` / `鸢尾 (Iris)`** 并支持关系图 SVG 画布暗色自适应。
- **统一样式标尺**：在 `ui/src/styles.css` 补齐 `btn.xs` / `btn.sm` / `btn.icon-only` / `pill.xs` 变体，清理散落内联样式；单文件 `dist/ui/workbench.html` 保持轻量（约 `212.7 KB gzip`）。
- **Diff 与多格式文档「原地批注 → 返工队列」闭环**：
  - 新增 `ui/src/components/AnnotatableDiff.tsx`（统一 Diff 绿红高亮、双行号、点击任意代码行添加行内批注），接入 Worktree Diff 与线程执行轨迹 Diff；
  - 升级 `ArtifactPreviewModal.tsx`，支持 **PPTX 逐页、PDF 逐页、DOCX 段落点击、LaTeX / Markdown / 代码逐行、图片与表格** 原地批注；
  - 新增底部悬浮 **Chip 返工队列（`review-dock`）**，支持选定 Codex 线程 / 历史续接线程 / Gemini 对话 / 协作流，通过 `Cmd/Ctrl + Enter` 一键打包发回返工并自动留痕。
- **三态紧凑编队雷达**：编队页签新增 **`雷达`（默认）/ `卡片`** 视图切换，按 **`置顶 (Pinned)` / `活跃 (Active)` / `已沉淀 (Settled)`** 分区，支持宽屏双栏/窄屏单栏自适应、单线程置顶、未发送草稿角标与跨线程草稿持久化。

---

## [v0.8.0] - 2026-12-02

> 对应提交：`d9115d9` · 标签：`v0.8.0`

### Changed（品牌重塑与工作室视觉升级）
- **正式更名为 CrossCanto · 交鸣**（原名 `Duo-Team`，底层插件 ID、`36` 个 MCP 工具名与 `.duo-team/` 项目账本 100% 向下兼容）：
  - 英文标语：*Different minds. Better outcomes.*
  - 中文哲学：**和而不同，协作求真。**
- **全新复调对位品牌 Logo**：重绘 `assets/logo.svg` 与工作台内联 `<CrossCantoMark />`（黑曜石方圆底盘 + 靛蓝与翠玉双声部交错弧线 + 暖琥珀金共鸣核心）。
- **精密工作室 × 学术编辑风 UI 重构**：收敛色彩层次、重构双行紧凑顶栏与窄侧边栏响应式布局、精炼 6 大页签名称、升级首页为交错正弦波「复调共鸣桥」；修复 `ProjectManagerModal` 弹窗表头/表身及 `.btn.danger.solid` 样式映射。
- 全面更新 `plugin.json` 展示名、侧栏入口标题与中英文 `README` 品牌首屏。

---

## [v0.7.1] - 2026-12-02

> 对应提交：`259159a` · 标签：`v0.7.1`

### Added（新增）
- **Swarm 风格交互式关系图与信息流回放（「关系图」页签）**：新增 `ui/src/components/SwarmFlowGraph.tsx`，汇总协作消息、Swarm 接力与线程派发/交付；支持时间轴播放/步进/滑块/实时追踪、均匀与真实间隔、`0.5×~4×` 倍速、「蜂巢 / 提及」双视图、隐藏非活跃、展开 `@all` 广播虚线、按交互频次动态加粗弧线、流动光点动画、节点拖拽与点击筛选历史、一键导出 PNG / SVG。
- **项目管理中心（`team_project_manage` + 顶栏「管理」弹窗）**：新增 `ui/src/components/ProjectManagerModal.tsx`，MCP 工具增至 **36 个**；支持项目汇总统计、重命名、安全删除（拦截运行中线程、严格路径约束绝不删业务代码、保护同目录兄弟独立项目、兼容已删磁盘目录残留）、以及**单 SQLite 事务级无损合并两个项目**（冲突任务 ID 自动重映射并重写 `dependsOn`/消息/运行引用、结构化记忆去重与 FTS5 同步、自由笔记保留、内存 Codex 线程热迁移）。
- 新增 `server/src/tests/project-manage.test.ts` 自动化测试（测试增至 **28 / 28**）。

### Fixed（修复）
- 修复 `team_memory(action="append")` 此前将追加文本写到 `<!-- DUO-TEAM-STRUCTURED-MEMORY -->` 标记之后、在后续结构化同步或合并时可能被覆盖/遗漏的边界缺陷。

---

## [v0.7.0] - 2026-12-02

> 对应提交：`b92338e`（含 `2313531`、`ab4ec96`、`7cfc0f3`） · 标签：`v0.7.0`

### Added & Hardened（可靠性攻坚 × Dogfooding × 公开 Benchmark）
- **崩溃恢复与冷启对账内核（`T1`, `2313531`）**：
  - `claim_token` 原子绑定与故障回收，显式区分人工 `interrupt` 与异常崩溃；
  - `serverInstanceId` + `inFlightTaskIds` 跨重启 MCP 冷启僵尸任务对账（保护本实例启动中任务）；
  - `429` / `0%` 额度即时熔断器（击穿 60 秒健康状态缓存）并排除 `account/rateLimits/read` 方法名正则误报；
  - 人工审批超时看门狗与审批中崩溃清理；统一 `rework_count >= max_reworks` 调度拦截口径。
- **8 大类真实 Chaos 故障注入套件（`T2`, `7cfc0f3`）**：新增 `server/src/tests/chaos-fault-injection.test.ts`（覆盖真实 `SIGKILL`、旧事件重放竞态、`StdioClientTransport` 冷启、RPC 丢包超时、0% 额度与 429 熔断、双 `worker_threads` SQLite 并发写压测、Git Worktree 脏主分支/冲突回滚、审批超时与崩溃；测试增至 **27 / 27**）。
- **真实 Dogfooding 公开案例**：导出 [`docs/case-study-dogfooding.md`](./docs/case-study-dogfooding.md)，完整记录使用自身迭代 `v0.7.0` 时的双向跨模型真抓 Bug（Codex 只读审查抓出 4 个规划竞态，Gemini 独立 CR 反抓出 2 个边界缺陷）与 `turn/steer` 实时唤醒。
- **公开可复现四领域 Benchmark**：新增 [`benchmarks/`](./benchmarks/)（含固定种子夹具、确定性零 LLM 裁判评分器 `evaluate.mjs`、复现指南与 [`benchmarks/RESULTS.md`](./benchmarks/RESULTS.md) 12 场真实隔离对决成绩单：5 文件对抗审计中 CrossCanto 检出 `18/18 (100%)` vs 单 GPT `15/18 (83.3%)` vs 单 Gemini `13/18 (72.2%)`）。

### Fixed（修复，`ab4ec96`）
- **窄屏 DAG 流程图节点可换行 & 点击原地展开**：解决侧边栏缩放下节点标题被挤成单字省略的问题，新增顶栏「展开全部 / 收起全部」。
- **同目录默认智能复用项目与记忆**：`team_project_init` 在同一目录默认复用既有账本与共享记忆，仅在显式传入 `forceNew: true`（或 UI 勾选独立账本）时创建同目录隔离项目。

---

## [v0.6.0] - 2026-12-01

> 对应提交：`a85f0e4` · 标签：`v0.6.0`

### Security & Added（安全加固 × AI 科研工作台 × Worktree 合并）
- **VerifyGuard 沙箱验收守卫（P0）**：移除高危 `shell: true` 宿主直跑，改为三级风险分级（`safe_direct` / `requires_approval` / `blocked`）、剥离 13 类敏感密钥环境变量、macOS 默认套用 Seatbelt `sandbox-exec` 沙箱，并支持工作台一键单次放行或项目白名单（`ui_approve_verify`）。
- **原子任务认领 + 租约重叠文件锁 + 事件驱动 Swarm 唤醒**：`team_auto_dispatch` 引入 SQLite `BEGIN IMMEDIATE` 原子认领与失败回滚；文件锁支持规范路径归一、目录↔子文件双向重叠检测与 15 分钟 TTL 续租；`team_swarm_relay(to_swarm)` 新增 `waitForEvent: true` 响应式唤醒；收紧 `plan.json` 路径边界。
- **AI 科研实验与参考文献核验台账（`team_research_log`）**：记录假设、识别方法、数据集、样本量、回归指标、结论、图表产物与参考文献核验状态（`verified` / `unverified` / `suspicious` + DOI），支持横向对比表与 Markdown 审计报告导出。
- **Git Worktree 审查与安全合并向导（`team_worktree_manage`）**：支持分支列表、统一 Diff 审查、`--no-ff`/`--squash` 安全合入、冲突自动 `git merge --abort` 回滚与一键清理。

---

## [v0.5.0] - 2026-12-01

> 对应提交：`3ccbbf6` · 标签：`v0.5.0`

### Added & Fixed
- **Multi-Gemini × Multi-GPT 混合蜂群桥（Swarm Bridge）**：新增 `team_swarm_sync`、`team_swarm_relay` 与 `duo-swarm` Skill，打通 Antigravity 原生 `/swarm` 与 Codex 编队。
- **Codex 级详细思考追踪**：捕获并冷热分离存储 `reasoning`、`commandExecution`、`fileChange` unified diff、`imageView`、`imageGeneration`、`mcpToolCall`、`webSearch`、`plan`（`ui_thread_activity_detail` 按需加载）。
- **多格式内置安全预览器（`ui_preview_artifact`）**：零外部 pip 依赖预览 **PPTX（逐页）、DOCX、PDF（逐页图+文本）、LaTeX（大纲+插图+已编译 PDF）、图片、CSV/XLSX、Markdown 与代码**，内置 `realpath` 边界、敏感凭证黑名单、Zip Bomb 防护与 SVG 防脚本渲染。
- **一键 AI 安装提示词**与 P0 稳定性修复。

---

## [v0.4.x] - 2026-11-25 ~ 2026-11-27

> 对应提交：`7f2e6e0`、`8e7d8a2`

### Added
- **首个公开完整版本（Duo-Team `v0.4.0`）**：基于 `codex app-server --listen stdio://`（剥离 API Key 强制走订阅额度）与 `node:sqlite`（WAL + FTS5）的轻量级 MCP Server + React 19 单文件内嵌工作台；
- 支持 **6 大协作模式**（规划执行/角色互换、双向共创、双盲并行研究、结构化辩论、自主团队、可视化自定义工作流）、智能 DAG 拓扑调度与自愈返工、并发多开 `codex_spawn_batch`、Google × ChatGPT 全档位双订阅智能适配、以及后台无锁 Codex CLI 更新器；
- **严格跨项目隔离升级（`8e7d8a2`）**：解除 `root_path UNIQUE` 限制支持同目录独立账本（`.duo-team/projects/<id>/`）、双速 `knownRevision` 增量同步（1.2s/3s）、最新线程置顶与大白话简体中文 UI。

---

[v0.10.0]: https://github.com/ZhangXY-sdu/CrossCanto/releases/tag/v0.10.0
[v0.9.1]: https://github.com/ZhangXY-sdu/CrossCanto/releases/tag/v0.9.1
[v0.9.0]: https://github.com/ZhangXY-sdu/CrossCanto/releases/tag/v0.9.0
[v0.8.0]: https://github.com/ZhangXY-sdu/CrossCanto/releases/tag/v0.8.0
[v0.7.1]: https://github.com/ZhangXY-sdu/CrossCanto/releases/tag/v0.7.1
[v0.7.0]: https://github.com/ZhangXY-sdu/CrossCanto/releases/tag/v0.7.0
[v0.6.0]: https://github.com/ZhangXY-sdu/CrossCanto/releases/tag/v0.6.0
[v0.5.0]: https://github.com/ZhangXY-sdu/CrossCanto/releases/tag/v0.5.0
