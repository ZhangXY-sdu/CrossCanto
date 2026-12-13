<p align="center">
  <img src="assets/logo.svg" width="104" height="104" alt="CrossCanto 交鸣 Logo" />
</p>

<h1 align="center">CrossCanto · 交鸣</h1>

<p align="center">
  <strong>和而不同，协作求真。</strong><br/>
  <em>Different minds. Better outcomes.</em><br/>
  开源、订阅制原生的多模型科研与工程协作工作台（Multi-Gemini × Multi-GPT）<sub> · 原名 Duo-Team，100% 向下兼容</sub>
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong> · <a href="./CHANGELOG.md">更新日志 (Changelog)</a>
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

> **为什么叫 CrossCanto（交鸣）？**
> *Cross*（交叉、对位、互相质询）+ *Canto*（诗章、复调声部）。真正有价值的多 Agent 协作，从来不是让多个模型互相附和，而是**保持不同智能的独立视角，在盲法研究、交叉质疑、沙箱验证与辩论对位中，把差异转化为更可靠的研究与工程产出**——**和而不同，协作求真**。
>
> *(注：项目由 `Duo-Team` 正式品牌升级为 `CrossCanto · 交鸣`，底层插件 ID 与 `.duo-team/` 项目账本 100% 原地兼容，老用户无感平滑升级。)*

---

## 目录

