# M3 实施规格书：产物时间线、Watchdog、`fork`、`model`、合流辅助

> **命名说明（波次 6，`f4025ce932`）**：本文是 M3 拍板当时的施工规格，正文中的 `swarm` / `Swarm*` 路径、文件名与符号名均为旧名，未随波次 6 改写，行号与代码清单按本文基线阅读。现行名称为 `crew` / `Crew*`（目录 `packages/contracts/src/crew/`、`apps/server/src/crew/`、`apps/web/src/components/crew/`，数据库文件 `crew.sqlite`），新旧对照见 [项目开发文档](./PROJECT_DEV.md) §5.6。

> **状态**：已拍板（#1A–#5A 全部通过，§5.3 补充允许 `forkFrom: "coordinator"`），进入施工。
> **实读基线**：`swarm-dev` 的 `e222f6e6fa`（本文所有行号均取自该提交，上游同步后须重新实读）。M2 面板取自 M2 工作树的未提交文件，仅作只读参考。
> **上游文档**：[PROJECT_DEV.md](./PROJECT_DEV.md)（ADR-002、ADR-003、§5 挂载点台账）、[M1_CREW_SPEC.md](./M1_CREW_SPEC.md)、[M2_CREW_UI_SPEC.md](./M2_CREW_UI_SPEC.md)。

---

## 0. 对任务描述的一处更正

任务描述要求 M3 编写「`user_version=2` 迁移脚本」。实读结果与此不符：M1 已经占用 `user_version = 2`（`apps/server/src/swarm/SwarmStore.ts:342-350`，v2 只做一件事：给 `swarm_members` 加 `last_delivered_seq` 列）。**M3 的迁移版本号定为 `user_version = 3`**，本文按 v3 设计。

---

## 1. 源码实读事实表

以下事实全部来自亲手实读，是 §3–§9 设计的依据。「含义」一列说明它对 M3 的约束。

### 1.1 Swarm 契约（`packages/contracts/src/swarm/`）

| 事实                                                                                                                                                                          | 位置                 | 对 M3 的含义                                                                                                                              |
| :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| WS 方法共 10 个：`list`、`get`、`create`、`add`、`dispatch`、`post`、`overview`、`stop`、`kill`、`subscribe`                                                                  | `rpc.ts:24-35`       | 新增方法必须同时进 `SWARM_WS_RPCS`（`:152-163`）与三张穷举表（`:165-200`）                                                                |
| 三张穷举表：`SWARM_WS_REQUIRED_SCOPES`（`:165-176`）、`SWARM_CLIENT_GUARDED_RPC_SCOPES`（`:179-187`，只登记变更类）、`SWARM_RPC_AGGREGATES`（`:189-200`）                     | `rpc.ts:165-200`     | 三张表都在 Swarm 命名空间内，新增方法**不需要改官方文件**                                                                                 |
| 官方三处只是展开：`clientRpcPermissions.ts:19`、`:117`；`apps/server/src/auth/RpcAuthorization.ts:3`、`:269`；`apps/server/src/observability/RpcInstrumentation.ts:3`、`:294` | 见左                 | 后两处带 `satisfies Readonly<Record<WsRpcMethod, …>>`（`RpcAuthorization.ts:270`、`RpcInstrumentation.ts:295`），漏登记会直接类型检查失败 |
| `SwarmTimelineEntry = { at, kind: screenshot\|artifact\|note, path: String, caption? }`                                                                                       | `types.ts:135-140`   | `path` 目前是任意字符串，没有任何约束                                                                                                     |
| `SwarmMember` 含 `providerInstanceId`、`model`、`options`、`worktreePath`、`childThreadId`、`status`、`lastActiveAt`                                                          | `types.ts:93-109`    | 没有模型变更、合流、基线相关字段                                                                                                          |
| `SwarmMcpAction` 已含 `model`；`SwarmMcpMemberSpec.forkFrom: Schema.optional(Schema.String)`                                                                                  | `mcp.ts:8-18`、`:35` | `model` 与 `fork` 的入口已预留，只需实现                                                                                                  |
| `SwarmMcpTarget = { role, providerInstanceId, model, options? }`，`role` 为必填                                                                                               | `mcp.ts:21-26`       | `model` 动作构造 target 时 `role` 必须取成员现有角色                                                                                      |
| `SwarmFailureCode` 共 12 个码                                                                                                                                                 | `types.ts:174-187`   | M3 不新增错误码，复用 `member_busy`、`invalid_request`、`forbidden_model`、`not_found`、`not_coordinator`                                 |

### 1.2 Swarm 服务端（`apps/server/src/swarm/`）

| 事实                                                                                                                                                                      | 位置                                                 | 对 M3 的含义                                         |
| :------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------- | :--------------------------------------------------- |
| `migrate` 每次打开都重放 `MIGRATION_STATEMENTS`（全部为 `CREATE … IF NOT EXISTS`），随后按 `user_version` 补列并写入 `PRAGMA user_version = 2`                            | `SwarmStore.ts:226-294`、`:336-357`                  | v3 须沿用「先重放建表、再按版本补列」的幂等结构      |
| `swarm_members` 表 14 列，无模型历史、无基线、无合流列                                                                                                                    | `SwarmStore.ts:245-263`                              | v3 需要加列，见 §9.1                                 |
| `SwarmMemberPatch` 只能改 `status`、`turnsUsed`、`boardCursorSeq`、`lastDeliveredSeq`、`lastActiveAt`、`childThreadId`                                                    | `SwarmStore.ts:44-53`                                | `model` 需要扩展 patch 与 `updateMember` 的 SET 子句 |
| `addMembers` 用 `resolveRoute` 校验路由；worktree 基线为 `parent.thread.branch ?? "HEAD"`、`startFromOrigin: false`                                                       | `SwarmService.ts:405`、`:419-422`                    | 基线只是一个字符串，没有解析成提交，见 §7.1          |
| `forkFrom` 目前只是把花名塞进简报的 `forkSummary`，简报里原样打印 `[继承上下文摘要：<花名>；M3 启用]`                                                                     | `SwarmService.ts:449-456`、`SwarmWakePrompt.ts:25`   | 没有任何真实的上下文继承                             |
| 成员启动走 `launches.launch`，`createdBy: "agent"`、`creationSource: "mcp"`                                                                                               | `SwarmService.ts:457-475`                            | 成员线程是普通顶层线程，可用官方命令继续操作         |
| `killMember` 对所有 `workspace === "worktree"` 的成员一律要求 `reason: "force"`，否则返回 `member_unmerged`                                                               | `SwarmService.ts:779-784`                            | 没有「已合流」的概念，合流后仍需强制结束             |
| `model` 动作是占位，直接返回 `not_available`                                                                                                                              | `mcp/handlers.ts:166-170`                            | —                                                    |
| `overview_update` 对 `timeline` 只做 Schema 解码，没有任何路径校验                                                                                                        | `mcp/handlers.ts:90-96`；`wsHandlers.ts:132-147`     | WS 与 MCP 两条写入口都需要补校验                     |
| `validateTarget`：先查禁用名单 → 限定 Provider 只能是 `codex` / `opencode` → 拒绝与 Coordinator 同 (`providerInstanceId`, `model`) → 选项去重 → 按 Provider 锁定档位      | `SwarmRouterGuard.ts:122-219`                        | `model` 必须原样复用，不得放宽                       |
| Codex 白名单为 `gpt-6.3-astra`（`medium` / `low`）与 `gpt-6.2-sol`（`high`），`serviceTier` 固定 `priority`；OpenCode 白名单为三个 `magpie/*` 模型，`variant` 固定 `high` | `SwarmRouterGuard.ts:98-102`、`:155-194`、`:197-218` | 热切换的可选范围与新增成员完全一致                   |
| Reactor 只处理 `run.created`、`thread.settled`、`thread.unsettled`、`thread.deleted`，其余事件走 `default` 丢弃                                                           | `SwarmReactor.ts:173-241`                            | Watchdog 可以订阅同一条事件流取进度，不必另开数据源  |
| Reactor 通过 `orchestrator.streamDomainEvents` + `forkParked` 常驻订阅                                                                                                    | `SwarmReactor.ts:267-276`                            | Watchdog 沿用同一启动方式                            |
| `lastActiveAt` 只在起跑、停驻、恢复时更新                                                                                                                                 | `SwarmReactor.ts:111-114`、`:196-201`、`:213-216`    | 长回合中不会变化，不能单独作为「卡死」依据           |
| `mirror` 取成员线程最后一条助手消息，截断到 2000 字符                                                                                                                     | `SwarmReactor.ts:22`、`:77-102`                      | 摘要继承可复用同一读取方式与上限                     |
| `scheduleWake` 有 2 秒防抖，`memberName === "coordinator"` 时不预留轮次                                                                                                   | `SwarmCircuitBreaker.ts:23`、`:224-286`（`:250`）    | Watchdog 提醒 Coordinator 不会消耗轮次预算           |
| 服务层当前导出 15 个方法                                                                                                                                                  | `SwarmService.ts:825-841`                            | M3 新增方法都加在这里，再由 WS 与 MCP 薄转发         |
| WS 处理器用 `SwarmRpcGroup.of({ … })` 逐方法登记                                                                                                                          | `wsHandlers.ts:116-161`                              | 新方法在此各加一行                                   |
| 层装配：`layerInfrastructure` → `layerWakes` → `layerBreaker` → `layerReactor` → `layerService`                                                                           | `layer.ts:12-30`                                     | Watchdog 作为新层加入，不触碰官方文件                |
| 官方挂载点共 4 处：`ws.ts:157`、`:2679`、`:4750`、`:4869`；`server.ts:70`、`:1008`                                                                                        | 见左                                                 | M3 **不新增、不修改**任何一处                        |

