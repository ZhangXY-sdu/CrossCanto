<p align="center">
  <img src="assets/logo.svg" width="96" height="96" alt="Duo-Team Logo" />
</p>

<h1 align="center">Duo-Team</h1>

<p align="center">
  <strong>订阅制原生 Multi-Gemini（Antigravity + Swarm）× Multi-GPT（OpenAI Codex CLI）双强多 Agent 协作工作台</strong><br/>
  $0 额外 API 费用 · 官方协议直连 · Swarm 混合蜂群通信 · Codex 级详细思考追踪 & 多格式内置预览 · 严格跨项目隔离 · 全档位双订阅适配 · 6 大协作模式
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-0.5.0-4f46e5?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/Extra%20API%20Cost-%240-10b981?style=flat-square" alt="Zero Extra API Cost" />
  <img src="https://img.shields.io/badge/Multi--Agent-Gemini%20Swarm%20%C3%97%20GPT%20Codex-6366f1?style=flat-square" alt="Hybrid Swarm" />
  <img src="https://img.shields.io/badge/MCP%20Tools-32%20Ready-0ea5e9?style=flat-square" alt="32 MCP Tools" />
  <img src="https://img.shields.io/badge/Node-%3E%3D22.5%20(node%3Asqlite)-339933?style=flat-square" alt="Node 22.5+" />
  <img src="https://img.shields.io/badge/License-MIT-f59e0b?style=flat-square" alt="MIT License" />
</p>

---

## 目录