1. [一句话让 AI 帮你自动安装（最推荐！）](#1-一句话让-ai-帮你自动安装最推荐)
2. [核心特色总览（v0.7.0 可靠性攻坚 × 公开实证 Benchmark × AI 科研工作台）](#2-核心特色总览v070-可靠性攻坚--公开实证-benchmark--ai-科研工作台)
3. [设计哲学、订阅合规与全档位双订阅适配矩阵](#3-设计哲学订阅合规与全档位双订阅适配矩阵)
4. [技术路线与系统架构](#4-技术路线与系统架构)
5. [六大协作模式深度对比与实战 Prompt](#5-六大协作模式深度对比与实战-prompt)
6. [保姆级使用说明（工作台 5 大页签 / Swarm 联动 / 产物预览 / 项目隔离 / 自定义工作流）](#6-保姆级使用说明工作台-5-大页签--swarm-联动--产物预览--项目隔离--自定义工作流)
7. [典型场景实战手册（学术科研 / 软件工程 / PPT 与复杂多任务）](#7-典型场景实战手册学术科研--软件工程--ppt-与复杂多任务)
8. [自定义工作流 JSON 规范（可视化免写，也支持代码化）](#8-自定义工作流-json-规范可视化免写也支持代码化)
9. [完整 35 个 MCP 工具清单](#9-完整-35-个-mcp-工具清单)
10. [目录结构、开发测试、安全隐私与常见问题（FAQ）](#10-目录结构开发测试安全隐私与常见问题faq)

---

## 1. 一句话让 AI 帮你自动安装（最推荐！）

### 前置条件
1. **Antigravity**（已登录你的 **Google AI** 账号：Free / Pro / Ultra / Workspace 均可）；
2. **OpenAI Codex CLI**（已登录你的 **ChatGPT** 订阅：Go / Plus / Pro / Team / Edu / Enterprise 均可，可用 `codex login status` 检查）；
3. **Node.js `>= 22.5.0`**（使用原生 `node:sqlite`，零 C++ 编译依赖）。

### 方式 A：复制这一句提示词发给 Antigravity，全自动完成安装！

直接把下面这段话原样发给 Antigravity，它会自动检查环境、拉取仓库、编译构建并挂载好插件：

```text
请帮我安装并配置 CrossCanto（交鸣 · 原 Duo-Team）插件（https://github.com/ZhangXY-sdu/duo-team.git）：
1. 先检查本机 Node.js 版本是否 >= 22.5.0，以及是否已安装并登录 OpenAI Codex CLI（codex --version && codex login status），若缺少请提示我安装步骤；
2. 将仓库克隆到合适目录（如 ~/Documents/crosscanto），运行 ./install.sh 完成依赖安装、构建并软链挂载到 Antigravity 插件目录；
3. 安装完成后请帮我验证插件是否就绪，并直接打开 CrossCanto 可视化工作台给我看！
```

### 方式 B：终端手动一键安装（3 条命令）

```bash
git clone https://github.com/ZhangXY-sdu/duo-team.git
cd duo-team
./install.sh
```

`install.sh` 会自动完成 Node 版本校验、`npm ci && npm run build`、赋予 `bin/duo-team-server` 执行权限，并软链挂载至 `~/.gemini/config/plugins/duo-team`。完成后在 **Antigravity → Plugins Manager** 刷新（或重启一次），即可看到 **Duo-Team** 暴露全部 **35 个 MCP 工具**。

---

## 2. 核心特色总览（v0.7.0 可靠性攻坚 × 公开实证 Benchmark × AI 科研工作台）

- **∞ GPT-6.3-Astra + `persistent` 长程自主调度引擎（v0.10.0 全新升级）**：全面适配 Codex CLI `0.177.3+`、`gpt-6.3-astra` 与 `persistent`（可连续工作数十小时）推理档位——内置**DAG 下游解锁面优先级调度 + 快车道槽位预留**（避免长程作业饿死短任务与评审）、**6–72 小时滚动心跳租约保活**、**12 小时过夜审批保护**、**按强度与 `clock.sleep` 休眠感知的零误报看门狗**、**自动异步防阻塞发车**，以及实时 `sleep` / `contextCompaction` / `tokenUsage` / `patchUpdated` 协议遥测。
- **🔥 崩溃恢复内核 + 8 大类故障注入实测通过（v0.7.0 可靠性攻坚）**：全面转向可靠性驱动开发——新增 `claim_token` 原子绑定与故障回收、`serverInstanceId` MCP 冷启僵尸任务自动对账（同时保护启动中任务）、`429` / 额度归零即时熔断器（击穿 60s 健康缓存）、人工审批超时看门狗与重启清理；经 8 大类真实故障注入测试（真实 `SIGKILL` 崩溃、旧事件重放竞态、真实 `StdioClientTransport` 冷启、RPC 丢包超时、额度归零与 429、双 `worker_threads` SQLite 并发写压测、Git Worktree 脏主分支/冲突回滚、审批超时与崩溃）**27/27 全绿零抖动**。
- **🧪 公开可复现四领域 Benchmark + 真实 Dogfooding 实录（拒绝空谈，用实测说话）**：
  - 📊 **[公开 Benchmark 实测报告（benchmarks/RESULTS.md）](./benchmarks/RESULTS.md)**（零 LLM 裁判偏差、确定性脚本自动评分，[复现指南](./benchmarks/README.md)）：在 5 文件跨学科对抗审计任务（18 项实证缺陷）中，单跑 Gemini 检出 **13/18（72.2%）**、单跑 GPT 检出 **15/18（83.3%）**，**Duo-Team 盲法并行 + 跨模型质询检出 18/18（100%，较单模型提升 +16.7~27.8 个百分点）** 且剔除 5 项过度推测；同时坦诚报告简单单文件任务单模型即可 100/100 饱和且更快。
  - 🏗️ **[用 Duo-Team 开发 Duo-Team 实录（docs/case-study-dogfooding.md）](./docs/case-study-dogfooding.md)**：完整记录 `v0.7.0` 自身迭代的真实 DAG、双向跨模型真抓 Bug（Codex 只读挑刺 63 秒抓出 Gemini 规划中的 4 个竞态；Gemini 独立 CR 反抓出 Codex 补丁的 2 个边界缺陷）、实时 `turn/steer` 唤醒、Git Worktree 合并与 Seatbelt 沙箱验收——**整轮开发 + 8 路 Benchmark 总计仅消耗 ChatGPT Pro 周配额 `+1%`（`$0` 额外 API 费）**。
- **🛡️ VerifyGuard 沙箱验收守卫（P0 安全加固）**：彻底告别高危 `shell: true` 直接宿主执行——自动对验收命令做三级风险分类（`safe_direct` 免 Shell 注入直接参数执行 / `requires_approval` 暂停并由用户在工作台一键单次放行或加入项目白名单 / `blocked` 硬拦截 `sudo`/`rm -rf`/`$(...)`/`curl|sh`/`git push`），自动剥离 13 类敏感密钥环境变量，并在 macOS 上默认套用 `/usr/bin/sandbox-exec` Seatbelt 沙箱（禁外网、禁读 `~/.ssh` 与 `~/.codex`、限制仅可写项目目录）。
- **⚛️ 原子任务认领 + 租约重叠文件锁 + 事件驱动 Swarm 唤醒**：`team_auto_dispatch` 在拉起 Codex 前先经 SQLite `BEGIN IMMEDIATE` 原子认领（`claim_token` + 乐观锁 `version` + 启动失败自动回滚，5 路并发压测零重复派发）；文件锁支持规范路径归一、**目录 ↔ 子文件双向重叠冲突检测**、15 分钟 TTL 自动回收与 `renew_locks` 心跳续租；`team_swarm_relay(to_swarm)` 新增 `waitForEvent: true` 响应式事件唤醒与未读队列，同时把 `plan.json` 严格收敛在 Antigravity Swarm 官方路径边界内。
- **🔬 AI 科研实验、回归对比与参考文献核验台账（`team_research_log` + 工作台面板）**：面向实证论文、计量经济学与科研工作流，原生提供结构化实验/回归台账——记录研究假设、识别方法（DID/IV/RDD/TWFE/ML）、数据集、样本量、核心指标、结论与可点击预览的图表产物；支持逐条标记**参考文献真实性核验状态（已核验 / 待核验 / 存疑 + DOI 与证据备注）**，一键生成横向 Markdown 对比表并导出可复现审计报告。
- **🌿 Git Worktree 一键审查与安全合并向导（`team_worktree_manage` + 看板面板）**：多路 Codex 并行写代码后，在看板直接查看各分支领先提交数、验收状态与截取保护的统一 Diff，一键以 `--no-ff` / `--squash` 安全合入主分支——**若发生任何冲突自动 `git merge --abort` 回滚并精准列出冲突文件**，合并完一键清理临时 Worktree 与分支。
- **$0 额外 API 费用 · 官方协议直连**：Antigravity 保持交互式宿主，`codex app-server --listen stdio://` 强制剥离 `OPENAI_API_KEY` / `CODEX_API_KEY`，100% 复用已有 Google AI + ChatGPT 个人或团队订阅，合规零封号风险。
- **真正 Multi-Gemini × Multi-GPT 混合蜂群（Swarm Bridge）**：无缝打通 Antigravity 原生 `/swarm` 与 Duo-Team 多 GPT 编队，提供跨模型原子文件锁、事件驱动双向接力与 `Screenshot:` 视觉回报。
- **Codex 级详细思考追踪 & 多格式产出物内置安全预览器**：完整可视化展示 GPT 的 `💭 思考`、`⚡ 命令输出`、`✏️ 文件 Diff`、`🖼️ 正在查看的图片（imageView）` 与 `🎨 生成图片`；内置预览 **PPT（`.pptx` 逐页幻灯片）**、**Word（`.docx`）**、**PDF（逐页高清图）**、**LaTeX（`.tex` 大纲+插图+编译 PDF）**、**图片**与 **CSV/XLSX**。
- **智能同目录复用 + 项目管理中心（删除 / 重命名 / 无损合并）+ Swarm 风格交互式关系图（v0.7.1）**：
  - **🕸️ 关系图与信息流回放（「关系图」页签）**：复刻并增强 Swarm 交互式关系图——支持时间轴播放/步进/倍速（`0.5×~4×`）/均匀与真实间隔/实时追踪、「蜂巢」拓扑与「提及」通信双视图、隐藏非活跃节点、展开 `@all` 广播虚线、按交互次数动态加粗弧线与流动光点动画、节点拖拽与点击查看明细、一键导出高清 PNG/SVG；
  - **⚙️ 项目管理中心（`team_project_manage` + 顶栏「⚙️ 管理」）**：查看全部项目任务/消息/记忆/运行统计、重命名、安全删除项目与 `.duo-team` 账本（绝不触碰业务代码，且保护运行中线程与同目录兄弟项目），以及**事务级无损合并两个项目**（自动重映射冲突任务 ID 并重写依赖、去重记忆并同步 FTS5、热迁移活跃线程）。
  - **窄屏可点击展开 DAG**：同一目录默认复用既有项目与记忆；DAG 节点自然换行，点击原地展开完整详情。

---

## 3. 设计哲学、订阅合规与全档位双订阅适配矩阵

### 为什么需要「非对称合规」架构？

- **Antigravity（Google AI Free / Pro / Ultra / Workspace）作为交互式主控宿主**：始终由用户在 Antigravity 内亲自发起对话，调用 Gemini 原生的文件、终端、联网搜索、`invoke_subagent`、`run_workflow`、`/swarm` 与内嵌 MCP App，绝不写外部守护脚本绕过或抓取凭证。
- **Codex CLI（ChatGPT Go / Plus / Pro / Team / Edu / Enterprise）作为官方协议执行集群**：通过 OpenAI 官方支持的 `codex app-server --listen stdio://` JSON-RPC 2.0 持久化子进程接入，启动时主动删除 `OPENAI_API_KEY` 与 `CODEX_API_KEY`，强制走本机已登录订阅额度。

### 全订阅档位智能适配矩阵（Google × ChatGPT）

Duo-Team 会自动读取 Codex CLI 返回的真实账户档位与主/次双窗口余量，结合你在工作台设定的 Google 订阅档位，提供一键优化按钮（自动调整并发上限、钳位自适应推理深度并设置低配额预警线）：

| 双平台订阅组合 | 推荐 Codex 并发 | Codex 推理上限 | 低配额预警线 | 智能协作策略 |
| :--- | :---: | :---: | :---: | :--- |
| **Google AI Ultra × ChatGPT Pro / Enterprise** | `4 ~ 6` | `max` | `15%` | **双旗舰满血编队**：双端高并发，全速运行 Swarm 混合蜂群、自主团队、双盲研究与多轮辩论 |
| **Google AI Ultra × ChatGPT Plus** | `2` | `high` | `25%` | **Gemini 主力 + GPT 精准打击**：70% 探索/综述/并行验证交给 Gemini Ultra，Codex Plus 聚焦核心编码与关键审稿，保护 5 小时窗口 |
| **Google AI Pro × ChatGPT Pro** | `4` | `max` | `15%` | **GPT 重载执行 + Gemini 统筹**：重度编码、计量脚本与自愈返工充分交给 Codex Pro，Gemini 专注规划、联网检索与验收 |
| **Google AI Pro × ChatGPT Plus** | `2` | `high` | `25%` | **高性价比节流组合**：启用智能复杂度路由，轻量任务自动降档（`low/medium`），关键路径再上 `high` |
| **Google AI Pro × ChatGPT Team / Edu** | `3` | `xhigh` | `20%` | **科研与团队均衡档**：50/50 按比较优势分工，适合联合共创、课题组论文与自定义流水线 |
| **Google AI Free × ChatGPT Pro** | `4` | `max` | `15%` | **Codex 主力引擎**：Antigravity 做轻量级总控与拍板，将绝大部分分析与编码卸载到 Codex Pro |

---

## 4. 技术路线与系统架构

### 4.1 系统整体架构图

```mermaid
flowchart TB
    User["👤 用户（全程掌控 · 简体中文 · 内置多格式预览）"]

    subgraph AGY["Google Antigravity 宿主（Google AI Free / Pro / Ultra / Workspace）"]
        Gemini["🧠 Gemini 主控 + /swarm 多 Gemini Workers\n（规划 / 联网 / 评审 / 独立分支）"]
        UI["🎨 Duo-Team MCP App 内嵌工作台（v0.7.0）\n（React 19 单文件 · 可展开 DAG · 科研台账 · Worktree 合并 · 内置预览）"]
    end

    subgraph Server["Duo-Team MCP Server（Node >= 22.5 · 35 Tools）"]
        SwarmBridge["🐝 Swarm 混合蜂群桥\n（team_swarm_sync / team_swarm_relay / 原子文件写锁）"]
        Scheduler["⚡ 智能 DAG 调度与异步自愈\n（环检测 / Kahn 分批 / 关键路径 / 异步校验 / 槽位预留）"]
        Previewer["👁️ 多格式安全预览引擎\n（PNG/SVG/PPTX/DOCX/PDF/LaTeX/CSV · 防穿越与防炸弹）"]
        Ledger["📚 严格隔离本地账本（node:sqlite WAL + FTS5）\n（同目录多项目 / 事务 / busy_timeout / revision 增量）"]
        Bridge["🔌 Codex App-Server 多路复用桥\n（JSON-RPC 2.0 · connGen 守卫 · 细粒度轨迹冷热分离）"]
        Updater["🔄 无锁异步 CLI 更新器\n（同步锁 / 5min 超时 / semver 对比 / 无感重连）"]
    end

    subgraph Codex["OpenAI Codex CLI 本地进程（ChatGPT 全档位订阅）"]
        T1["🤖 GPT Subagent #1\n（独立线程 / Git Worktree）"]
        T2["🤖 GPT Subagent #2\n（imageView / 命令流 / Diff）"]
        TN["🤖 GPT Subagent #N\n（实时 Steer / 审批队列 / Resume）"]
    end

    subgraph ProjectDir["用户真实项目目录（原地工作，按项目严格隔离）"]
        Files["代码 / 论文 .tex / PPT / Word / PDF / 数据 / 图表"]
        Meta[".duo-team/\n├── ledger.sqlite（默认项目账本与 FTS5 备忘）\n├── projects/<id>/（同目录下其他独立隔离项目）\n├── memory.md（原子同步可读快照）\n└── workflows/*.json（自定义工作流模板）"]
    end

    User <--> Gemini
    User <--> UI
    Gemini <-->|35 MCP Tools| Server
    UI <-->|MCP App + knownRevision| Server
    SwarmBridge --> Ledger
    SwarmBridge --> Bridge
    Scheduler --> Ledger
    Scheduler --> Bridge
    Previewer --> ProjectDir
    Ledger --> Meta
    Bridge <-->|codex app-server stdio://| T1 & T2 & TN
    T1 & T2 & TN <--> Files
```

### 4.2 核心技术路线亮点

1. **官方 `codex app-server` 多路复用与冷热分离轨迹（`server/src/codex/client.ts`）**：常驻单一 JSON-RPC 2.0 子进程并发操控多路 GPT 线程；带 `connGen` 连接代际锁、`stdin` `EPIPE` 容错、`turn/start` 失败状态回滚与 1200ms 节流落盘；完整捕获 `reasoning`、`commandExecution` + `outputDelta`、`fileChange` + unified `diff`、`imageView`、`imageGeneration`、`mcpToolCall`、`webSearch`、`plan`，轻元数据随轮询传输，大文本/Diff 按需加载（`ui_thread_activity_detail`）。
2. **Swarm 混合蜂群通信桥（`server/src/swarm/bridge.ts`）**：通过 `swarm_session`、`swarm_members`、`file_locks`、`swarm_relays` 表把多个 Gemini Swarm Worker 与多个 GPT Codex Subagent 绑定在同一项目账本中，支持事务级跨模型文件写锁、双向指令接力与 `plan.json` 镜像同步。
3. **多格式安全预览引擎（`server/src/ledger/preview.ts`）**：零外部 pip 依赖解析 `.pptx` / `.docx` / `.xlsx`（Python stdlib `zipfile + ElementTree`），原生调用 `pdftoppm`/`pdftotext`/`qlmanage`/`sips` 渲染 PDF 与封面缩略图；内置 6 道安全防线（`realpath` 工作区边界、敏感文件黑名单、Zip Bomb 解压上限、256KB 流式分段读、SVG 防脚本 `<img>` 渲染、零 Shell 注入 `execFileSync`）。
4. **严格跨项目隔离与异步验证账本（`server/src/ledger/store.ts`）**：基于 Node 22.5+ 内置 `node:sqlite`（WAL + `busy_timeout=5000` + `BEGIN IMMEDIATE` 事务 + 复合索引）；解除 `root_path UNIQUE`，同目录多主题自动隔离至 `.duo-team/projects/<id>/`；`runVerification` 全异步非阻塞执行 + 流式 SHA-256；`listMessages` 倒序取最新 N 条彻底杜绝长对话截断。
5. **高响应低开销前端工作台（`ui/src/App.tsx` + `ArtifactPreviewModal.tsx`）**：React 19 + Vite 单文件内嵌；运行中 1.2s / 空闲 3s 双速同步 + `knownRevision` 增量跳过未变化轮询 + 隐藏页签暂停 + `reqSeqRef` 写操作防闪回锁 + `isMemoryDirty` 草稿保护。

---

## 5. 六大协作模式深度对比与实战 Prompt

| 模式 ID | 中文名称 | 核心定位（一两句话） | 并发形态 | 首轮隔离 | 最适用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `plan_execute` | **规划执行**（支持角色互换） | 先拆解任务图并经跨模型挑刺评审，再并发执行与自愈验收；支持 Gemini 规划，也可互换由 Codex 当首席架构师 | 按依赖分批并发 | 强制计划质疑门禁 | 需求明确的重质量开发、重构、实证复现 |
| `co_create` | **双向共创** | Gemini 擅长文献检索、框架与润色，Codex 擅长重代码、计量脚本与单测，全程共享备忘并在里程碑互审 | 混合归属交替/并发 | 里程碑交叉评审 | 学术论文联合写作、技术/商业研报、全栈交付 |
| `parallel_research` | **双盲并行研究** | 锁定同一问题与资料，双方同时独立产出分支报告且首轮互不可见，最后并排对比共识、分歧与缺失证据 | 双路真并发 | **严格首轮双盲** | 高风险架构选型、疑难 Bug 排查、识别策略对比 |
| `debate` | **结构化辩论** | Gemini 与 Codex 分持正反方首轮盲写立论，随后保留上下文多轮交锋反驳，最终按可验证证据给出裁决 | 首轮并发 + 有状态多轮 | 首轮盲立论 | 技术路线分歧、论文假说压测、模拟顶刊审稿人 |
| `autonomous_team` | **自主团队** | 自动拓扑排批、批量并发拉起多路 Subagent 并开 Worktree 隔离，失败自动打回自愈，仅遇重大分歧暂停问你 | 多批次满并发 | 自动验证 + 跨模型复核 | 中大型端到端交付（推荐配合 `/goal` 或 `/swarm`） |
| `custom` | **自定义工作流** | 把固定工序存为可复用模板，在面板可视化配好每步执行人、前置依赖与验收命令，随时一键套用批量建任务 | 按模板依赖自动并行 | 按阶段自定义复核与脚本 | 课题组固定实证流、团队 TDD Sprint、高频 SOP |

### 可直接复制使用的实战 Prompt 示例

- **规划执行（角色互换）**：
  > 「用 Duo-Team **规划执行模式（角色互换）**：先让 Codex 作为首席架构师只读审查项目并给出重构任务图，你（Gemini）挑刺定稿后再并行派发写代码，完成后自动验收并交回 Codex 终审。」
- **双盲并行研究**：
  > 「启用 **双盲并行研究模式**：不要先给 Codex 看你的结论，你和 Codex 各自独立分析当前数据/代码并分别产出分支报告，完成后并排对比共识、分歧与下一步验证方案。」
- **结构化辩论**：
  > 「围绕『是否应该更换主模型/架构方案』启动 **结构化辩论模式**：Gemini 持正方，Codex 持反方，先双盲立论，再进行 2 轮有状态质证反驳，最后按实证证据裁决。」
- **Multi-Gemini × Multi-GPT Swarm 联动**：
  > 「我们在这个 `/swarm` 里联动 Duo-Team：请先把当前项目注册到 `team_swarm_sync`，让 Gemini Swarm 成员负责文献综述与文字定稿（编辑前用 `claim_files` 锁文件），用 `codex_spawn_batch` 拉起 2 路 GPT 负责实证脚本与 PPT 制作，完成后用 `team_swarm_relay(to_swarm)` 把 GPT 的结论和图表同步回 Swarm 留言板！」

---

## 6. 保姆级使用说明（工作台 5 大页签 / Swarm 联动 / 产物预览 / 项目隔离 / 自定义工作流）

在 Antigravity 中直接说 **「打开 Duo-Team 工作台」** 即可唤出右侧面板：

### 6.1 五大页签速览

1. **模型与策略**：
   - 顶部双引擎脉冲桥实时显示你当前的 **Google 订阅档位** 与 **ChatGPT 订阅档位**；
   - 选择 GPT 模型、动态推理强度、是否开启「强制锁定 / 智能路由」、角色级模型路由（规划/执行/评审）；
   - 一键切换 Google / ChatGPT 订阅档位并点击 **「按订阅一键优化」**；一键后台升级 Codex CLI；
   - 底部 **「六大协作模式特色与一键切换」** 卡片，一眼看清每种模式特色，点哪张切哪张。
2. **智能调度看板**：
   - 顶部常驻**当前模式特色提示条**，点击 **「自定义工作流」** 展开免写 JSON 的可视化工序配置器；
   - **「执行顺序流程图（从左到右按批次推进）」**：白话展示「第 1 批（同时做）→ 第 2 批（等前一批做完）」，标清每步是 `GPT` 还是 `Gemini` 以及 ⭐ 核心主线；窄侧边栏下标题自动完整换行，**点击任意节点即可原地展开**完整任务说明、前置依赖、产物预览与验收状态，支持顶栏一键「展开全部 / 收起全部」；
   - 一键 **「智能调度本波次」** 发车、**「验收并自愈」**、人工拍板（通过 / 打回），所有任务产出物均可直接点 **👁️ 预览**。
3. **GPT 编队（含 Swarm 联合状态 + Codex 详细追踪）**：
   - **运行中 / 待审批线程永远置顶**，最新线程在最上方，已完成旧线程自动折叠长输出；
   - 顶部展示 **Multi-Gemini × Multi-GPT Swarm 联动状态卡**（Gemini Swarm 成员、跨模型文件写锁、最新接力）与 **「同步给 Gemini Swarm」** 按钮；
   - 每个 GPT 卡片内含：
     - **🖼️ GPT 查看过的图片**：实时列出 GPT 打开看了哪些图，点击直接放大看；
     - **📦 本线程产出文件**：实时列出 GPT 产出的 PPT / Word / PDF / TeX / 图片 / 表格，点击 **预览** 直接看内容；
     - **详细思考与执行轨迹**：按步骤展示 `💭 思考 / ⚡ 命令 / ✏️ 改文件 / 🖼️ 看图片 / 🎨 生成图`，点开任意步骤展开完整输出或 Diff；
     - 支持**实时插话纠偏（Steer，回车即发）**、**全体广播（仅限本项目）**、**内联沙箱审批**与**历史线程断点续传（Resume）**。
4. **协作与辩论**：
   - 默认**最新消息置顶**（可一键切换正序），自动识别双盲研究与辩论记录切换左右双栏对照，支持人工直接写入指令或裁决。
5. **文件与备忘**：
   - 左栏 **「项目文件与必读资料」**：展示 **项目内容一览**（代码/文档/数据文件统计）与 **📦 近期产出文件一键预览条**；文件树中任意文件可一键 **预览** 或 **⭐ 设为必读**（设为必读后 Gemini 与 GPT 每次干活都会优先阅读）；
   - 右栏 **「团队共享备忘录」**：用白话分类（`📌 已定方案` / `⚠️ 踩过的坑` / `📊 数据口径` / `📏 约定规则`）记录两个 AI 共同遵守的结论，支持全文检索、置顶与自动同步 `memory.md`。

### 6.2 同目录智能复用与跨主题隔离（如「提案大赛 PPT」vs「实证研究」）
- **同一项目的不同协作阶段（默认复用不丢记忆）**：在同一工作目录内直接协作或调用 `team_project_init`，系统会自动复用该目录已有的项目账本与共享记忆，绝不会因阶段名微调而误拆成新项目。
- **同目录下彻底隔离完全无关的新主题**：点击工作台左上角项目下拉框旁的 **`+ 新建项目`**，输入独立名称（例如 `提案大赛 PPT`），勾选 **「独立账本（与同目录现有项目彻底隔离）」**（或 API 显式传入 `forceNew: true`），点 **「创建并切换」**；系统会在 `.duo-team/projects/<id>/` 建立独立数据库与备忘录——任务看板、GPT 线程、全体广播与共享备忘 100% 隔离，绝不串台！

### 6.3 如何零基础配置「自定义工作流」？
1. 在看板页点工具栏的 **「自定义工作流」**（或在模型页点击「自定义工作流」卡片）；
2. 可先点 **「计量论文流 / 全栈 TDD 流 / 深度调研流」** 载入现成范本，或直接逐行修改每个阶段的标题、执行模型、复核人与自动验收命令；
3. **想让两个阶段并行？** 只要让它们勾选**同一个前置依赖芯片**（例如 S2 和 S3 都勾 `✓ S1`），调度器就会等 S1 完成后自动并行拉起 S2 和 S3；
4. 点击 **「保存并立即套用到看板」**，即可保存模板并一次性生成整套任务图！

---

## 7. 典型场景实战手册（学术科研 / 软件工程 / PPT 与复杂多任务）

- **学术科研与计量经济学（`duo-research` Skill）**：支持 Python / R / Stata / LaTeX / Word / PDF / PPT / Excel。把数据字典设「必读」→ `parallel_research` 双盲设计识别策略 → `co_create` 或自定义「计量论文流」推进实证回归与画图 → 在工作台直接点开预览生成的图表、`.tex` 与已编译 `.pdf` → 投稿前用 `debate` 模拟顶刊审稿人逐条压测。
- **软件工程与全栈开发（`duo-dev` Skill）**：`plan_execute` 架构评审 → `autonomous_team` 多波次自动开 Git Worktree 并行编码 → 异步 `team_self_heal` 跑测试自动自愈返工 → 点开 GPT 轨迹直接审查每步命令输出与文件 Diff。
- **PPT / 报告制作与视觉核验**：让 Gemini Swarm 负责调研和文案大纲、GPT 负责写脚本生成 `.pptx` / 图表并调用 `imageView` 检查排版——你可以在工作台实时看到 GPT 正在查看哪张渲染图，并在完成后直接逐页预览整个 `.pptx` 和 `.docx`！

---

## 8. 自定义工作流 JSON 规范（可视化免写，也支持代码化）

工作台配置器会自动帮你生成标准 JSON 存入 `<workspace>/.duo-team/workflows/<presetId>.json`，也可以直接手写放进 Git 供团队复用：

```json
{
  "id": "econ-empirical-paper",
  "name": "计量实证论文标准流水线",
  "description": "数据审计 → 基准回归与稳健性检验 → 顶刊审稿人挑刺 → 论文定稿",
  "maxReworks": 3,
  "roleModels": {
    "planner": { "model": null, "effort": "high" },
    "executor": { "model": null, "effort": "high" },
    "reviewer": { "model": null, "effort": "xhigh" }
  },
  "stages": [
    {
      "id": "S1",
      "title": "原始面板数据质量审计与描述性统计",
      "owner": "codex",
      "reviewer": "gemini",
      "dependsOn": [],
      "verifyCommand": "python3 scripts/01_audit.py",
      "artifacts": ["output/data_audit.md", "output/table1.tex"]
    },
    {
      "id": "S2",
      "title": "基准 DID 回归与事件研究法绘图",
      "owner": "codex",
      "reviewer": "gemini",
      "dependsOn": ["S1"],
      "verifyCommand": "python3 scripts/02_did.py",
      "artifacts": ["output/table2_main.tex", "output/fig1_event.png"]
    },
    {
      "id": "S3",
      "title": "Gemini 撰写实证分析 + Codex 模拟审稿终审",
      "owner": "gemini",
      "reviewer": "codex",
      "dependsOn": ["S2"],
      "artifacts": ["manuscript/section4.tex"]
    }
  ]
}
```

---

## 9. 完整 35 个 MCP 工具清单

<details>
<summary>点击展开查看全部 35 个已注册 MCP 工具</summary>

### A. Codex App-Server 控制与并发编队（7 个）
| 工具名 | 作用说明 |
| :--- | :--- |
| `codex_status` | 检查 Codex 连接态、自动识别的 ChatGPT 档位、主/次双窗口余量、双订阅协同建议、模型目录与锁模配置 |
| `codex_spawn` | 拉起单个真实 Codex 线程（自动按 `cwd` 归属/新建项目，严格遵守并发上限与模型锁） |
| `codex_spawn_batch` | 并发拉起 1～8 路独立角色/模型/Worktree 的 GPT Subagent（`Promise.allSettled` 防部分失败丢线程） |
| `codex_broadcast` | 仅向指定项目的活跃 GPT 线程广播纠偏指令或全部中断（严格项目隔离） |
| `codex_wait` | 等待一个或多个异步 Codex 线程完成或进入 `waiting_approval` |
| `codex_message` | 发送续聊或实时插话（运行中触发 `turn/steer`，空闲/重启后自动还原 `projectId` 并 `thread/resume`） |
| `codex_control` | `interrupt` 中止单线程，或 `approve / approve_session / decline / cancel` 处理沙箱审批 |

### B. Multi-Gemini × Multi-GPT Swarm 混合蜂群桥（2 个）
| 工具名 | 作用说明 |
| :--- | :--- |
| `team_swarm_sync` | 注册/更新 Swarm 成员、原子认领/续租/释放跨模型文件锁（支持目录↔子文件重叠检测与 15 分钟 TTL 自动回收）、严格边界同步 `plan.json` |
| `team_swarm_relay` | `to_gpt`（带文件锁提示向 GPT 发指令）与 `to_swarm`（支持 **`waitForEvent: true` 事件驱动唤醒**与未读队列消费，汇总产出与 `Screenshot:` 行） |

### C. 项目账本、智能 DAG 调度、科研台账与 Worktree 合并（12 个）
| 工具名 | 作用说明 |
| :--- | :--- |
| `team_project_init` | 原地初始化或强制新建（`forceNew: true`）完全隔离的项目账本（支持同目录多独立项目） |
| `team_project_manage` | **项目管理中心**（`list / rename / delete / merge`）：汇总统计、重命名、安全删除（不伤业务代码）与事务级无损合并两个项目（防任务 ID 冲突 + 去重记忆 + 热迁移线程） |
| `team_board_read` | 读取项目全貌（任务 DAG、最新消息、持久化运行记录、Swarm 状态与共享记忆） |
| `team_task_upsert` | 创建或更新任务节点（负责人、复核人、前置依赖、验收标准、验证命令、产物列表） |
| `team_message_post` | 在协作流发布结构化记录（`plan / challenge / proposal / review / rework / rebuttal / verdict / human_note / system`） |
| `team_verify_task` | **VerifyGuard 沙箱化验收**：命令风险分级、`shell: false` 直接参数执行、敏感变量剥离、macOS Seatbelt 沙箱、白名单放行与流式 SHA-256 核对 |
| `team_schedule_plan` | 依赖环检测、Kahn 拓扑分批、关键路径、停滞看门狗与订阅档位自适应路由建议 |
| `team_auto_dispatch` | **SQLite 原子认领（防并发重派 + 失败回滚）**，按并发上限派发就绪 Codex 任务并自动注入置顶记忆、必读文件与 Git Worktree |
| `team_self_heal` | 沙箱验收 + 失败自动打回原 Codex 线程自愈修复，遇风险命令暂停审批不浪费返工次数 |
| `team_workflow_preset` | 管理并套用 `.duo-team/workflows/*.json` 自定义工作流（`list / save / apply`） |
| `team_research_log` | **AI 科研实验与参考文献核验台账**（`add / list / compare / verify_citation / export_md`）：回归指标对比、DOI 核验、导出可复现审计报告 |
| `team_worktree_manage` | **Git Worktree 审查与安全合并向导**（`list / diff / merge / cleanup`）：统一 Diff 审查、`--no-ff`/`--squash` 合并、冲突自动回滚保护主分支 |
| `open_workbench` | 在 Antigravity 侧边栏打开 Duo-Team 原生内嵌工作台 |

### D. 共享记忆与项目感知（4 个）
| 工具名 | 作用说明 |
| :--- | :--- |
| `team_memory` | 直接读写项目专属 `memory.md`（原子落盘防并发损坏） |
| `team_memory_search` | 基于 SQLite FTS5 + 子串混合检索结构化备忘录 |
| `team_memory_add` | 事务级新增/置顶/删除结构化备忘（`decision / pitfall / fact / convention`）并自动双向同步 `memory.md` |
| `team_project_map` | 生成代码/科研结构地图、目录树、Git 变更与本机工具链探测 |

### E. 工作台前端专属交互与预览工具（10 个，`visibility: ["app"]`）
| 工具名 | 作用说明 |
| :--- | :--- |
| `ui_dashboard_state` | 拉取项目隔离的实时工作台快照，支持 `knownRevision` 增量跳过未变化轮询 |
| `ui_update_model_config` | 更新模型/推理锁、角色路由、协作模式、语言、并发上限及双平台订阅档位（支持 `applyTierDefaults` 一键优化） |
| `ui_human_decision` | 提交人工拍板（通过 / 打回返工 / 暂停阻塞） |
| `ui_approve_verify` | 一键单次放行或将待审批验收命令加入项目白名单并立即在沙箱中复验 |
| `ui_check_codex_update` | 无锁检测最新 Codex CLI 版本（semver 比较） |
| `ui_upgrade_codex_cli` | 带同步锁与 5 分钟超时保护的后台异步 CLI 升级器，升级后自动无感重连 |
| `ui_toggle_pin_file` | 在文件树中一键设置/取消「双模型必读资料」 |
| `ui_workspace_inspect` | 刷新项目文件树、项目内容统计、近期产出文件列表、Git 状态与本机工具链 |
| `ui_thread_activity_detail` | 按需加载某条 GPT 执行步骤的完整命令 stdout/stderr、文件 Diff、推理全文或图片路径 |
| `ui_preview_artifact` | 安全内置多格式预览器（图片 / PPTX / DOCX / PDF / LaTeX / CSV / XLSX / Markdown / 代码） |

</details>

---

## 10. 目录结构、开发测试、安全隐私与常见问题（FAQ）

### 10.1 目录结构

```text
duo-team/
├── plugin.json                         # Antigravity 插件清单（v0.7.0）
├── mcp_config.json                     # 跨平台 MCP Server 启动配置
├── bin/duo-team-server                 # 智能 Node >= 22.5 探测器与入口
├── install.sh                          # 一键构建并软链挂载到 Antigravity
├── docs/
│   └── case-study-dogfooding.md        # 用 Duo-Team 开发 v0.7.0 的真实全流程实录
├── benchmarks/
│   ├── README.md                       # 公开四领域 Benchmark 复现指南
│   ├── RESULTS.md                      # 12 场真实隔离对决 + 5,000-LOC 实测成绩单
│   ├── evaluate.mjs                    # 零 LLM 裁判偏差的确定性自动评分器
│   ├── generate-fixtures.mjs           # 固定种子数据与任务夹具生成器
│   └── tasks/01..04                    # 科研 / 工程并发 / 数据→PPT / 五文件对抗审计任务
├── rules/AGENTS.md                     # 常驻铁律（中文优先、智能同目录复用、显式跨主题隔离）
├── skills/
│   ├── duo-orchestrate/SKILL.md        # 6 大模式、智能调度与多开编队总控 Skill
│   ├── duo-swarm/SKILL.md              # Antigravity /swarm × Duo-Team 混合蜂群 Skill
│   ├── duo-research/SKILL.md           # 学术科研、计量经济与出版级文档 Skill
│   └── duo-dev/SKILL.md                # 架构评审、Git Worktree 并行开发与 CR Skill
├── agents/independent-reviewer.md      # 无锚定偏见的 Gemini 独立审稿/双盲/辩论子代理
├── server/src/
│   ├── index.ts                        # MCP Server（35 工具 + 原子调度 + 冷启对账 + 429 熔断 + 审批看门狗）
│   ├── codex/client.ts                 # 官方 codex app-server 多路复用桥 & 冷热轨迹 & 崩溃回收
│   ├── codex/updater.ts                # 无锁版本检测与带超时保护的异步 CLI 升级器
│   ├── ledger/verify-guard.ts          # VerifyGuard 命令风险分级、环境变量剥离与 Seatbelt 沙箱
│   ├── ledger/worktree.ts              # Git Worktree 审查、统一 Diff 与冲突自动回滚合并引擎
│   ├── ledger/store.ts                 # node:sqlite WAL 账本、原子认领、租约锁、FTS5 与科研实验台账
│   ├── ledger/preview.ts               # 多格式安全预览引擎（图片/PPTX/DOCX/PDF/LaTeX/表格）
│   ├── ledger/workspace.ts             # 项目树、结构地图、Git 与工具链探测
│   ├── scheduler/engine.ts             # DAG 拓扑分批、关键路径、返工上限拦截、看门狗与自愈引擎
│   ├── scheduler/subscriptions.ts      # Google × ChatGPT 全档位订阅适配与双窗口配额解析
│   ├── swarm/bridge.ts                 # Swarm 严格边界 plan.json 同步、目录重叠锁检测与摘要生成
│   └── tests/                          # 28 项自动化测试（含 8 大类故障注入、项目管理合并、双线程压测与 E2E）
└── ui/src/
    ├── App.tsx                         # React 19 MCP App 嵌入式工作台（6 大页签 + 可点击展开 DAG）
    ├── components/SwarmFlowGraph.tsx   # Swarm 风格交互式关系图与时间轴信息流回放（导出 PNG/SVG）
    ├── components/ProjectManagerModal.tsx # 项目管理中心弹窗（重命名 / 安全删除 / 无损合并）
    ├── components/ArtifactPreviewModal.tsx # 内置多格式文件预览弹窗
    └── styles.css                      # 非线性弹簧动效与高对比度双引擎设计系统
```

### 10.2 开发与测试

```bash
npm run typecheck   # Server + UI 全量类型检查
npm run build       # 编译 Server + Vite 单文件工作台 HTML
npm test            # 运行全部 28 项自动化测试（含 8 大类 Chaos 故障注入、项目删除与无损合并、SIGKILL 崩溃恢复、MCP 冷启对账、429 熔断、双线程 SQLite 压测与真实 Git Worktree 合并）
```

### 10.3 安全与隐私保证
- **零凭证落盘**：不采集、不存储、不转发任何 OAuth Token 或 API Key；拉起 Codex 与验收命令时均主动剥离敏感密钥环境变量。
- **VerifyGuard 沙箱化验收**：标准命令 `shell: false` 直接参数执行，高危命令硬拦截，自定义/内联命令强制人工审批，macOS 默认套用 Seatbelt 沙箱（禁外网与敏感目录读取）。
- **预览器多层安全隔离**：`realpath` 工作区边界强校验、敏感凭证文件黑名单（`.env` / `*.pem` / `*.key` / `id_rsa`）、Zip Bomb 上限、SVG 防脚本 `<img>` 渲染与大文件 256KB 分段读防 OOM。

### 10.4 常见问题（FAQ）
- **Q：会不会扣我的 OpenAI API 余额？** 不会，启动子进程时已显式清除 `OPENAI_API_KEY` 与 `CODEX_API_KEY`，强制走 `codex login` 的 ChatGPT 订阅会话。
- **Q：为什么只看到几个旧模型？** 在工作台「模型与策略」点「检查 CLI 更新 → 更新 CLI」，升级完成后会自动重连并分页拉取账号下的全部最新模型与推理档位。
- **Q：我在同一个文件夹做两件不同的事（如论文和 PPT）会混吗？** 不会！点击顶部 `+ 新建项目`，输入不同的项目名并保持「独立账本」开启，即可在同一目录下拥有完全隔离的看板、GPT 线程和备忘录。

### 演进路线图（Roadmap）
- [x] **v0.1 ~ v0.4**：官方 `codex app-server` 多路复用桥 + 内嵌 MCP App 工作台 + 智能 DAG 调度与自愈 + SQLite FTS5 备忘 + 全档位双订阅适配 + 可视化自定义工作流
- [x] **v0.5**：Antigravity `/swarm` × Duo-Team 混合蜂群通信桥 + Codex 级详细思考/执行轨迹 + 多格式内置安全预览器（图片/PPTX/DOCX/PDF/LaTeX/CSV/XLSX）+ 严格跨项目隔离
- [x] **v0.6**：VerifyGuard 沙箱验收与白名单审批 + SQLite 原子任务认领 + 规范路径/目录重叠/TTL 租约文件锁 + 事件驱动 GPT→Swarm 唤醒 + AI 科研实验与参考文献核验台账 + Git Worktree Diff 审查与冲突自动回滚合并向导
- [x] **v0.7**：崩溃恢复与冷启对账内核 + 429/0% 额度即时熔断器与审批超时看门狗 + 8 大类 Chaos 故障注入套件（28/28 全绿）+ [真实 Dogfooding 全流程实录](./docs/case-study-dogfooding.md) + [四领域公开可复现 Benchmark 实测报告](./benchmarks/RESULTS.md) + 窄屏可点击展开 DAG 与同目录默认复用记忆
- [x] **v0.8**：正式品牌重塑为 CrossCanto · 交鸣（「和而不同，协作求真」）+ 全新复调 Logo + Swarm 风格交互式关系图与时间轴信息流回放 + 项目管理中心（重命名 / 安全删除 / 事务级无损合并）
- [x] **v0.9（当前版本 · `v0.9.1`）**：**工业级 UI 精修**——零依赖 `1.65px` 统一线性 SVG 图标库（全站去 Emoji）+ **`oklch()` 5 套感知均匀主题引擎**（跟随宿主 / 纸墨 Paper / 黑曜 Obsidian / 苍松 Grove / 鸢尾 Iris）+ **行级 Diff & PPTX/PDF/DOCX/LaTeX/图片/表格原地批注 → 悬浮 Chip 返工队列一键打回** + **三态紧凑编队雷达（`置顶 / 活跃 / 已沉淀`）与无竞态跨项目草稿持久化**（详见 [`CHANGELOG.md`](./CHANGELOG.md)）
- [ ] **v1.0（规划中）**：Portable Handoff 跨模型无损交接包、波次前自动 Checkpoint 一键回滚、Provider Adapter / ACP 抽象与跨平台 Linux/Windows 沙箱

---

## License

[MIT](./LICENSE) © 2026 ZhangXY-sdu