### 1.3 官方线程与模型切换能力

| 事实                                                                                                                           | 位置                                                                                           | 对 M3 的含义                                                |
| :----------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- | :---------------------------------------------------------- |
| 命令 `thread.model-selection.set { commandId, threadId, modelSelection }` 与 `provider.switch`                                 | `packages/contracts/src/orchestrationV2.ts:3997-4002`                                          | 热切换应派发官方命令，不自己改线程                          |
| `modelSelectionCommandType`：同一 `instanceId` 用 `thread.model-selection.set`，否则用 `provider.switch`                       | `packages/shared/src/model.ts:17-24`                                                           | 直接复用                                                    |
| 官方 MCP 的 `t3_thread_configure` 就是这样切换的：先校验、再 `threads.dispatch({ type, threadId, commandId, modelSelection })` | `apps/server/src/mcp/toolkits/thread/handlers.ts:320-345`                                      | 同一模式的现成参照                                          |
| 切换命令只更新线程的 `providerInstanceId` 与 `modelSelection`                                                                  | `Orchestrator.ts:6133-6140`                                                                    | 不改动线程的运行模式与工作区                                |
| 切换时 Orchestrator 会取目标 Provider 适配器并生成 `providerSwitchPlan`                                                        | `Orchestrator.ts:5257-5289`                                                                    | 会话如何交接由官方代码决定，Swarm 不参与                    |
| 会话过渡有 5 种：`reuse`、`switch_model_in_session`、`restart_and_resume`、`create_with_handoff`、`reject`                     | `ProviderSessionTransitionPolicy.ts:12-17`                                                     | 即「同 Provider 保留会话 / 跨 Provider 摘要接棒」的官方实现 |
| Codex 与 OpenCode 适配器的选择过渡都是 `apply_on_next_turn`                                                                    | `CodexAdapterV2.ts:2426-2428`、`packages/provider-opencode/src/server/v2/adapter.ts:6064-6066` | 同 Provider 内换模型在下一次回合生效，不打断当前会话        |
| 唤醒派发的 `message.dispatch` 不带 `modelSelection` 时，使用线程当前选择                                                       | `ThreadManagementService.ts:824`                                                               | 切换后下一次唤醒自动用新模型                                |
| 官方 `thread.fork` 的目标线程会继承来源线程的 `modelSelection`、`providerInstanceId`、`worktreePath` 等字段                    | `ThreadForkService.ts:107-118`                                                                 | 与 ADR-003「禁止继承模型」和 worktree 隔离冲突，见 §5.1     |
| 官方 `thread.fork` 要求来源回合处于可分叉状态，否则报错                                                                        | `Orchestrator.ts:6793-6812`、`ThreadForkService.ts:98-104`                                     | 正在工作的成员无法作为来源                                  |
| 上下文交接的摘要策略有 5 种，含 `fork_delta_summary`、`full_thread_summary`                                                    | `packages/contracts/src/orchestrationV2.ts:1428-1434`                                          | 说明官方对「跨会话继承」的取舍也是摘要而非全文              |

### 1.4 官方附件、图片与静态路由

| 事实                                                                                      | 位置                                                                                           | 对 M3 的含义                                           |
| :---------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- | :----------------------------------------------------- |
| 资源类型 `media-file { threadId, path, disposition?, hostOnly? }`                         | `packages/contracts/src/assets.ts:35-41`                                                       | 时间线产物用它取签名 URL                               |
| 签名 URL 有效期 1 小时，形如 `/api/assets/<token>/<文件名>`                               | `apps/server/src/assets/AssetAccess.ts:79`、`:1021`；`packages/contracts/src/assets.ts:95-109` | 过期后由面板重新申请                                   |
| `assets.createUrl` 需要 `orchestration:read`                                              | `apps/server/src/auth/RpcAuthorization.ts:214`；`packages/contracts/src/auth.ts:31`            | 与 Swarm 读权限相同，不引入新 scope                    |
| 相对路径的 `media-file` 以线程的 `worktreePath ?? project.workspaceRoot` 为根解析         | `apps/server/src/ws.ts:4131-4159`                                                              | 传入成员的 `childThreadId` 即可定位到成员的 worktree   |
| 绝对路径的 `media-file` 不带工作区上下文直接签发                                          | `apps/server/src/ws.ts:4083-4094`                                                              | Swarm 必须在写入时拒绝绝对路径                         |
| 取文件时校验规范化路径，不跟随替换后的符号链接；非下载时扩展名须在预览类型白名单内        | `AssetAccess.ts:433-505`（`:457-472`、`:473-478`）                                             | 官方已有的安全边界，Swarm 不重复实现                   |
| 路由 `GET /api/assets/*` 调 `resolveAsset`，失败返回 404                                  | `apps/server/src/http.ts:703-783`                                                              | 无需新增路由                                           |
| `filesystem:read` 有意覆盖整个 OS 账户可读的文件；签名 URL 在过期前即使会话被撤销仍然有效 | `docs/internals/04_environment-auth.md:153-166`；`SECURITY.md:35`、`:57`                       | 时间线的路径约束是产品边界，不是安全边界，但仍有必要做 |
| 工具输出、HTML 渲染属于不可信内容，不得在应用源内执行脚本                                 | `SECURITY.md:40`                                                                               | 时间线里的 HTML 产物只能下载，不能内嵌渲染             |

### 1.5 官方 Git 能力

