# 用 Duo-Team 开发 Duo-Team：`v0.7.0` 可靠性攻坚实录（Dogfooding Case Study）

> **摘要**：本文完整记录了我们**使用 Duo-Team 自身（Gemini + 真实本地 OpenAI Codex CLI）**完成 `Duo-Team v0.7.0`（Reliability-driven Development：崩溃恢复内核 + 8 组全面故障注入测试）的全流程实证记录。
> 过程中未做任何模拟演出，完整保留真实项目账本（`projectId: d6a00a50`）、任务 DAG、双向跨模型挑刺与返工闭环、实时 `turn/steer` 纠偏、隔离 Git Worktree 审查合并、VerifyGuard macOS Seatbelt 沙箱验收与真实发现的工程避坑。

---

## 1. 协作编排与 DAG 拓扑

- **项目模式**：`plan_execute`（规划 → 跨模型架构挑刺 → 波次并发执行 → 跨模型评审返工 → 沙箱验收 → 安全合并）
- **模型编队**：
  - **规划主控与独立代码评审**：Gemini（Antigravity 宿主）
  - **架构挑刺评审**：OpenAI Codex `gpt-6.2-astra`（`high`，只读沙箱 `read-only`）
  - **主力代码与测试实现**：OpenAI Codex `gpt-6.2-sol`（`xhigh`，隔离 Git Worktree `workspace-write`）

```mermaid
flowchart LR
    P["📋 Gemini 架构提案<br/>(M-29ac2eb9)"] --> C["🔍 Codex 只读架构挑刺<br/>gpt-6.2-astra · 01a2347e<br/>(抓出 4 个隐蔽竞态)"]
    C --> M["📌 冻结共识写入共享记忆<br/>(MEM-5A081C)"]
    M --> T1["⚡ Wave 1 · T1 内核加固<br/>Codex Worktree duo-team/t1<br/>(gpt-6.2-sol · 01a23483)"]
    T1 --> R1["🔎 Gemini 独立 CR<br/>(抓出 2 个 P1/P2 边界缺陷)"]
    R1 --> RW1["🔧 Codex 同线程返工<br/>(7c61c52) → Squash 合入 main (2313531)"]
    RW1 --> T2["🧪 Wave 2 · T2 故障注入套件<br/>Codex Worktree duo-team/t2<br/>(gpt-6.2-sol · 01a23497)"]
    T2 --> ST["🎯 实时 turn/steer 纠偏<br/>(停滞 4min 一句唤醒)"]
    ST --> M2["✅ VerifyGuard 沙箱 27/27 全绿<br/>--no-ff 合入 main (7cfc0f3)"]
    M2 --> T3["📄 Wave 3 · T3 导出实录<br/>(docs/case-study-dogfooding.md)"]
```

---

## 2. 双向跨模型“真纠错”实证（不是客套，而是真抓 Bug）

### 2.1 规划阶段：Codex 只读挑刺抓出 Gemini 方案里的 4 个隐蔽竞态
在动一行代码之前，Gemini 将 `v0.7.0` 方案发给只读 Codex 线程 `01a2347e`（`gpt-6.2-astra`）审查，Codex 在 63 秒内通读 4 个核心文件后精准指出（账本消息 `M-71db937b`）：

1. **旧事件覆写新任务**：`spawnTask` 可能在返回前就触发了终态/崩溃事件，外层派发器返回后若无条件 `updateTask({ status: "running" })`，会把已失败任务强行写回 `running`。
   - **落地修正**：全链路透传 `claimToken`，线程绑定 `bindTaskThread` 与失败回收 `recoverTaskFromThreadFailure` 均以 SQL `WHERE id = ? AND status = 'running' AND claim_token = ?` 原子守卫，并显式区分人工停止（`interruptedByUser: true`）与异常崩溃。
2. **冷启对账误杀启动中任务**：`bridge.listThreads()` 包含已结束线程，且仅靠全局计数 `inFlightSpawns` 无法定位具体正在启动中的任务。
   - **落地修正**：维护实例级 `serverInstanceId` 与精确的 `inFlightTaskIds` 集合，对账只将 `running`/`waiting_approval` 视为存活线程，跳过租约未过期的启动中任务。
3. **返工上限口径分裂 & 60 秒额度缓存滞后**：调度器对超限返工任务只告警不剔除；429 发生后可能被 60s 缓存重新解封。
   - **落地修正**：`analyzeSchedule` 与 `claimReadyTasks` 统一拦截 `rework_count >= max_reworks`；新增账户级 `quotaCircuitOpenUntil` 熔断器，429 立即清缓存并按重置时间或 60s 熔断。
4. **审批超时竞态**：审批计时器触发时必须二次复核精确 `approvalId` 仍处于挂起态，防止刚放行就被误升级。

### 2.2 编码评审阶段：Gemini 独立 CR 反抓出 Codex `T1` 补丁的 2 个隐蔽缺陷
Codex 线程 `01a23483`（`gpt-6.2-sol`）在隔离 Worktree `duo-team/t1` 提交首版 `c067319`（4 文件 +373/-88 行）并通过 17/17 既有测试。Gemini 逐行审阅完整 Diff 后发现 **2 处真实缺陷**（账本消息 `M-b2be727d`）：