1. [一句话让 AI 帮你自动安装（最推荐！）](#1-一句话让-ai-帮你自动安装最推荐)
2. [核心特色总览（v0.5.0 亮点）](#2-核心特色总览v050-亮点)
3. [设计哲学、订阅合规与全档位双订阅适配矩阵](#3-设计哲学订阅合规与全档位双订阅适配矩阵)
4. [技术路线与系统架构](#4-技术路线与系统架构)
5. [六大协作模式深度对比与实战 Prompt](#5-六大协作模式深度对比与实战-prompt)
6. [保姆级使用说明（工作台 5 大页签 / Swarm 联动 / 产物预览 / 项目隔离 / 自定义工作流）](#6-保姆级使用说明工作台-5-大页签--swarm-联动--产物预览--项目隔离--自定义工作流)
7. [典型场景实战手册（学术科研 / 软件工程 / PPT 与复杂多任务）](#7-典型场景实战手册学术科研--软件工程--ppt-与复杂多任务)
8. [自定义工作流 JSON 规范（可视化免写，也支持代码化）](#8-自定义工作流-json-规范可视化免写也支持代码化)
9. [完整 32 个 MCP 工具清单](#9-完整-32-个-mcp-工具清单)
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
请帮我安装并配置 Duo-Team 插件（https://github.com/ZhangXY-sdu/duo-team.git）：
1. 先检查本机 Node.js 版本是否 >= 22.5.0，以及是否已安装并登录 OpenAI Codex CLI（codex --version && codex login status），若缺少请提示我安装步骤；
2. 将仓库克隆到合适目录（如 ~/Documents/duo-team），运行 ./install.sh 完成依赖安装、构建并软链挂载到 ~/.gemini/config/plugins/duo-team；
3. 安装完成后请帮我验证插件是否就绪，并直接打开 Duo-Team 可视化工作台给我看！
```

### 方式 B：终端手动一键安装（3 条命令）

```bash
git clone https://github.com/ZhangXY-sdu/duo-team.git
cd duo-team
./install.sh
```

`install.sh` 会自动完成 Node 版本校验、`npm ci && npm run build`、赋予 `bin/duo-team-server` 执行权限，并软链挂载至 `~/.gemini/config/plugins/duo-team`。完成后在 **Antigravity → Plugins Manager** 刷新（或重启一次），即可看到 **Duo-Team** 暴露全部 **32 个 MCP 工具**。

---

## 2. 核心特色总览（v0.5.0 亮点）

- **$0 额外 API 费用 · 官方协议直连**：Antigravity 保持交互式宿主，`codex app-server --listen stdio://` 强制剥离 `OPENAI_API_KEY` / `CODEX_API_KEY`，100% 复用已有 Google AI + ChatGPT 个人或团队订阅，合规零封号风险。
- **真正 Multi-Gemini × Multi-GPT 混合蜂群（Swarm Bridge）**：无缝打通 Antigravity 原生 `/swarm`（多 Gemini Worker 共享留言板）与 Duo-Team（多 GPT Codex 并发编队），提供**跨模型原子文件写锁（`claim_files`）**、Swarm ↔ GPT 双向接力（`team_swarm_relay`）、Swarm Overview `plan.json` 同步与 `Screenshot:` 视觉回报。
- **Codex 级详细思考与执行过程追踪**：完整接入官方 `codex app-server` 事件流，逐条可视化展示 GPT 的 `💭 思考`、`⚡ 命令输出`、`✏️ 文件 Diff`、`🖼️ 正在查看的图片（imageView）`、`🎨 生成图片`、`🔍 搜索` 与 `🔧 工具调用`；冷热分离按需加载详情，轮询丝滑零卡顿。
- **多格式产出物内置安全预览器（无需切软件！）**：GPT 刚产出的 **PPT（`.pptx` 封面缩略图 + 逐页幻灯片/备注翻页）**、**Word（`.docx` 标题/正文/表格排版）**、**PDF（前 4 页高清渲染翻页 + 文本提取）**、**LaTeX（`.tex` 章节大纲 + 点击插图直览 + 一键预览已编译 PDF）**、**图片（PNG/JPG/WebP/SVG）**、**表格（CSV/XLSX 前 50 行）** 全都能在工作台直接预览，并内置路径穿越、`.env`/密钥黑名单、Zip Bomb 与 OOM 防护。
- **严格跨项目隔离 + 同目录多独立项目**：彻底杜绝不同任务串台——多项目时漏传 `project` 硬拦截；传新目录 `cwd` 自动建独立项目；同一文件夹下按不同项目名或点顶部 **`+ 新建项目`**（勾选独立账本），可在 `.duo-team/projects/<id>/` 下建立完全隔离的账本（如把「提案大赛 PPT」和「实证研究」彻底分开），GPT 编队、审批和全体广播均严格按项目隔离。
- **全档位双订阅智能适配**：自动识别 `ChatGPT Go / Plus / Pro / Team / Edu / Enterprise` 与主/次双周期配额（如 Plus 5 小时滚动窗口 + 7 天周限额），搭配 `Google AI Free / Pro / Ultra / Workspace` 一键优化并发上限、推理天花板钳位与双端分工策略。
- **免写 JSON 的可视化自定义工作流 + 6 大模式特色卡片**：在工作台直接一两句话看懂 6 种模式特色并一键切换；自定义工作流内置「计量论文 / 全栈 TDD / 深度调研」范本、可视化阶段表单与点选前置依赖芯片，一键保存并批量生成任务图。
- **双速增量自动同步 & 白话化面板**：运行中 1.2s / 空闲 3s 静默同步，服务端 `knownRevision` 增量跳过未变化轮询（<50 字节），切窗即刷；GPT 新线程自动置顶、旧输出自动折叠；看板「执行顺序流程图」与「文件与备忘」全面说人话。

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
        UI["🎨 Duo-Team MCP App 内嵌工作台（v0.5.0）\n（React 19 单文件 · 1.2s/3s 增量同步 · 内置预览弹窗）"]
    end

    subgraph Server["Duo-Team MCP Server（Node >= 22.5 · 32 Tools）"]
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
    Gemini <-->|32 MCP Tools| Server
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
   - **「执行顺序流程图（从左到右按批次推进）」**：白话展示「第 1 批（同时做）→ 第 2 批（等前一批做完）」，标清每步是 `GPT` 还是 `Gemini` 以及 ⭐ 核心主线；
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

### 6.2 如何在同一个文件夹里彻底隔离不同任务（如「提案大赛 PPT」vs「实证研究」）？
- 点击工作台左上角项目下拉框旁的 **`+ 新建项目`**；
- 输入独立名称（例如 `提案大赛 PPT`），路径可直接沿用当前文件夹或填新文件夹，保持 **「独立账本」** 开启，点 **「创建并切换」**；
- 系统会自动在 `.duo-team/projects/<id>/` 建立独立数据库与备忘录——任务看板、GPT 线程、全体广播与共享备忘完全隔离，绝不串台！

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

## 9. 完整 32 个 MCP 工具清单

<details>
<summary>点击展开查看全部 32 个已注册 MCP 工具</summary>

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
| `team_swarm_sync` | 注册/更新 Antigravity Swarm 成员、原子认领/释放跨模型文件写锁（`claim_files`/`release_files`）、查看混合名册、同步 Swarm `plan.json` |
| `team_swarm_relay` | `to_gpt`（Gemini Swarm 成员定向给 GPT 发指令/插话并附带文件锁保护）与 `to_swarm`（汇总 GPT 进展、产出与 `Screenshot:` 行供发回 Swarm 留言板） |

### C. 项目账本、智能 DAG 调度与自定义工作流（10 个）
| 工具名 | 作用说明 |
| :--- | :--- |
| `team_project_init` | 原地初始化或强制新建（`forceNew: true`）完全隔离的项目账本（支持同目录多独立项目） |
| `team_board_read` | 读取项目全貌（任务 DAG、最新消息、持久化运行记录、Swarm 状态与共享记忆） |
| `team_task_upsert` | 创建或更新任务节点（负责人、复核人、前置依赖、验收标准、验证命令、产物列表） |
| `team_message_post` | 在协作流发布结构化记录（`plan / challenge / proposal / review / rework / rebuttal / verdict / human_note / system`） |
| `team_verify_task` | 非阻塞异步运行验证命令 + 流式 SHA-256 核对交付产物（带工作区边界安全校验） |
| `team_schedule_plan` | 依赖环检测、Kahn 拓扑分批、关键路径、停滞看门狗与订阅档位自适应路由建议 |
| `team_auto_dispatch` | 一键按并发上限派发当前批次就绪 Codex 任务，自动注入置顶记忆、必读文件、项目大纲与 Git Worktree |
| `team_self_heal` | 异步验收 + 失败自动将报错打回原 Codex 线程自愈修复，超返工上限自动升级 `awaiting_human` |
| `team_workflow_preset` | 管理并套用 `.duo-team/workflows/*.json` 自定义工作流（`list / save / apply`） |
| `open_workbench` | 在 Antigravity 侧边栏打开 Duo-Team 原生内嵌工作台 |

### D. 共享记忆与项目感知（4 个）
| 工具名 | 作用说明 |
| :--- | :--- |
| `team_memory` | 直接读写项目专属 `memory.md`（原子落盘防并发损坏） |
| `team_memory_search` | 基于 SQLite FTS5 + 子串混合检索结构化备忘录 |
| `team_memory_add` | 事务级新增/置顶/删除结构化备忘（`decision / pitfall / fact / convention`）并自动双向同步 `memory.md` |
| `team_project_map` | 生成代码/科研结构地图、目录树、Git 变更与本机工具链探测 |

### E. 工作台前端专属交互与预览工具（9 个，`visibility: ["app"]`）
| 工具名 | 作用说明 |
| :--- | :--- |
| `ui_dashboard_state` | 拉取项目隔离的实时工作台快照，支持 `knownRevision` 增量跳过未变化轮询 |
| `ui_update_model_config` | 更新模型/推理锁、角色路由、协作模式、语言、并发上限及双平台订阅档位（支持 `applyTierDefaults` 一键优化） |
| `ui_human_decision` | 提交人工拍板（通过 / 打回返工 / 暂停阻塞） |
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
├── plugin.json                         # Antigravity 插件清单（v0.5.0）
├── mcp_config.json                     # 跨平台 MCP Server 启动配置
├── bin/duo-team-server                 # 智能 Node >= 22.5 探测器与入口
├── install.sh                          # 一键构建并软链挂载到 Antigravity
├── rules/AGENTS.md                     # 常驻铁律（中文优先、严格跨项目隔离、文件所有权）
├── skills/
│   ├── duo-orchestrate/SKILL.md        # 6 大模式、智能调度与多开编队总控 Skill
│   ├── duo-swarm/SKILL.md              # Antigravity /swarm × Duo-Team 混合蜂群 Skill
│   ├── duo-research/SKILL.md           # 学术科研、计量经济与出版级文档 Skill
│   └── duo-dev/SKILL.md                # 架构评审、Git Worktree 并行开发与 CR Skill
├── agents/independent-reviewer.md      # 无锚定偏见的 Gemini 独立审稿/双盲/辩论子代理
├── server/src/
│   ├── index.ts                        # MCP Server（32 个工具 + 增量同步 + 严格项目隔离）
│   ├── codex/client.ts                 # 官方 codex app-server 多路复用桥 & 冷热轨迹追踪
│   ├── codex/updater.ts                # 无锁版本检测与带超时保护的异步 CLI 升级器
│   ├── ledger/store.ts                 # node:sqlite WAL 账本、同目录多项目、FTS5、Swarm 状态与锁
│   ├── ledger/preview.ts               # 多格式安全预览引擎（图片/PPTX/DOCX/PDF/LaTeX/表格）
│   ├── ledger/workspace.ts             # 项目树、结构地图、Git 与工具链探测
│   ├── scheduler/engine.ts             # DAG 拓扑分批、关键路径、看门狗与自愈引擎
│   ├── scheduler/subscriptions.ts      # Google × ChatGPT 全档位订阅适配与双窗口配额解析
│   ├── swarm/bridge.ts                 # Swarm Overview plan.json 同步与留言板摘要生成
│   └── tests/                          # 13 项单元与全链路 E2E 自动化测试
└── ui/src/
    ├── App.tsx                         # React 19 MCP App 嵌入式工作台
    ├── components/ArtifactPreviewModal.tsx # 内置多格式文件预览弹窗
    └── styles.css                      # 非线性弹簧动效与高对比度双引擎设计系统
```

### 10.2 开发与测试

```bash
npm run typecheck   # Server + UI 全量类型检查
npm run build       # 编译 Server + Vite 单文件工作台 HTML
npm test            # 运行全部 13 项自动化测试（账本 / 协议桥 / 6 大模式 / 多订阅 / 项目隔离 / Swarm 与多格式预览安全）
```

### 10.3 安全与隐私保证
- **零凭证落盘**：不采集、不存储、不转发任何 OAuth Token 或 API Key；拉起 Codex 时主动剥离 `OPENAI_API_KEY` 与 `CODEX_API_KEY`。
- **100% 本地化**：所有账本、备忘与预览解析全在本地运行，零遥测、零云端中转。
- **预览器多层安全隔离**：`realpath` 工作区边界强校验、敏感凭证文件黑名单（`.env` / `*.pem` / `*.key` / `id_rsa`）、Zip Bomb 上限、SVG 防脚本 `<img>` 渲染与大文件 256KB 分段读防 OOM。

### 10.4 常见问题（FAQ）
- **Q：会不会扣我的 OpenAI API 余额？** 不会，启动子进程时已显式清除 `OPENAI_API_KEY` 与 `CODEX_API_KEY`，强制走 `codex login` 的 ChatGPT 订阅会话。
- **Q：为什么只看到几个旧模型？** 在工作台「模型与策略」点「检查 CLI 更新 → 更新 CLI」，升级完成后会自动重连并分页拉取账号下的全部最新模型与推理档位。
- **Q：我在同一个文件夹做两件不同的事（如论文和 PPT）会混吗？** 不会！点击顶部 `+ 新建项目`，输入不同的项目名并保持「独立账本」开启，即可在同一目录下拥有完全隔离的看板、GPT 线程和备忘录。

### 演进路线图（Roadmap）
- [x] **v0.1 ~ v0.3**：官方 `codex app-server` 多路复用桥 + 内嵌 MCP App 工作台 + 无锁升级器 + 中文优先与多开编队
- [x] **v0.4**：智能 DAG 调度与自愈 + SQLite FTS5 备忘 + 全档位双订阅适配 + 可视化自定义工作流配置器 + 6 模式卡片
- [x] **v0.5（当前版本）**：**Antigravity `/swarm` × Duo-Team 混合蜂群通信桥** + 跨模型文件写锁 + **Codex 级详细思考/执行轨迹** + **多格式内置安全预览器（图片/PPTX/DOCX/PDF/LaTeX/CSV/XLSX）** + 严格跨项目隔离 + 双速 `knownRevision` 增量同步 + 全面 P0 稳定性加固
- [ ] **v0.6（规划中）**：Worktree 一键可视化 Diff 合并向导、消息流分页与大仓库全异步索引优化

---

## License

[MIT](./LICENSE) © 2026 ZhangXY-sdu