| 事实                                                                                                                                           | 位置                                                                                                  | 对 M3 的含义                                                          |
| :--------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- |
| `ReviewService.getDiffPreview(input)` 与 `getDiffFileContents(input)` 是官方的只读 diff 接口                                                   | `apps/server/src/review/ReviewService.ts:31-44`；`packages/contracts/src/review.ts:20-45`、`:119-126` | 合流审阅直接复用                                                      |
| `ReviewService` 要求 `cwd` 位于配置的工作区根目录或已知工作区内                                                                                | `ReviewService.ts:74-94`                                                                              | 成员 worktree 需通过 `knownWorkspaces.contains`，施工时须实测         |
| 对应 WS 方法 `review.getDiffPreview` / `review.getDiffFileContents` 需要 `filesystem:read`                                                     | `RpcAuthorization.ts:233-234`                                                                         | 面板复用现有客户端封装，不新增 RPC                                    |
| 客户端运行时已封装 diff 预览请求                                                                                                               | `packages/client-runtime/src/state/review.ts:93-126`                                                  | 面板可直接调用                                                        |
| 官方 Git 服务**没有合并操作**：`GitStackedAction` 只有 `commit`、`push`、`create_pr` 及其组合；`GitWorkflowService` 提供建、删 worktree 等能力 | `packages/contracts/src/git.ts:20-26`；`apps/server/src/git/GitWorkflowService.ts:39-166`             | 合并由 Coordinator 自己执行，Swarm 只做辅助，这与 ADR-002 第 3 条一致 |
| `fetchWorktreeBaseCommit` 按引用名解析提交，主要面向远端引用                                                                                   | `GitWorkflowService.ts:138-145`；`ThreadLaunchService.ts:529`                                         | 能否用于本地 `HEAD` 基线须施工时实测，见 §7.1                         |

### 1.6 测试、验收与上游同步

| 事实                                                                                                                                                                          | 位置                                                              | 对 M3 的含义                                |
| :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------- | :------------------------------------------ |
| 测试保留门槛：同时满足「能拦住类型、Schema、lint 与现有测试都漏掉的真实回归」与「普通用户会遇到的或属高后果领域」才提交新测试；优先在既有测试里加行，几乎不为单个修复新建文件 | `docs/internals/15_testing.md:7-15`                               | 见 §8.1                                     |
| 等待异步工作必须排空 effect worker 或等待特定事件，禁止 sleep、轮询、墙钟                                                                                                     | `15_testing.md:19-27`                                             | Watchdog 测试用 `TestClock.adjust` 推进时间 |
| 真实应用验证用 `Replay (dev)` 与 `scenarios:prove`                                                                                                                            | `15_testing.md:48-62`                                             | 见 §8.3 的限制说明                          |
| 上游同步工作流只创建 `sync/<tag>` 分支并向 `swarm-dev` 提 PR，从不触碰 `main`，也不自动合并                                                                                   | `.github/workflows/sync-upstream.yml:3-5`、`:110-121`、`:146-208` | 演练可以放心在本地做                        |
| 合并冲突时工作流放弃合并并开一个带 `upstream-sync-conflict` 标签的 issue                                                                                                      | `sync-upstream.yml:117-120`、`:210-239`                           | 演练要覆盖「干净合并」与「有冲突」两种结果  |

### 1.7 M2 面板（只读参考，M2 工作树未提交文件）

| 事实                                                                           | 位置                                                      | 对 M3 的含义                  |
| :----------------------------------------------------------------------------- | :-------------------------------------------------------- | :---------------------------- |
| 时间线只渲染时间、说明和路径文本，不取图、不下载                               | `apps/web/src/components/swarm/SwarmOverview.tsx:103-133` | M3 在此基础上替换为可预览条目 |
| RPC 命令统一用 `createEnvironmentRpcCommand` 定义                              | `apps/web/src/components/swarm/state.ts:36-93`            | 新方法照此各加一个            |
| 旧服务不认识某方法时，`unsupportedSwarm` 识别后由 `markUnsupported` 记住并降级 | `state.ts:116`、`:243`、`:271`；`hooks.ts:47-52`          | M3 新方法沿用同一降级机制     |
| 写操作前检查连接、订阅能力与 `orchestration:read` / `orchestration:operate`    | `hooks.ts:65-78`                                          | 无需改动                      |

---

## 2. 目标范围与设计原则

### 2.1 范围

**做**：

1. 产物与截图时间线：写入校验 + 面板内安全预览与下载。
2. 服务端轻量 Watchdog：发现停滞成员并提醒 Coordinator。
3. `fork`：结构化上下文摘要继承。
4. `model`：Coordinator 对成员做模型热切换。
5. Coordinator 侧 Worktree Diff 审阅与串行合流辅助。
6. 集成测试、真实客户端验收、M4 上游同步演练方案。

**不做**：

- 自动合并、自动解决冲突（合并只由 Coordinator 执行，ADR-002 第 3 条）。
- Watchdog 自动中断或自动结束成员。
- 新增 MCP 工具（继续只用一个 `swarm` 工具）。
- 移动端面板（两个移动客户端不在 M3 范围，见 §2.3）。
- 修改官方的合并、切换、附件逻辑。

### 2.2 设计原则

1. **零新增官方挂载点。** M3 全部改动落在 `packages/contracts/src/swarm/*`、`apps/server/src/swarm/*`、`apps/web/src/components/swarm/*`。M1 已有的官方挂载点（§1.2 末行）一处不改。`AgentContextBudget` 零增长：`swarm` 工具仍注册在 `McpHttpServer.layerTools` 之外。
2. **能力一律做成服务方法。** `switchModel`、`memberDiff`、`mergeControl` 都是 `SwarmService` 上的 `Effect.fn("SwarmService.<名>")`，WS 与 MCP 只做薄转发（AGENTS.md「Agents」一条）。
3. **护栏不放宽。** 热切换只走 `SwarmRouterGuard.validateTarget`，白名单、禁用名单、档位约束与新增成员完全相同。
4. **复杂度留在边界。** 会话交接、签名 URL、diff 计算全部交给官方实现，Swarm 只负责校验、记账和转发。
5. **每个入口都有出口和可见性。** 合流可开始、可放弃；停滞后可见「已恢复」；模型可再次切换；旧服务下新入口自动隐藏。
6. **数据库只动 `swarm.sqlite`。** 迁移只扩 `swarm_members`，不触碰 `statev2.sqlite`。

### 2.3 各面清点

| 面       | M3 处置                                                                                                        |
| :------- | :------------------------------------------------------------------------------------------------------------- |
| 入口     | 仅 Swarm 面板；命令面板与快捷键不涉及                                                                          |
| 客户端   | Web 实现；Desktop 包装 Web，产物 URL 为同源相对路径，无需额外处理；`apps/mobile` 与 `apps/mobile-nitro` 不实现 |
| Provider | 仍只有 `codex` 与 `opencode`，其余一律 `forbidden_model`；Replay 不在白名单内（影响验收，见 §8.3）             |
| 契约     | 全部在 `packages/contracts/src/swarm/`                                                                         |
| 连接模式 | 本地、远程与隧道下面板行为一致；`/api/assets` 在远程模式下的可达性列入 §8.4 实测                               |
| 语言     | 面板文案沿用 M2 的 `copy.ts` 与 gt-react 的写法，完成后跑 `vp run i18n:generate` 与 `vp run i18n:check`        |
| 文档     | 合流后由 Coordinator 更新 `PROJECT_DEV.md` §4 看板与 §5 台账，不在本任务内                                     |

---

## 3. 产物与截图时间线

### 3.1 问题

`SwarmTimelineEntry.path` 没有任何约束，成员可以写入任意字符串（含绝对路径、`..`）。M2 只把它当文本显示，所以目前没有风险；一旦 M3 开始按路径取文件，就必须先把边界定下来。

### 3.2 写入校验（服务端，唯一的强制点）