1. **[P1] `isRateLimitError` 短路漏判**（`server/src/codex/client.ts`）：原实现 `error.cause ? isRateLimitError(error.cause) : pattern.test(error.message)` 在 `Error` 带有不含关键词的 `cause` 时会直接跳过对 `error.message` 的检测。
2. **[P2] `turn/start` RPC 超时误扣返工**（`server/src/codex/client.ts`）：RPC 超时抛出的 `Error` 没有 `cause`，导致尚未建 turn 的网络超时被误记一次 `reworkCount` 而未干净回滚到 `todo`。

Gemini 通过 `codex_message` 在**同一线程**退回定向返工；Codex 不仅在 95 秒内修复了两处缺陷，还顺带发现并排除了 **`account/rateLimits/read` RPC 方法名自身包含 `rateLimits` 导致普通断连误触发限流正则** 的隐蔽边界坑，追加提交 `7c61c52`！

### 2.3 执行监控阶段：实时 `turn/steer` 唤醒停滞线程
Wave 2 任务 `T2`（线程 `01a23497`）在 `xhigh` 推理档位进入长思考停滞超过 4 分钟无新动作。主控直接调用 `codex_message(steerIfRunning=true)` 发送实时插话引导（`83712b05`），线程在 **15 秒内**立即恢复执行，连续读取方法签名并产出了 581 行高密度故障注入套件 `server/src/tests/chaos-fault-injection.test.ts`（提交 `056577a`），复跑 3 次 27/27 全绿零抖动。

---

## 3. Git Worktree 隔离、安全合并与沙箱验收记录

| 任务 ID | 负责模型 | Worktree 分支 | 合并策略 | 主分支提交 | VerifyGuard 沙箱验收 | 最终状态 |
| :--- | :--- | :--- | :---: | :---: | :--- | :---: |
| **`T1`** | Codex (`gpt-6.2-sol`) | `duo-team/t1` | `--squash` | `2313531` | `safe_direct` · `sandboxed: true` · 17/17 通过 | `done` |
| **`UX`** | Gemini (实时响应用户反馈) | `main` | 直接提交 | `ab4ec96` | 17/17 通过（DAG 点击展开 + 同目录默认复用） | `done` |
| **`T2`** | Codex (`gpt-6.2-sol`) | `duo-team/t2` | `--no-ff` | `7cfc0f3` | `safe_direct` · `sandboxed: true` · **27/27 通过 (3.5s)** | `done` |
| **`T3`** | Gemini | `main` | — | 本实录 | 全量回归 + 零隐私扫描 | `done` |

### 8 大类故障注入实测通过清单（`server/src/tests/chaos-fault-injection.test.ts`）
全部在 `VerifyGuard` macOS Seatbelt 沙箱（`sandboxed: true`）中真实运行通过：

1. ✅ **故障 1（Codex SIGKILL 崩溃 + 人工中断区分）**：真实 `process.kill(pid, "SIGKILL")` 后原子回收 `rework`、`claimToken=null`、二次派发唯一完成；人工 `interrupt` 转 `awaiting_human` 且 `reworkCount=0` 不误重跑。
2. ✅ **故障 2（旧事件竞态：失败先于启动回复 + 旧回合重放）**：`bindTaskThread` 严防覆盖失败态，旧回合迟到通知无法回收新一轮认领。
3. ✅ **故障 3（MCP Server 冷启重启恢复）**：真实 `StdioClientTransport` 跨重启冷对账回收僵尸 `running` 任务，同时保护本实例租约仍有效的 `inFlight` 启动中任务不被误杀。
4. ✅ **故障 4（网络/RPC 超时断连）**：`turn/start` 丢包超时自动回滚至 `todo`（不扣返工），重连后正常完成。
5. ✅ **故障 5（额度耗尽 0% 与 429 限流熔断）**：额度归零零线程熔断；429 立即击穿 60 秒健康缓存阻止后续派发。
6. ✅ **故障 6（SQLite 双连接真并发压测）**：双 `worker_threads` 并发写同一 `ledger.sqlite` 争抢任务认领、文件锁、记忆与消息，零 `SQLITE_BUSY` 报错、零重复认领、行数精确一致。
7. ✅ **故障 7（Git Worktree 脏主分支拦截 + 合并冲突自动回滚）**：脏主分支拦截、冲突自动 `git merge --abort`（无残留 `MERGE_HEAD`）、解决后真实合并。
8. ✅ **故障 8（人工审批超时看门狗 + 审批中崩溃）**：超时自动取消待批并升级 `awaiting_human`；提前批准不被误取消；审批等待中子进程崩溃清空待批并安全恢复。

---

## 4. Dogfooding 顺带发现并立改的真实工程体验问题

用自己的产品开发自己，立刻暴露出 3 个靠写单测绝对看不出来的实战细节，已在本次迭代全部记录或修复：
1. **Worktree 依赖软链与 Vite 临时文件冲突**（已记录 `MEM-2B2142`）：新建 Git Worktree 不含 gitignored 的 `node_modules`，软链虽可跑 `tsc`/`node --test`，但 Vite 构建会尝试写入软链指向的主仓库外部路径（Codex 在 `T1` 沙箱中自动隔离临时依赖目录完成了自愈）。
2. **窄侧边栏下 DAG 节点标题被挤成单字省略**（已在 `ab4ec96` 修复）：改为可换行标题卡片 + 点击任意节点原地展开完整描述/依赖/验收态 + 顶栏「展开全部 / 收起全部」。
3. **同目录不同协作阶段被误拆成新项目导致丢失记忆**（已在 `ab4ec96` 修复）：将 `team_project_init` 改为**同目录默认复用已有项目与完整共享记忆**，仅在不同目录或显式传入 `forceNew: true` 时才新建独立隔离账本。