新增纯函数模块 `apps/server/src/swarm/SwarmTimeline.ts`，在 `SwarmService.updateOverview`（`SwarmService.ts:670`）调用 `upsertOverview` 之前校验。WS `swarm.overview`（`wsHandlers.ts:132-147`）与 MCP `overview_update`（`mcp/handlers.ts:78-109`）都经过这里，所以两条入口都被覆盖。

规则：

| 项                           | 规则                                                                     | 违反时            |
| :--------------------------- | :----------------------------------------------------------------------- | :---------------- |
| 条目数量                     | 最多 50 条，超出时保留最后 50 条并记一条警告日志                         | 不报错            |
| `path` 长度                  | 不超过 1024 字符                                                         | `invalid_request` |
| `path` 形态                  | 必须是相对路径：不得以 `/` 或 `\\` 开头，不得含盘符前缀、`..` 段或空字节 | `invalid_request` |
| `screenshot`                 | 扩展名须为 `png`、`jpg`、`jpeg`、`webp`、`gif` 之一                      | `invalid_request` |
| `artifact`                   | 任意相对路径；扩展名不限                                                 | —                 |
| `note`                       | `path` 必须为空字符串                                                    | `invalid_request` |
| `caption`                    | 不超过 500 字符                                                          | `invalid_request` |
| `memberName`（新增可选字段） | 若提供，必须是本 Swarm 中未结束的成员                                    | `not_found`       |

**契约的改动方式**：不收紧已存储的 `SwarmTimelineEntry` Schema。原因是 `toOverview` 用 `decodeTimelineJson` 解码整列（`SwarmStore.ts:136-138`、`:201`），一旦收紧，已有行里若存在绝对路径，整张总览都会解码失败。因此：

- `SwarmTimelineEntry` 只**新增**一个可选字段 `memberName: Schema.optional(SwarmMemberName)`，向后兼容。
- 写入口的校验在服务端完成，Schema 不变。
- 另在 `packages/contracts/src/swarm/timeline.ts` 导出一个小工具 `isSwarmArtifactPath(path, kind): boolean`，供面板在取文件前做同样的判断（面板不信任服务端返回的内容）。

### 3.3 面板预览

新增 `apps/web/src/components/swarm/SwarmTimeline.tsx`，替换 `SwarmOverview.tsx:103-133` 的文本列表：

| `kind`                           | 渲染                              | 取文件方式                                                      |
| :------------------------------- | :-------------------------------- | :-------------------------------------------------------------- |
| `screenshot`                     | 缩略图，点击后新开签名 URL 看原图 | `media-file`，取返回的 `imageDimensions` 设定宽高，避免布局抖动 |
| `artifact`                       | 文件名链接，点击下载              | `media-file` + `disposition: "attachment"`                      |
| `note`                           | 仅说明文字                        | 不取文件                                                        |
| 路径未通过 `isSwarmArtifactPath` | 退回 M2 的纯文本展示              | 不取文件                                                        |

取文件统一调用客户端运行时现有的签名 URL 请求（`packages/client-runtime/src/state/assets.ts:238`），资源为：

```ts
{ _tag: "media-file", threadId: <成员的 childThreadId>, path: <相对路径> }
```

- `threadId` 取 `memberName` 对应成员的 `childThreadId`；条目没有 `memberName` 或成员已无线程时，退回 Coordinator 线程。
- 服务端按该线程的 `worktreePath ?? project.workspaceRoot` 解析（§1.4），所以 worktree 成员与共享工作区成员都能正确定位。
- 缩略图用原生 `<img loading="lazy">`，不加持续重绘的动画；一次最多同时请求 20 个签名 URL，其余滚动到可视区再取。
- HTML 类产物只提供下载，不在应用源内渲染（`SECURITY.md:40`）。

### 3.4 旧服务降级

旧服务不认识 `memberName` 时会忽略该字段，面板退回按 Coordinator 线程解析；文件找不到时接口返回 404，条目显示为纯文本。不需要额外的能力记忆。

---

## 4. 服务端轻量 Watchdog

### 4.1 定位

只做两件事：**发现**停滞的成员，**告知** Coordinator。不自动中断、不自动结束、不自动暂停 Swarm。原因：长回合（大范围重构、长测试）本身就会超过任何固定阈值，误杀的代价远高于晚几分钟提醒。

### 4.2 结构

新增 `apps/server/src/swarm/SwarmWatchdog.ts`，在 `layer.ts` 中作为新层装配，依赖 `SwarmRegistry`、`SwarmStore`、`SwarmEvents`、`SwarmCircuitBreaker`。

**进度来源**：订阅与 Reactor 相同的 `orchestrator.streamDomainEvents`（启动方式同 `SwarmReactor.ts:267-276`）。对成员线程的下列事件更新内存中的 `lastProgressAt`：

- `run.created`（`packages/contracts/src/orchestrationV2.ts:2459`）
- `turn-item.updated`（`:2529`）
- `thread.settled`、`thread.unsettled`

之所以要另记一份而不直接用 `member.lastActiveAt`：后者只在起跑与停驻时更新（§1.2），无法反映回合内的进展。

**巡检**：常驻循环每 60 秒巡检一次，只看 `status === "active"` 的 Swarm。

| 情形                                                           | 判定     | 动作                                                                                                                                    |
| :------------------------------------------------------------- | :------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| `working` 且超过 10 分钟无进度                                 | 停滞     | 板面追加一条 `kind: "system"` 消息并 @coordinator；调用 `breaker.scheduleWake({ swarmId, memberName: "coordinator" })` 唤醒 Coordinator |
| `pending`、已有 `childThreadId`、超过 3 分钟未见 `run.created` | 未起跑   | 同上                                                                                                                                    |
| 停滞后再次收到进度                                             | 已恢复   | 追加一条简短系统消息「成员 X 已恢复进展」，清除停滞标记                                                                                 |
| 同一次停滞持续到 2 倍阈值                                      | 持续停滞 | 再提醒一次，之后不再重复                                                                                                                |

补充规则：

- 每个 Swarm 同一时刻只保留一条未恢复的停滞记录，避免刷屏。
- 进程重启后内存状态清空，初始时间取 `member.lastActiveAt`；已停驻的 `working` 成员由 `reconcileOnStartup`（`SwarmReactor.ts:243-265`）先行纠正。
- `paused`、`stopped`、`completed` 的 Swarm 不巡检；`emergencyStop` 路径不受影响。
- 唤醒 Coordinator 不消耗轮次预算（`SwarmCircuitBreaker.ts:250` 对 `coordinator` 不预留轮次）。
- 阈值写成文件内常量，不做设置项。

### 4.3 为什么不做持久化

停滞是瞬时状态，重启后由 `reconcileOnStartup` 重新对齐即可。把 `lastProgressAt` 落库会多出一列、一组写入和一条同步路径，换来的只是重启后少一次误报，不值得。

---

## 5. `fork`：结构化上下文继承

### 5.1 不用官方 `thread.fork` 的原因

官方分叉会把来源线程的 `modelSelection`、`providerInstanceId`、`worktreePath` 原样带到新线程（`ThreadForkService.ts:107-118`）。对 Swarm 来说有三处冲突：

1. 新成员的模型必须由 `resolveRoute` 决定，继承来源成员的模型可能等于 Coordinator 的模型，违反 ADR-003 第 1 条。
2. 新成员应有自己的 worktree，继承会与来源成员共用目录。
3. 来源成员正在工作时不可分叉（`Orchestrator.ts:6793-6812`），而「接手一个正在卡住的成员的任务」恰恰是最常见的使用场景。

### 5.2 方案：摘要继承

新增纯函数模块 `apps/server/src/swarm/SwarmFork.ts`，导出 `buildForkSummary`。`addMembers` 在构造简报前调用它，结果传入 `SwarmWakePrompt.brief` 的 `forkSummary`，并替换 `SwarmWakePrompt.ts:25` 的占位文本。

摘要按固定顺序拼装，各段有标题：

| 段         | 来源     | 取法与上限                                                                                                       |
| :--------- | :------- | :--------------------------------------------------------------------------------------------------------------- |
| ① 原任务   | 板面消息 | `memberId` 为来源成员且 `kind === "brief"` 的首条，全文                                                          |
| ② 近况     | 板面消息 | `sender` 为来源成员花名的消息（含自动镜像），取最后 5 条，每条截到 1200 字符                                     |
| ③ 最近输出 | 成员线程 | `threads.getThreadSnapshot(childThreadId)` 的最后 3 条助手消息，每条截到 2000 字符（与 `MIRROR_MAX_CHARS` 一致） |
| ④ 当前状态 | 成员记录 | 一行：状态、已用轮次、工作区模式                                                                                 |

总上限 8000 字符，超出时从 ③ 向前裁剪。开头固定一句说明：「以下是从成员 <花名> 继承的摘要，不是完整上下文」。

### 5.3 校验与记账

`forkFrom` 允许传 `"coordinator"`（读取 `swarm.parentThreadId` 的最近助手输出与板面近况构造摘要，同样严守 ADR-003 禁止继承 Coordinator 模型）或本 Swarm 中已有 `childThreadId` 的未结束成员。在 `addMembers` 的校验阶段（`SwarmService.ts:395-410` 一带）追加：

| 检查                                                                                    | 失败码            |
| :-------------------------------------------------------------------------------------- | :---------------- |
| `forkFrom` 为 `"coordinator"`，或指向的成员存在且未结束                                 | `not_found`       |
| 来源成员（非 `"coordinator"` 时）已有 `childThreadId`；`"coordinator"` 时父线程快照可读 | `invalid_request` |
| `forkFrom` 不等于自己的花名                                                             | `invalid_request` |

记账：

- 成员表新增 `forked_from` 列，记录来源成员花名（§9.1）。
- 板面追加一条系统消息：「成员 X 继承了成员 Y 的上下文摘要」。

路由不受影响：新成员的模型仍由 `resolveRoute` 决定。`fork` 与 `workspace` 可以同时为 `worktree`，因为继承的只是文字，不涉及文件。

未提供 `forkFrom` 时行为与现在完全一致。

---

## 6. 成员模型热切换 `model`

### 6.1 谁能切、何时能切

| 项                              | 规则                                                                                                                                     |
| :------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------- |
| 调用者                          | 只有 Coordinator。成员调用返回 `not_coordinator`，未入 Swarm 的线程返回 `not_member`（复用 `requireCoordinator`，`SwarmService.ts:222`） |
| 成员状态                        | `waiting` 或 `stopped` 可以切                                                                                                            |
| 成员正在 `working` 或 `pending` | 返回 `member_busy`，提示先等成员停驻                                                                                                     |
| 成员已结束                      | 返回 `not_found`                                                                                                                         |

只在成员空闲时切换的理由：切换命令会影响正在进行的回合的会话计划（`Orchestrator.ts:5257-5289`），而 Swarm 无法判断当前回合是否可以安全重启。官方对「回合中切换」的支持是面向用户手动操作的，Swarm 的自动场景不必冒这个险。

### 6.2 服务方法 `switchModel`

新增 `SwarmService.switchModel`（`Effect.fn("SwarmService.switchModel")`），步骤：

1. `requireSameSwarm`、`requireCoordinator`、`requireSwarm`，定位成员并检查状态（§6.1）。
2. 构造 target：`{ role: member.role, providerInstanceId, model, options }`。`role` 强制取成员现有角色，调用方传入的角色被忽略，保证 6 角色路由不被切换动作改变。
3. 调用 `SwarmRouterGuard.validateTarget(target, coordinatorRoute)`。禁用名单、Provider 白名单、与 Coordinator 同模型、档位约束全部沿用（`SwarmRouterGuard.ts:122-219`）。
4. 若目标与成员当前的 (`providerInstanceId`, `model`, `options`) 完全相同，返回 `invalid_request`。
5. 派发官方命令：
   ```ts
   threads.dispatch({
     type: modelSelectionCommandType(member.providerInstanceId, route), // 同实例 → thread.model-selection.set；跨实例 → provider.switch
     commandId: CommandId.make(yield * randomUuidV4),
     threadId: member.childThreadId,
     modelSelection: {
       instanceId: route.providerInstanceId,
       model: route.model,
       options: route.options,
     },
   });
   ```
   这与官方 `t3_thread_configure` 的做法一致（`handlers.ts:339-342`）。Provider 实例是否可用由 Orchestrator 校验（`Orchestrator.ts:5277`）。
6. 派发成功后记账：
   - `store.updateMember({ memberId, providerInstanceId, model, options })`。
   - `registry.updateMember`，发布 `member.updated`。
   - 板面追加系统消息：「成员 X 的模型由 A 切换为 B」。
7. 成员状态保持不变：原本 `waiting` 仍是 `waiting`，原本 `stopped` 仍是 `stopped`（需要用户或 Coordinator 再唤醒）。

派发失败时不记账，错误以 `invalid_request` 返回并带上原因。

### 6.3 会话如何交接：交给官方

- 同一 Provider 内换模型：`thread.model-selection.set`，Codex 与 OpenCode 适配器都是下一回合生效（`apply_on_next_turn`），当前会话保留。
- 跨 Provider：`provider.switch`，由 `ProviderSwitchPlanV2` 决定是重启续接还是带摘要新建会话（`ProviderSessionTransitionPolicy.ts:12-17`）。

Swarm 不实现、不干预交接，也不向调用方承诺具体走了哪条路径。下一次唤醒派发时不带 `modelSelection`，因此自动使用线程的新选择（`ThreadManagementService.ts:824`）。

### 6.4 模型历史的记录方式

不建历史表。板面的系统消息（§6.2 第 6 步）已经按时间记录了每次切换的「从 A 到 B」，并且会实时推送到面板。再建一张表是重复的记账。

### 6.5 两个入口

**MCP `swarm` 工具的 `model` 动作**（替换 `mcp/handlers.ts:166-170` 的占位）：

- 入参：`name`（成员花名）、`target`（`SwarmMcpTarget`）。
- 返回：`{ action: "model", summary, members: [更新后的成员] }`，`SwarmMcpResult` 已有 `members` 字段，无需改契约。
- 工具描述（`mcp/tools.ts:20`）补上 `model`，措辞保持一行以内，避免增加参与者线程的上下文。

**WS 方法 `swarm.model`**（新增，供面板使用）：

```ts
// packages/contracts/src/swarm/rpc.ts
const WsSwarmModelRpc = Rpc.make(SWARM_WS_METHODS.model, {
  payload: Schema.Struct({
    swarmId: Schema.String,
    memberName: Schema.String,
    target: SwarmMcpTarget,
  }),
  success: SwarmMember,
  error: SwarmRpcError,
});
```

`wsHandlers.ts` 的 `SwarmRpcGroup.of` 里加一行，以 `caller: { kind: "user" }` 调用 `switchModel`。

### 6.6 三张穷举表的完整登记

两个新方法（`swarm.model`、§7.4 的 `swarm.merge`）加上现有 10 个，共 12 行。全部写在 `packages/contracts/src/swarm/rpc.ts`，三个官方文件通过展开自动满足类型约束，**不改一行**。

`SWARM_WS_METHODS` 新增：`model: "swarm.model"`、`merge: "swarm.merge"`。`SWARM_WS_RPCS` 新增：`WsSwarmModelRpc`、`WsSwarmMergeRpc`。

**表 1 `SWARM_WS_REQUIRED_SCOPES`**（服务端逐 RPC 鉴权）

| 方法                    | 所需 scope              |
| :---------------------- | :---------------------- |
| `swarm.list`            | `orchestration:read`    |
| `swarm.get`             | `orchestration:read`    |
| `swarm.subscribe`       | `orchestration:read`    |
| `swarm.create`          | `orchestration:operate` |
| `swarm.add`             | `orchestration:operate` |
| `swarm.dispatch`        | `orchestration:operate` |
| `swarm.post`            | `orchestration:operate` |
| `swarm.overview`        | `orchestration:operate` |
| `swarm.stop`            | `orchestration:operate` |
| `swarm.kill`            | `orchestration:operate` |
| **`swarm.model`（新）** | `orchestration:operate` |
| **`swarm.merge`（新）** | `orchestration:operate` |

**表 2 `SWARM_CLIENT_GUARDED_RPC_SCOPES`**（客户端增量执法，只登记变更类）

| 方法                    | 所需 scope              |
| :---------------------- | :---------------------- |
| `swarm.create`          | `orchestration:operate` |
| `swarm.add`             | `orchestration:operate` |
| `swarm.dispatch`        | `orchestration:operate` |
| `swarm.post`            | `orchestration:operate` |
| `swarm.overview`        | `orchestration:operate` |
| `swarm.stop`            | `orchestration:operate` |
| `swarm.kill`            | `orchestration:operate` |
| **`swarm.model`（新）** | `orchestration:operate` |
| **`swarm.merge`（新）** | `orchestration:operate` |

**表 3 `SWARM_RPC_AGGREGATES`**（可观测性聚合分组）

| 方法                    | 聚合名  |
| :---------------------- | :------ |
| `swarm.list`            | `swarm` |
| `swarm.get`             | `swarm` |
| `swarm.create`          | `swarm` |
| `swarm.add`             | `swarm` |
| `swarm.dispatch`        | `swarm` |
| `swarm.post`            | `swarm` |
| `swarm.overview`        | `swarm` |
| `swarm.stop`            | `swarm` |
| `swarm.kill`            | `swarm` |
| `swarm.subscribe`       | `swarm` |
| **`swarm.model`（新）** | `swarm` |
| **`swarm.merge`（新）** | `swarm` |

### 6.7 面板

- `state.ts` 新增 `swarmModel = createEnvironmentRpcCommand(...)`，写法与 `swarmKill`（`:93`）相同。
- `SwarmRoster.tsx` 的成员卡片增加模型切换入口：仅当会话具备 `orchestration:operate`（沿用 `useSwarmWriteGuard`）且成员处于 `waiting` / `stopped` 时显示。
- 候选模型列表：沿用 Composer 现有模型选择器的数据源，并在面板侧用与 `validateTarget` 相同的规则过滤（禁用名单、Provider 白名单、与 Coordinator 同模型），让不可选项根本不出现；最终仍以服务端校验为准。施工时须实读 `apps/web/src/components/chat/` 下的模型选择器实现后确定复用方式，本文不预设具体组件。
- 失败提示沿用 `copy.ts` 的 `failureCopy`，新增 `member_busy` 的文案「成员正在工作，请等它停驻后再切换」。
- 旧服务：`unsupportedSwarm(cause, "swarm.model")` 为真时，`markUnsupported` 记住后隐藏入口（`state.ts:116`、`:271`）。

---

## 7. Coordinator 侧 Worktree Diff 审阅与串行合流辅助

### 7.1 基线

M1 把成员 worktree 的基线记为 `parent.thread.branch ?? "HEAD"` 这个字符串（`SwarmService.ts:419-422`），M1 规格第 3 项决策把「解析为精确提交」留给了 M3。

M3 的做法：成员表新增 `base_ref` 列，在 `addMembers` 启动成功后写入当时使用的基线字符串。diff 时以它为 `baseRef`。

**施工时须实测的一点**：`fetchWorktreeBaseCommit`（`GitWorkflowService.ts:138-145`）主要面向远端引用，能否用于解析本地分支或 `HEAD` 尚未验证。若可用，则同时把解析出的提交写入 `base_ref`，让基线不随分支前进而漂移；若不可用，则保留字符串，并在 `diff` 的返回里如实标注 `baseRef` 是引用名而非提交。不为此新增官方 Git 能力。

### 7.2 职责划分

| 环节    | 执行者                                     | Swarm 做什么                                       |
| :------ | :----------------------------------------- | :------------------------------------------------- |
| 看 diff | Coordinator                                | MCP `diff` 动作返回截断后的补丁与完整文件清单      |
| 审阅    | Coordinator                                | 不介入                                             |
| 合并    | Coordinator（在自己的线程里执行 Git 操作） | 不介入                                             |
| 串行    | Swarm                                      | 同一 Swarm 同一时间只允许一个成员处于「合流中」    |
| 记账    | Swarm                                      | 记录合流开始与完成时间，合流后结束成员不再要求强制 |

官方没有合并能力（§1.5），而 ADR-002 第 3 条要求合并只由 Coordinator 单点执行，所以 Swarm 不实现合并，只提供材料、闸门和账本。

### 7.3 MCP 动作

`SwarmMcpAction`（`mcp.ts:8-18`）新增 `diff` 与 `merge`；`SwarmMcpInput` 新增可选字段 `mergeAction: Schema.Literals(["begin", "done", "abort"])`。

**`diff`**（入参 `name`）：调用 `ReviewService.getDiffPreview({ cwd: member.worktreePath, baseRef: member.baseRef })`，返回新增契约 `SwarmMemberDiff`：

```ts
// packages/contracts/src/swarm/types.ts
export const SwarmMemberDiff = Schema.Struct({
  memberName: SwarmMemberName,
  baseRef: Schema.NullOr(Schema.String),
  files: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      additions: Schema.Number,
      deletions: Schema.Number,
    }),
  ),
  patch: Schema.String, // 截断到 20000 字符
  truncated: Schema.Boolean,
});
```

`files` 始终完整返回，`patch` 超限时截断并置 `truncated: true`，Coordinator 需要细节时可自行在成员的 worktree 里查看。

**`merge`**（入参 `name` 与 `mergeAction`）：

| 动作    | 前置条件                                                                                     | 效果                                                        | 返回     |
| :------ | :------------------------------------------------------------------------------------------- | :---------------------------------------------------------- | :------- |
| `begin` | 成员为 `worktree`、未结束、未处于合流中；本 Swarm 没有其他成员处于合流中；成员不在 `working` | 写入 `merge_started_at`                                     | 成员列表 |
| `done`  | 该成员处于合流中                                                                             | 写入 `merged_at`，清空 `merge_started_at`；板面追加系统消息 | 成员列表 |
| `abort` | 该成员处于合流中                                                                             | 清空 `merge_started_at`；板面追加系统消息                   | 成员列表 |

前置条件不满足时返回 `member_busy`（已有其他成员在合流）或 `invalid_request`。

**`killMember` 的调整**（`SwarmService.ts:779-784`）：仅当成员 `workspace === "worktree"` 且 `merged_at` 为空时才要求 `reason: "force"`。已确认合流的成员可以直接结束。

### 7.4 面板

- **Diff 预览**：成员卡片提供「查看改动」，直接调用客户端运行时已有的 diff 预览封装（`packages/client-runtime/src/state/review.ts:93-126`），传入 `cwd` 为成员的 `worktreePath`、`baseRef` 为成员的 `baseRef`。该方法需要 `filesystem:read`（`RpcAuthorization.ts:233`），面板在入口处检查该 scope。**不新增 WS 方法。**
- **合流状态**：成员卡片显示「合流中」「已合流」标记，数据来自 `member.mergeStartedAt` 与 `member.mergedAt`。
- **WS 方法 `swarm.merge`**（新增）：让用户在面板上替 Coordinator 标记合流结果。入参 `{ swarmId, memberName, action: "begin" | "done" | "abort" }`，成功返回成员列表。它与服务方法共用同一段逻辑，串行闸门对用户与 Coordinator 一视同仁。

### 7.5 契约新增汇总

`SwarmMember`（`types.ts:93-109`）新增三个可选、可为空的字段，旧服务不返回时面板按空值处理：

| 字段             | 含义                           |
| :--------------- | :----------------------------- |
| `baseRef`        | worktree 基线                  |
| `mergeStartedAt` | 合流开始时间，空表示不在合流中 |
| `mergedAt`       | 合流完成时间，空表示尚未合流   |

---

## 8. 集成测试、真实客户端验收与上游同步演练

### 8.1 测试（按 `15_testing.md` 的保留门槛）

只有落入高后果领域的用例才提交为永久测试；其余以临时测试或场景运行作为证据，提交前删除。

| 用例                                                                   | 为什么达到保留门槛     | 落点                                                                             |
| :--------------------------------------------------------------------- | :--------------------- | :------------------------------------------------------------------------------- |
| 时间线写入拒绝绝对路径、`..`、非图片的 `screenshot`                    | 权限边界               | 优先在既有的 Swarm 服务测试中加表行；没有对应文件时才新建 `SwarmService.test.ts` |
| `model` 拒绝与 Coordinator 相同的模型、禁用名单模型、非白名单 Provider | 权限边界               | 同上，用表驱动                                                                   |
| `model` 在成员 `working` 时返回 `member_busy`，且不派发命令、不记账    | 防止打断进行中的回合   | 同上                                                                             |
| 已合流的 worktree 成员可以不带 `force` 结束；未合流的仍被拒            | 数据安全               | 同上                                                                             |
| v2 数据库升级到 v3 后旧数据可读、新列有默认值；重复执行迁移幂等        | 迁移                   | `SwarmStore` 的既有测试或新建                                                    |
| 合流闸门：第二个成员 `begin` 被拒；`abort` 后可再次 `begin`            | 数据安全               | 同 `SwarmService`                                                                |
| `fork` 摘要各段上限与总上限                                            | 纯逻辑，普通场景会触发 | `SwarmFork` 的逻辑测试，一层即可                                                 |
| Watchdog 在阈值时发一条提醒、恢复时发一条、不重复                      | 卡死的回合             | 用 `TestClock.adjust` 推进 60 秒的巡检，禁止真实等待                             |

原则：先扩展已有测试再加新文件；一个行为只在一层测试；不为面板的纯视觉调整写浏览器测试。`RpcAuthorization.test.ts` 若有按方法穷举的用例，补上两个新方法各一行。

### 8.2 合流前检查

```bash
source /home/aoko/.config/vite-plus/env
vp test run apps/server/src/swarm/<文件>      # 迭代单个文件
vp run check <路径>                          # 格式、lint、类型、Effect 规则
vp run check:changed                         # 推送前必跑
vp run i18n:generate && vp run i18n:check    # 面板文案
```

不跑仓库级全量检查，除非被要求。

### 8.3 真实客户端验收

按 AGENTS.md 的要求，面板改动须在真实客户端里完整走一遍。

**一条必须提前知道的限制**：Swarm 的路由白名单只有 `codex` 与 `opencode`（`SwarmRouterGuard.ts:134`），`Replay (dev)` 不在其中。因此：

| 验收内容                                                   | 可用的 Provider                                                                                                                                   |
| :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| 面板自身的渲染与降级（时间线、模型入口的显隐、旧服务降级） | `Replay (dev)`，不需要真实启动成员                                                                                                                |
| 实际启动成员、`fork` 继承、`model` 热切换、`diff`          | 只能用白名单内的模型。建议用 `gpt-6.3-astra` + `reasoningEffort: low` 与 `magpie/group/deepseek-v4.1-flash`，各自是所在 Provider 里成本最低的档位 |

走查清单：

1. **时间线**：成员写入 1 张截图、1 个 HTML 产物、1 条备注；面板能看到缩略图、能下载 HTML、备注只显示文字。写入绝对路径时服务端拒绝。
2. **`fork`**：从一个已停驻的成员派生新成员，新成员的简报里有四段摘要；新成员的模型由路由决定而非继承。
3. **`model`**：Coordinator 把一个 `waiting` 的成员切到同 Provider 的另一个模型，再切到另一个 Provider；每次板面都有一条记录，成员状态不变；再次唤醒后回复来自新模型。对 `working` 的成员切换被拒。
4. **Watchdog**：把阈值临时调小后观察提醒与恢复消息；验收完改回常量。
5. **合流辅助**：Coordinator 对一个有改动的成员调用 `diff`，看到文件清单与补丁；`begin` 后对第二个成员 `begin` 被拒；`done` 后该成员可以不带 `force` 结束。
6. **反向状态**：`merge` 的 `abort`、`model` 切回原模型、Watchdog 的「已恢复」都能走通。
7. **布局与手感**：检查成员卡片在新增状态标记与模型入口后的层级、拥挤程度与空状态文案，发现不顺手的地方当场修。

### 8.4 连接模式实测

- 远程浏览器与隧道模式下打开一个带截图的 Swarm，确认 `/api/assets/...` 能正常加载。签名 URL 是同源相对路径，理论上随连接模式一起走，但需要实测确认。
- 两个移动客户端不在 M3 范围；确认它们在遇到新字段时不报错（新字段均为可选）。

### 8.5 M4 上游同步演练方案

演练在 M3 合流之后、由 M4 执行，本节只定方案。依据 `sync-upstream.yml` 的实际行为（§1.6）。

**本地预演（不触发工作流）**：

1. 从 `swarm-dev` 当前头提交切出一个一次性分支（用完即删，不改任何长期分支）。
2. `git fetch upstream --tags`，取最新的 `v*.*.*` 标签。
3. `git merge --no-ff --no-commit <标签>`：
   - 干净合并：运行 `vp run check:changed origin/swarm-dev`，记录结果后 `git merge --abort` 或直接丢弃分支。
   - 有冲突：`git diff --name-only --diff-filter=U` 记下冲突文件后 `git merge --abort`。
4. 按 `PROJECT_DEV.md` §5 的台账逐项核对挂载点：M1 的 9 个官方文件、M2 与 M3 的挂载点，逐个 hunk 确认仍在原位且仍是薄转发。

**关注点**：

- 官方若改了三张穷举表的展开位置（`RpcAuthorization.ts:269`、`RpcInstrumentation.ts:294`、`clientRpcPermissions.ts:117`），Swarm 的展开行会冲突，解决方式固定为保留展开。
- 官方若改了 `thread.model-selection.set`、`provider.switch` 或 `media-file` 的契约，§6 与 §3 的实现需要跟着调整。
- 官方若新增了合并能力，§7.2 的职责划分可以重新评估。

**真实演练**：对 `sync-upstream.yml` 手动触发一次 `workflow_dispatch`，确认它只创建 `sync/<标签>` 分支并向 `swarm-dev` 提 PR，`main` 不受影响。

---

## 9. 分批施工计划

### 9.1 迁移 `user_version = 3`

只扩 `swarm_members`，新增 4 列，均允许为空：

| 列                 | 类型   | 用途                          |
| :----------------- | :----- | :---------------------------- |
| `base_ref`         | `TEXT` | worktree 基线（§7.1）         |
| `forked_from`      | `TEXT` | `fork` 的来源成员花名（§5.3） |
| `merge_started_at` | `TEXT` | 合流开始时间（§7.3）          |
| `merged_at`        | `TEXT` | 合流完成时间（§7.3）          |

写法沿用 v2 的结构（`SwarmStore.ts:342-350`）：

- `MIGRATION_STATEMENTS` 里的 `CREATE TABLE swarm_members` 直接包含这 4 列，供新建的数据库使用。
- `migrate` 中新增 `if (version < 3)` 分支，用 `PRAGMA table_info(swarm_members)` 逐列判断后 `ALTER TABLE … ADD COLUMN`，保证旧库升级与重复执行都幂等。
- 末尾写入 `PRAGMA user_version = 3`。

同时扩展 `SwarmMemberPatch`（`SwarmStore.ts:44-53`）：新增 `providerInstanceId`、`model`、`options`、`baseRef`、`forkedFrom`、`mergeStartedAt`、`mergedAt`，并同步 `updateMember` 的 SET 子句、`MEMBER_COLUMNS`、`insertMembers` 与 `toMember`。

### 9.2 批次

各批次独立可合流，顺序即依赖顺序。每批合流前跑 `vp run check:changed`。

| 批                        | 内容                                                                                                                                                                                                                               | 涉及文件                                                                                                        | 验收要点                                                                |
| :------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------- |
| **B1 契约与迁移**         | v3 迁移；`SwarmMemberPatch` 扩展；契约新增 `SwarmMember` 三个字段、`SwarmTimelineEntry.memberName`、`isSwarmArtifactPath`、`SwarmMemberDiff`、`SwarmMcpAction` 两个动作、`SwarmMcpInput.mergeAction`；两个新 WS 方法及三张表的登记 | `packages/contracts/src/swarm/{types,rpc,mcp,timeline}.ts`、`apps/server/src/swarm/SwarmStore.ts`               | v2 → v3 升级测试；`vp run check` 通过（三张表登记齐全时类型检查才会过） |
| **B2 `model` 热切换**     | `switchModel`；MCP `model`；WS `swarm.model`；面板模型入口                                                                                                                                                                         | `SwarmService.ts`、`mcp/handlers.ts`、`mcp/tools.ts`、`wsHandlers.ts`、`state.ts`、`SwarmRoster.tsx`、`copy.ts` | §8.1 的权限与 `member_busy` 用例；§8.3 第 3 项                          |
| **B3 `fork` 摘要继承**    | `SwarmFork.ts`；`addMembers` 接入；简报替换占位                                                                                                                                                                                    | `SwarmFork.ts`（新增）、`SwarmService.ts`、`SwarmWakePrompt.ts`                                                 | 摘要上限的逻辑测试；§8.3 第 2 项                                        |
| **B4 Watchdog**           | `SwarmWatchdog.ts`；层装配                                                                                                                                                                                                         | `SwarmWatchdog.ts`（新增）、`layer.ts`                                                                          | `TestClock` 用例；§8.3 第 4 项                                          |
| **B5 时间线**             | 写入校验；面板预览与下载                                                                                                                                                                                                           | `SwarmTimeline.ts`（新增）、`SwarmService.ts`、`SwarmTimeline.tsx`（新增）、`SwarmOverview.tsx`                 | 路径拒绝用例；§8.3 第 1 项；§8.4 远程模式                               |
| **B6 合流辅助**           | 基线记录；MCP `diff` 与 `merge`；WS `swarm.merge`；`killMember` 放宽；面板状态与 diff 预览                                                                                                                                         | `SwarmService.ts`、`mcp/handlers.ts`、`mcp/tools.ts`、`wsHandlers.ts`、`SwarmRoster.tsx`、`state.ts`、`copy.ts` | 闸门与 `killMember` 用例；§8.3 第 5、6 项                               |
| **B7 集成验收与演练准备** | 完整走查；上游同步预演并记录结果                                                                                                                                                                                                   | 无代码改动，产出验收记录                                                                                        | §8.3 全部通过；预演结果交给 M4                                          |

**排序理由**：B1 是其余批次的前置。B2 先做，因为它只改 Swarm 命名空间内的既有文件，风险最低，也能最早验证「三张表不改官方文件」这个前提。B5 与 B6 涉及面板，放在服务端能力稳定之后。B3 与 B4 彼此独立，可以和 B5 并行。

**与 M2 的关系**：M3 的面板改动（B2、B5、B6）必须基于 M2 合流后的代码。B1、B3、B4 不依赖 M2，可以先做。

### 9.3 挂载点预算

| 类别         | 文件                                                                                     | 预算                                         |
| :----------- | :--------------------------------------------------------------------------------------- | :------------------------------------------- |
| 官方原文件   | 全部                                                                                     | **0 行新增、0 行修改**                       |
| Swarm 契约   | `packages/contracts/src/swarm/*`                                                         | 不限                                         |
| Swarm 服务端 | `apps/server/src/swarm/*`（新增 `SwarmWatchdog.ts`、`SwarmFork.ts`、`SwarmTimeline.ts`） | 不限                                         |
| Swarm 面板   | `apps/web/src/components/swarm/*`（新增 `SwarmTimeline.tsx`）                            | 不限                                         |
| 上下文预算   | `apps/server/src/provider/AgentContextBudget.test.ts`、`agentContextBudget.json`         | 零改动（`swarm` 工具仍不在 `layerTools` 内） |

三张穷举表虽然定义在 Swarm 命名空间，但它们的展开行位于官方文件（`RpcAuthorization.ts:269`、`RpcInstrumentation.ts:294`、`clientRpcPermissions.ts:117`）。M3 不碰这三行，新增方法通过展开自动进入。

---

## 10. 已拍板决策记录（5 项，全部采纳推荐方案 A）

每项均由 Coordinator 正式拍板采纳推荐方案 A：

| #   | 决策                                    | 选项                                                                                                                                                | 推荐  | 理由                                                                                                                                                                           |
| :-- | :-------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- | :---- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `fork` 的实现方式                       | **A.** 结构化摘要继承；**B.** 调用官方 `thread.fork` 做原生上下文转移                                                                               | **A** | B 会继承来源成员的模型与 worktree（`ThreadForkService.ts:107-118`），与 ADR-003 和 worktree 隔离冲突，且来源成员工作时不可用。A 无这些限制，且与官方「跨会话用摘要」的取舍一致 |
| 2   | `model` 是否允许在成员 `working` 时切换 | **A.** 只允许 `waiting` / `stopped`，其余返回 `member_busy`；**B.** 允许，交给官方的回合中切换                                                      | **A** | 切换会影响正在进行的回合的会话计划（`Orchestrator.ts:5257-5289`），Swarm 无法判断该回合能否安全重启；自动场景下误打断的代价高                                                  |
| 3   | Watchdog 的阈值与动作                   | 阈值：`working` 10 分钟、`pending` 3 分钟；动作：**A.** 只提醒并唤醒 Coordinator；**B.** 二次提醒后自动中断成员                                     | **A** | 长回合本身就会超过任何固定阈值；中断的决定应由了解任务的 Coordinator 做出                                                                                                      |
| 4   | 时间线产物的路径边界                    | **A.** 只允许相对路径，按成员 worktree 解析，`screenshot` 仅限图片扩展名；**B.** 另允许项目工作区内的绝对路径                                       | **A** | 绝对路径的 `media-file` 不经工作区校验直接签发（`ws.ts:4083-4094`），而成员的产物都应写在它自己的工作区内；相对路径已能覆盖该场景                                              |
| 5   | 「已合流」的记账口径                    | **A.** 只在 Coordinator（或用户在面板上）显式确认时记为已合流，即使 worktree 没有任何改动也要确认；**B.** worktree 相对基线没有改动时自动记为已合流 | **A** | B 需要在结束成员时额外做一次 diff，并把「没有改动」等同于「已合流」，而基线尚未稳定解析成提交（§7.1）；先按 A 上线，确有不便再评估 B                                           |

> **2026-12-15 Coordinator 拍板记录**：#1A、#2A、#3A、#4A、#5A 全部批准，另明确 §5.3 允许 `forkFrom: "coordinator"`。
