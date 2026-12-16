# T3 Code 三层 Bot 架构技术规格书（秘书 / 项目 / 专业 Bot）

> 状态：草案 v1（供实现与评审使用）
> 适用分支：`t3/orcabot-inspired-feature`（Crew Fork）
> 形态：**原生内置**，不接入任何外部 IM（无 Telegram / Slack / 飞书等通道）
> 配套文档：前端视觉与交互规范见 `docs/bot/BOT_UI_SPEC.md`（由 UI 角色维护）
> 本文档所有「官方文件挂载点」均基于当前仓库真实代码实读核对，行号以撰写时的 `main`（`be03292b8d`）为准；落地时若行号漂移，以「锚点代码」为准。

---

## 0.1 Coordinator 最终架构裁决（优先生效，覆盖正文冲突处）

1. **裁决 1（全 Provider 通用 `botPrompt` 注入，替代正文 §11.2 与 §14 #21、#24–#27）**：
   - **不改动** `packages/provider-core/src/server/mcpSession.ts`、`ClaudeAdapterV2.ts`、`CodexAdapterV2.ts`、`CodexDeveloperInstructions.ts`。
   - 统一在 `apps/server/src/orchestration-v2/ProviderTurnStartService.ts`（约第 3028 行组装 `context` 传给 `withInlineContext` 之前）通过 `Effect.serviceOption(BotPromptBuilder.BotPromptBuilder)` 注入 `botPrompt`（仅 3–4 行薄挂载），一次覆盖全部 Provider（Claude / Codex / Antigravity ACP / OpenCode / Grok / Kiro / Pi / Muse / fx）。
   - `BotPromptBuilder` 按 `providerThreadId` 缓存最近一次已注入的 `botPrompt` 内容摘要（sha256），仅在首轮或内容变化时注入，避免每轮重复注入；未提供 `Bot.layer` 或「非 Bot 会话且启用专业 Bot 数为 0」时严格返回 `""`（0 字节），`AgentContextBudget.test.ts` 零变动。
2. **裁决 2（允许秘书 Bot 通过 `ask` 给项目 Bot 派活/转告，修订正文 §4.3 与 §10.2–10.3）**：
   - 秘书 Bot（`owner_direct`）调用 `bot(action="ask", bot="<slug>", task="...", wait?)` 时，目标允许是任意已启用的 **`project` Bot 或 `specialist` Bot**。
   - 普通会话、项目 Bot（`owner_direct` 或 `delegated`）、专业 Bot（`owner_direct`）调用 `ask` 时，目标仍限于已启用的 **`specialist` Bot**。
   - 专业 Bot 的 `delegated` 运行仍禁止调用 `ask`（`permission_denied`）；调用环 `A -> B -> A` 与链深 > 2（允许 `秘书 → 项目 Bot → 专业 Bot` 深度 2）均拒绝（`recursion_denied`）。
   - `ask` 新增可选入参 `wait?: boolean`（默认 `true`，等待 `BotReactor` 在超时如 120s 内完成并返回 `resultPreview`；超时或 `wait: false` 返回运行中的 `run` 供 `run_status` 查询跟踪）。
3. **裁决 3（`McpGatewayHttp.ts` + `mcpGatewayPolicy.ts` 与 `BotMcpFilter` 保持一致）**：
   - `apps/server/src/mcp/mcpGatewayPolicy.ts` 的 `gatewayStillAllows` 增加可选参数 `resolvedTools?: McpProviderSessionTools`（缺省时仍走原 `resolveAgentTools` 逻辑，保证现有单测 0 改动）；`apps/server/src/mcp/McpGatewayHttp.ts` 在调用 `gatewayStillAllows` 处（约第 104 行）通过 `Effect.serviceOption(BotMcpFilter.BotMcpFilter)` 传入过滤后的 tools，保证专业 Bot 挂载的 HTTP MCP 服务器能顺利通过网关鉴权。
4. **裁决 4（收口 `bot-ui` 前端对齐细节，补充正文 §7–§8 与 §15.2）**：
   - `BotStreamEvent` 新增 `{ type: "binding.updated", threadId: ThreadId, binding: BotThreadBinding | null, revision: number }`，在绑定创建、启动失败回滚、删除时广播，保证聊天识别条实时撤条/刷新；
   - `bot.listRuns` 支持 `{ botId?: BotId, limit?: number, before?: string }`（基于 `(created_at, run_id)` 倒序游标，返回 `{ runs, nextBefore: string | null }`），无翻页重复或漏行；
   - `bot.delete` 与 `bot.resolveDeleteApproval(decision="approve")` 必须同时清理 `bot.sqlite` 行与 `stateDir/bots/<botId>/` 目录，并在返回中明确带出 `directoryCleaned: boolean`（目录不存在视为 `true`，删除异常记日志并返回 `false`）；
   - `bot.subscribe` 首帧 `snapshot` 包含 `bots`（`BotListEntry[]`，带 `activeRunCount` 与 `pendingApprovalCount`）、`bindings`、`deleteApprovals`（pending），以及最近最多 20 条 `runs`（不传全量历史，确保侧栏订阅轻量）。

---

## 0. 目录

1. [背景、目标与非目标](#1-背景目标与非目标)
2. [ADR-002 隔离原则](#2-adr-002-隔离原则)
3. [领域模型与三层角色体系](#3-领域模型与三层角色体系)
4. [会话形态与调用机制](#4-会话形态与调用机制)
5. [记忆分层（方案 A：双文件硬隔离）](#5-记忆分层方案-a双文件硬隔离)
6. [删除 Bot 的人工审批门禁](#6-删除-bot-的人工审批门禁)
7. [契约：`packages/contracts/src/bot/*`](#7-契约packagescontractssrcbot)
8. [13 个 `bot.*` WS RPC 方法](#8-13-个-bot-ws-rpc-方法)
9. [`bot.sqlite` 完整 DDL](#9-botsqlite-完整-ddl)
10. [单工具 `bot` 的 11 个 action 与权限矩阵](#10-单工具-bot-的-11-个-action-与权限矩阵)
11. [`BotPromptBuilder` 精确规则](#11-botpromptbuilder-精确规则)
12. [`BotMcpFilter` 精确规则与 `fingerprint` 重算](#12-botmcpfilter-精确规则与-fingerprint-重算)
13. [服务端模块划分：`apps/server/src/bot/*`](#13-服务端模块划分appsserversrcbot)
14. [官方宿主文件极薄挂载点清单](#14-官方宿主文件极薄挂载点清单)
15. [错误码、事件与可观测性](#15-错误码事件与可观测性)
16. [测试与验证清单](#16-测试与验证清单)
17. [风险与开放问题](#17-风险与开放问题)

---

## 1. 背景、目标与非目标

### 1.1 背景

T3 Code 已有「线程 + 项目 + Provider 会话」的核心模型，以及 Crew（多代理协作板面）这一层编排能力。 Crew 解决了「一个线程内临时拉起一组子代理」的问题，但缺少**长期常驻、有身份、有记忆、有职责边界**的代理角色：

- 用户需要一个**总控秘书**，能理解全局意图、创建/管理其他代理、派活与转告；
- 每个真实项目需要一个**项目 Bot**，能在该项目内长期负责工程问题，而不是把上下文堆在用户的 Home Chat；
- 需要一批**领域专家**（Colab、Google Drive 等），它们的能力来自特定 MCP 服务器，不应让这些 MCP 工具污染普通会话的上下文。

### 1.2 目标

1. 在 T3 Code 内**原生内置**三层 Bot 架构：秘书 Bot（`secretary`）/ 项目 Bot（`project`）/ 专业 Bot（`specialist`）。
2. 每个 Bot 拥有独立常驻 Home Chat、独立的记忆文件、独立的调用审计记录。
3. 专业 Bot 的专属 MCP 能力**默认不膨胀**普通会话的工具面（独占 MCP 自动隐藏）。
4. Bot 之间的委托调用是**隔离的临时任务会话**，不污染 Home Chat，且全程可审计、可跳转。
5. 核心记忆与人格（SOUL / CORE_MEMORY）**只允许用户直聊写入**，委托运行期间服务端硬拒绝。
6. 任何由 Bot 发起的删除都必须经过**人类审批门禁**。
7. 全部实现遵守 ADR-002：独立目录、独立落库、官方文件只留极薄挂载点，**不破坏任何现有单测**。

### 1.3 非目标

- 不接入外部 IM / 聊天通道；Bot 只在 T3 Code 内部线程中运行。
- 不改造 `statev2.sqlite` 的表结构与迁移；不新增 `packages/client-runtime` 逻辑。
- 不实现 Bot 之间的自由群聊 / 广播；只有「直聊」与「`ask` 委托」两种交互形态。
- 不做跨环境（Peer Link）Bot 调用；`bot` 工具不注册 `environmentId` 目标，因此天然不可跨环境转发（见 §14 挂载点 8）。

---

## 2. ADR-002 隔离原则

> **ADR-002：Bot 的一切新增代码与状态都必须可被整体摘除，且在未提供 `Bot.layer` 时对现有行为零影响。**

### 2.1 独立目录

| 路径                                 | 内容                                                                                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `packages/contracts/src/bot/*`       | 全部 Schema、MCP 工具入参/出参、WS RPC 声明、scope / aggregate 映射                                        |
| `apps/server/src/bot/*`              | Store / Registry / Service / Reactor / Memory / PromptBuilder / McpFilter / MCP 工具 / WS handlers / layer |
| `apps/web/src/components/bot/*`      | 前端状态、组件、图标（详见 `BOT_UI_SPEC.md`）                                                              |
| `apps/web/src/routes/_chat.bots.tsx` | `/bots` 工作台路由（+ `routeTree.gen.ts` 自动生成）                                                        |
| `docs/bot/*`                         | 本规格与 UI 规格                                                                                           |

**禁止**：在上述目录之外新增 Bot 逻辑文件；禁止把 Bot 状态写进 `packages/client-runtime`。

### 2.2 独立落库

- 数据库文件：`join(ServerConfig.stateDir, "bot.sqlite")`（`ServerConfig.stateDir` 见 `apps/server/src/config.ts:39`，由 `deriveServerPaths` 计算，`config.ts:153`）。
- 使用**私有** SQLite 客户端：`NodeSqliteClient.layer({ filename })`（`@t3tools/shared/nodeSqliteClient`），**不**复用 `statev2.sqlite` 的 `SqlClient` 实例。
- 迁移后必须校验 WAL：读 `PRAGMA journal_mode`，非 `wal`（且非 `memory`）时 `Effect.die`——与 `CrewStore.migrate`（`apps/server/src/crew/CrewStore.ts:388-393`）完全一致的策略。
- `PRAGMA user_version = 1`（Bot 首次落地即为版本 1；后续演进在 `BotStore.migrate` 内按版本号增量）。
- **绝不**修改 `statev2.sqlite` 的表结构、迁移或读取路径。

### 2.3 官方文件只留极薄挂载点

- 所有官方宿主文件（contracts 聚合导出、RPC 穷举表、WS handlers、MCP 注册、server layer）**只增加 import + 一行 spread / 一行 `Layer.provide`**。
- 服务依赖一律通过 `Effect.serviceOption(...)` 可选获取：`Option.isNone` 时走「未启用 Bot」的原始路径，保证**未提供 `Bot.layer` 的现有单测全部不受影响**（包括 `apps/server/src/provider/AgentContextBudget.test.ts`、`apps/server/src/mcp/*.test.ts`、`apps/server/src/crew/*.test.ts`）。
- 注入到模型上下文的任何文本，在未提供 Bot layer 或无启用专业 Bot 时必须是 **0 字节**（见 §11、§16）。

---

## 3. 领域模型与三层角色体系

### 3.1 角色定义

| 角色     | `role`         | 唯一性约束                                                    | 归属项目                | 核心职责                                                                                              |
| -------- | -------------- | ------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| 秘书 Bot | `"secretary"`  | **全局最多 1 个**（部分唯一索引）                             | 无项目工作区（Scratch） | 直连用户 Home Chat；最高管理权限：创建/修改 Bot、向项目 Bot / 专业 Bot 派活与转告；删除必须走人工审批 |
| 项目 Bot | `"project"`    | **每项目最多 1 个**（1:1 绑定真实 `ProjectId`，部分唯一索引） | `boundProjectId`        | 承接该项目的工程问题；通过 `project_launch_thread` 在所属项目内开新 Thread；可呼叫专业 Bot            |
| 专业 Bot | `"specialist"` | 无（按 `slug` 唯一）                                          | 无项目工作区（Scratch） | 领域专家（如 Colab Bot、Google Drive Bot）；可挂载 MCP 并声明 `exclusiveMcpServers`                   |

### 3.2 秘书 Bot（`role: "secretary"`）

- **全局唯一**：由 `bots_single_secretary` 部分唯一索引保证最多 1 个（§9）。
- **直连用户 Home Chat**：秘书的 Home Chat 只允许用户直聊（`callerTrust: "owner_direct"`）。
- **最高管理权限**：
  - 可直接 `bot_create` / `bot_update`（唯一拥有该能力的身份）；所配模式不得宽于秘书线程自身模式，受限的跨环境链接会话拒绝管理动作；
  - 可向项目 Bot / 专业 Bot 派活与转告（`ask` / 直聊转发）。
- **删除任意 Bot 必须走人工审批门禁**：`bot_delete_request` 只创建 `pending` 审批记录，**绝不**立即删库删文件；**不可自删**（目标不得是秘书自身）。
- 秘书**不能**直接执行 `project_launch_thread`（工程项目线程由项目 Bot 在其绑定项目内开启），避免越权在他人项目里开线程。

### 3.3 项目 Bot（`role: "project"`）

- **1:1 绑定真实 T3 `ProjectId`**：`bound_project_id` 非空且唯一（部分唯一索引 `bots_project_unique`）。
- 支持两种来活方式：**用户直聊**（Home Chat）或**秘书转告/派活**。
- 通过 `bot(action="project_launch_thread")` 在**所属项目内**开新 Thread 解决实际工程问题：
  - `workspaceStrategy` 支持 `root` / `worktree`；
  - `worktree` 必须先 `ThreadLaunchService.checkWorktreeBase({ projectId, workspaceStrategy })` 预检；
  - 预检返回 `ThreadLaunchNotRepositoryError` 时**安全降级为 `root`**（与 `CrewService.ts:616-639` 的降级策略一致），并在 `bot_runs` 中记录降级说明；其他错误直接失败返回。
- **避免撑爆 Home Chat**：项目 Bot 的工程工作一律落在新开的项目线程中，Home Chat 只做分派与汇总。
- 可呼叫专业 Bot（`ask`）。

### 3.4 专业 Bot（`role: "specialist"`）

- 按领域能力封装的**共享专家**，例如 Colab Bot、Google Drive Bot。
- 支持挂载指定 MCP 服务器（`mcpServers`）并声明 `exclusiveMcpServers`：
  - **独占 MCP 在普通项目会话中自动隐藏**，以消除 MCP 工具膨胀；
  - **仅在该专业 Bot 的会话中启用**；
  - **例外**：用户在线程 `toolOverrides.mcpServers[name] === true` 中显式强制开启时，普通会话也可见（§12）。
- **目录全局暴露**：所有**启用**的专业 Bot 的 `slug` / `name` / `description` 默认暴露给**所有**项目会话（注入方式见 §11）。
- **0 字节兜底**：当系统内**启用专业 Bot 数为 0** 且当前为**非 Bot 会话**时，对常规会话注入 **0 字节**，确保不破坏 `AgentContextBudget.test.ts`。

---

## 4. 会话形态与调用机制

### 4.1 三种线程绑定（`bot_thread_bindings.binding_kind`）

| `bindingKind`     | 含义                                                 | `callerTrust`    | 谁能在里面说话                         |
| ----------------- | ---------------------------------------------------- | ---------------- | -------------------------------------- |
| `"home"`          | Bot 的常驻 Home Chat                                 | `"owner_direct"` | **仅用户直聊**                         |
| `"delegated_run"` | `ask` 产生的隔离临时任务会话                         | `"delegated"`    | 服务端注入的任务文本 + Bot 自身        |
| `"project_task"`  | 项目 Bot 通过 `project_launch_thread` 开出的项目线程 | `"delegated"`    | 任务文本 + Bot 自身（用户可旁观/介入） |

`callerTrust` 只有两个取值：

- `"owner_direct"`：用户在该 Bot 的 Home Chat 中直接对话；
- `"delegated"`：任何由 `ask` / 派活 / 项目任务驱动的运行。

**`callerTrust` 是服务端权威字段**，由 `bot_thread_bindings` 决定，不接受工具入参伪造。

### 4.2 `ask` 委托运行（隔离临时会话）

外部会话或其他 Bot 通过 `bot(action="ask")` 调用专业 Bot 时：

1. 在**目标专业 Bot 名下**开一个**隔离的临时任务会话**（`bindingKind: "delegated_run"`, `callerTrust: "delegated"`）；
2. 执行并返回结果；
3. **不污染**该 Bot 的 Home Chat（Home Chat 不写入任何委托内容）；
4. 全部执行记录落入 `bot_runs`，供 UI 审计与「打开执行线程」跳转。

### 4.3 防递归与调用环

- **专业 Bot 的委托运行不可再调用 `ask`**：`callerTrust === "delegated"` 且自身 `role === "specialist"` 时调用 `ask` → `permission_denied`。
- **不允许 `A -> B -> A`**：`ask` 时沿 `bot_thread_bindings.caller_bot_id` 回溯调用链，若目标 `botId` 已在链中（含自身）→ `permission_denied`（`code: "recursion_denied"`）。
- **深度上限 2**：普通会话 → 专业 Bot（深度 1）；秘书/项目 Bot → 专业 Bot（深度 1）。链长超过 2 一律拒绝（`ask` 与 `project_launch_thread` 共用该限制）。
- `ask` 的目标**必须是 `role === "specialist"` 且 `enabled === true`**；按 §0.1 裁决 2，秘书 Bot 的 `owner_direct` 直聊还可委托已启用的 `project` Bot。其余身份目标是秘书或项目 Bot 时返回 `permission_denied`。
- 目标 Bot 配置的 `runtimeMode` / `interactionMode` 不得宽于调用方线程当前模式，宽于时拒收 `permission_denied`；新线程继承调用方线程的 `linkOrigin`。

### 4.4 防竞态预绑定（硬性顺序）

必须严格按以下顺序，**不得**先 `launch` 再补绑定：

1. `threadId = yield* ids.allocate.thread({ projectId })`（`IdAllocatorV2.thread`，`packages/provider-core/src/server/IdAllocator.ts:94-97`）；
2. 在同一 SQLite 事务内写入 `bot_thread_bindings`（`thread_id` 主键）与 `bot_runs`（`status = 'queued'`），并 `BotRegistry.track(binding)`；
3. 调用 `ThreadLaunchService.launch({ threadId, ... })`（`ThreadLaunchInput.threadId` 为可选预分配 ID，见 `apps/server/src/orchestration-v2/ThreadLaunchService.ts:109`）；
4. **若 `launch` 失败必须回滚清理绑定**：删除 `bot_thread_bindings` 行、`bot_runs` 标记 `failed`、`BotRegistry.untrack(threadId)`；不得留下孤儿绑定。

理由：线程创建与首个 `run.created` 事件可能在 `launch` 返回前就已广播；若绑定晚于事件，`BotReactor` 会把该线程当成普通线程而漏记状态（这正是 `CrewReactor.compensateStart` 存在的同因）。

### 4.5 Home Thread 的项目归属

| Bot 角色                   | Home Thread 所在项目                                                                                                                                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project`                  | `boundProjectId`                                                                                                                                                                                                                                                                    |
| `secretary` / `specialist` | `ManagedProjectFolders.ensureScratchProject`（`apps/server/src/project/ManagedProjectFolders.ts:119`，返回 `{ projectId }`）获取的**无项目工作区**；不可用（`ScratchError`）时**回退到首个项目**（`ProjectService` 列表第一项）；仍不可用 → `BotFailure({ code: "not_available" })` |

`openHomeThread` 幂等：已存在 `binding_kind = 'home'` 绑定且线程未被删除时直接返回该 `threadId`；线程已删除则清理绑定并重建。

---

## 5. 记忆分层（方案 A：双文件硬隔离）

### 5.1 磁盘布局

```
join(ServerConfig.stateDir, "bots", botId)/
  SOUL.md          # 身份边界 / 人格
  CORE_MEMORY.md   # 核心记忆（用户长期事实、偏好、约定）
  LEARNINGS.md     # 实用经验区（跨任务可复用技巧）
```

### 5.2 写入安全约束（全部服务端强制）

- **防路径穿越**：`botId` 必须通过 `BotId` 品牌 + 正则校验；解析后的绝对路径必须满足 `isWithinRoot(botsRoot, resolvedPath, ...)`（复用 `apps/server/src/workspace/KnownWorkspaces.ts` 的 `isWithinRoot`）；任何不满足 → `BotFailure({ code: "path_invalid" })`。
- **原子写入**：先写同目录临时文件 `<name>.tmp-<uuid>`，`fsync` 后 `rename` 覆盖目标；失败时删除临时文件，绝不产生半截文件。
- **乐观并发（UI 编辑器）**：`bot.memoryWrite` 可带 `baseRevision`（读取时拿到的 `revision`）。服务端在写入前比对当前磁盘内容的摘要，不一致即返回 `BotFailure({ code: "memory_conflict" })` 且**不写盘**；MCP 工具的 `memory_write_core` / `memory_append_learning` 不带该参数，走盲写（Bot 自身是唯一写入者）。
- **目录权限**：创建 `bots/<botId>` 时 `chmod 0o700`（与 `stateDir` 的 `config.ts:213` 一致）。
- **大小与长度限制**：

| 文件             | 单文件上限 | 单次写入上限 | 追加单条上限 |
| ---------------- | ---------- | ------------ | ------------ |
| `SOUL.md`        | 8 KB       | 8 KB         | —            |
| `CORE_MEMORY.md` | 32 KB      | 32 KB        | —            |
| `LEARNINGS.md`   | **32 KB**  | —            | **≤ 600 字** |

超限一律 `BotFailure({ code: "memory_too_large" })`（`LEARNINGS.md` 超限时拒绝追加，**不**静默截断历史）。

### 5.3 写入权限（硬隔离）

| 文件             | `owner_direct`（用户直聊） | `delegated`（委托运行）                 | 人类在 UI 编辑保存 |
| ---------------- | -------------------------- | --------------------------------------- | ------------------ |
| `SOUL.md`        | ✅ 可写                    | ❌ **服务端硬拒绝 `permission_denied`** | ✅ 可写            |
| `CORE_MEMORY.md` | ✅ 可写                    | ❌ **服务端硬拒绝 `permission_denied`** | ✅ 可写            |
| `LEARNINGS.md`   | ✅ 可写                    | ✅ 允许极克制追加                       | ✅ 可写            |

- 任何 `callerTrust === "delegated"` 期间调用 `memory_write_core` 或 `soul_update`，**服务端硬拒绝返回 `permission_denied`**，且**绝不自动写入**（不存在「顺手记一笔」的隐式路径）。
- 服务端**不会**在任何情况下自动改写 `SOUL.md` / `CORE_MEMORY.md`（包括摘要、压缩、归档）。

### 5.4 `LEARNINGS.md` 追加规则

- 入口：`bot(action="memory_append_learning")`。
- **单条 ≤ 600 字**，自动带时间戳（ISO-8601 UTC），格式：`- [2026-12-16T04:06:05Z] <技巧正文>`。
- 文件上限 **32 KB**。
- 内容约束（写入工具描述 + 服务端提示双保险）：**严禁**记录调用方业务细节、一次性代码、密钥/令牌/凭据、用户隐私原文。只允许跨任务可复用的通用技巧。
- 追加是 append-only，不改写既有条目。

### 5.5 读取

- `memory_read` 对**所有**调用身份开放（读不设防），返回三文件内容与元信息。
- WS `bot.memoryRead` 供 UI 编辑器使用，返回 `writable` 标志（UI 据此显示锁形徽标与只读说明）与 `revision`（`sha256(content)` 前 16 位十六进制，供 §5.2 的乐观并发校验使用）。

---

## 6. 删除 Bot 的人工审批门禁

### 6.1 发起（仅秘书）

秘书调用 `bot(action="bot_delete_request", targetBotId, reason)` 时：

1. 校验**非自删**：`targetBotId !== callerBotId`，否则 `BotFailure({ code: "self_delete_forbidden" })`；
2. 校验目标存在且未删除；
3. 校验**不重复挂起**：同一 `target_bot_id` 已存在 `status = 'pending'` 的审批 → `BotFailure({ code: "approval_pending" })`（同时由部分唯一索引兜底，§9）；
4. **只**创建一条 `pending` 的 `BotDeleteApproval` 记录；
5. **绝不**立即删库、删文件、删绑定。

### 6.2 裁决（仅人类 UI）

- 人类用户在 UI 点击确认后调用 WS `bot.resolveDeleteApproval({ approvalId, decision: "approve" | "reject" })`：
  1. 单事务以 `UPDATE ... WHERE status = 'pending'` 获取唯一裁决权：并发的 approve / reject 只有一方成功，另一方返回 `invalid_request` 且不做任何删除；
  2. 审批通过时在**同一 SQLite 事务**内删除目标 Bot 并级联清理 `bot_thread_bindings` / `bot_runs` / `bot_delete_approvals`（含本级审批记录，不保留审计行）；
  3. 事务提交后更新内存索引并**清理目录**：递归删除 `stateDir/bots/<botId>/`（仅在 `isWithinRoot` 校验通过后执行），返回 `directoryCleaned`；
  4. **广播事件**：`bot.deleted`、相关 `binding.updated(null)` 与 `deleteApproval.updated`（`bot.subscribe` 推送）；
  5. **向秘书 Home Chat 写入状态通知**（通过 `ThreadManagementService.dispatch({ type: "message.dispatch", ... })`，标记为非用户来源）。
- `decision: "reject"`：仅把审批标记为 `rejected`（`resolved_at` 记录时间），不做任何删除；已拒绝的审批之后绝不能再被批准删除 Bot。
- **`bot` MCP 工具没有 `resolveDeleteApproval` action**：11 个 action 中不含审批裁决，因此**任何 Bot（包含秘书）都无法自行批准删除**。裁决只能来自 WS（人类 UI）。

### 6.3 WS `bot.delete` 的定位

`bot.delete` 是**人类 UI 侧**的直接删除入口（UI 侧必须二次确认 Modal），与审批流并行存在但**不经过 Bot 工具**。服务端不提供任何让 Bot 触发 `bot.delete` 的通道。

---

## 7. 契约：`packages/contracts/src/bot/*`

### 7.1 `packages/contracts/src/bot/types.ts`

```ts
import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { ProviderOptionSelection } from "../model.ts";
import { ModelSelection } from "../modelSelection.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { ProviderInteractionMode, RuntimeMode } from "../providerPolicy.ts";

export const BotId = TrimmedNonEmptyString.pipe(Schema.brand("BotId"));
export type BotId = typeof BotId.Type;

export const BotRunId = TrimmedNonEmptyString.pipe(Schema.brand("BotRunId"));
export type BotRunId = typeof BotRunId.Type;

export const BotApprovalId = TrimmedNonEmptyString.pipe(Schema.brand("BotApprovalId"));
export type BotApprovalId = typeof BotApprovalId.Type;

/** 目录与工具寻址用的短名；也是记忆目录名与 UI 路由片段的来源。 */
export const BotSlug = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{1,31}$/)),
);
export type BotSlug = typeof BotSlug.Type;

export const BotRole = Schema.Literals(["secretary", "project", "specialist"]);
export type BotRole = typeof BotRole.Type;

/** 服务端权威：谁在驱动这个线程。工具入参不能伪造。 */
export const BotCallerTrust = Schema.Literals(["owner_direct", "delegated"]);
export type BotCallerTrust = typeof BotCallerTrust.Type;

export const BotBindingKind = Schema.Literals(["home", "delegated_run", "project_task"]);
export type BotBindingKind = typeof BotBindingKind.Type;

export const BotRunStatus = Schema.Literals([
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
]);
export type BotRunStatus = typeof BotRunStatus.Type;

export const BotCallerKind = Schema.Literals([
  "user",
  "secretary",
  "project_bot",
  "specialist_bot",
  "thread",
]);
export type BotCallerKind = typeof BotCallerKind.Type;

export const BotDeleteApprovalStatus = Schema.Literals(["pending", "approved", "rejected"]);
export type BotDeleteApprovalStatus = typeof BotDeleteApprovalStatus.Type;

export const BotMemoryFile = Schema.Literals(["soul", "core_memory", "learnings"]);
export type BotMemoryFile = typeof BotMemoryFile.Type;

export const Bot = Schema.Struct({
  id: BotId,
  slug: BotSlug,
  name: TrimmedNonEmptyString,
  role: BotRole,
  /** 一句话能力描述；进入全局专业 Bot 目录注入。 */
  description: Schema.String,
  enabled: Schema.Boolean,
  /** `project` 角色必填；其余角色为 null。 */
  boundProjectId: Schema.NullOr(ProjectId),
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.Array(ProviderOptionSelection),
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  /** 该 Bot 会话中启用的 MCP 服务器名。 */
  mcpServers: Schema.Array(TrimmedNonEmptyString),
  /** 在普通项目会话中自动隐藏的独占 MCP 服务器名。 */
  exclusiveMcpServers: Schema.Array(TrimmedNonEmptyString),
  homeThreadId: Schema.NullOr(ThreadId),
  createdBy: Schema.Literals(["user", "secretary"]),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type Bot = typeof Bot.Type;

export const BotThreadBinding = Schema.Struct({
  threadId: ThreadId,
  botId: BotId,
  bindingKind: BotBindingKind,
  callerTrust: BotCallerTrust,
  /** 调用方线程（普通会话或父 Bot 会话）；用户直聊为 null。 */
  callerThreadId: Schema.NullOr(ThreadId),
  callerBotId: Schema.NullOr(BotId),
  runId: Schema.NullOr(BotRunId),
  createdAt: Schema.DateTimeUtc,
});
export type BotThreadBinding = typeof BotThreadBinding.Type;

export const BotRun = Schema.Struct({
  id: BotRunId,
  botId: BotId,
  threadId: ThreadId,
  callerKind: BotCallerKind,
  callerThreadId: Schema.NullOr(ThreadId),
  callerBotId: Schema.NullOr(BotId),
  task: Schema.String,
  status: BotRunStatus,
  resultPreview: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  createdAt: Schema.DateTimeUtc,
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  finishedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type BotRun = typeof BotRun.Type;

export const BotDeleteApproval = Schema.Struct({
  id: BotApprovalId,
  targetBotId: BotId,
  requestedByBotId: BotId,
  reason: Schema.String,
  status: BotDeleteApprovalStatus,
  createdAt: Schema.DateTimeUtc,
  resolvedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type BotDeleteApproval = typeof BotDeleteApproval.Type;

export const BotMemoryDocument = Schema.Struct({
  botId: BotId,
  file: BotMemoryFile,
  content: Schema.String,
  bytes: Schema.Number,
  updatedAt: Schema.NullOr(Schema.DateTimeUtc),
  /** 当前会话是否可写；UI 据此显示锁形徽标。 */
  writable: Schema.Boolean,
  /**
   * 内容摘要（`sha256(content)` 前 16 位十六进制）。
   * UI 保存时原样回传为 `baseRevision`；服务端比对不一致即 `memory_conflict`，
   * 避免多设备/多标签页互相覆盖（§5.2 的原子写只保证单次写不撕裂，不保证不丢更新）。
   */
  revision: Schema.String,
});
export type BotMemoryDocument = typeof BotMemoryDocument.Type;

/** 目录侧栏用的一行：Bot + 派生计数，避免前端为每个 Bot 各发一次 `bot.listRuns`。 */
export const BotListEntry = Schema.Struct({
  bot: Bot,
  /** `status IN ('queued','running')` 的 run 数。 */
  activeRunCount: Schema.Number,
  /** 以该 Bot 为目标的 `pending` 审批数。 */
  pendingApprovalCount: Schema.Number,
});
export type BotListEntry = typeof BotListEntry.Type;

/** 删除前的影响面；UI 二次确认框与审批卡片都用它渲染「将连带删除什么」。 */
export const BotDeleteImpact = Schema.Struct({
  botId: BotId,
  /** `bot_thread_bindings` 中该 Bot 的行数（含 home / delegated_run / project_task）。 */
  threadCount: Schema.Number,
  runCount: Schema.Number,
  /** 三份记忆文件的总字节数。 */
  memoryBytes: Schema.Number,
  /** 记忆目录内实际存在的文件数（可能小于 3）。 */
  memoryFiles: Schema.Number,
  homeThreadId: Schema.NullOr(ThreadId),
});
export type BotDeleteImpact = typeof BotDeleteImpact.Type;

/** 当前线程在该 Bot 会话里能做什么；服务端权威，前端只做置灰。 */
export const BotThreadPermissions = Schema.Struct({
  canAsk: Schema.Boolean,
  canWriteCoreMemory: Schema.Boolean,
  canWriteSoul: Schema.Boolean,
  canAppendLearning: Schema.Boolean,
  canLaunchProjectThread: Schema.Boolean,
  canManageBots: Schema.Boolean,
  canRequestDelete: Schema.Boolean,
});
export type BotThreadPermissions = typeof BotThreadPermissions.Type;

/** `bot.get({ kind: "bot" })` 的返回。 */
export const BotDetail = Schema.Struct({
  kind: Schema.Literal("bot"),
  bot: Bot,
  bindings: Schema.Array(BotThreadBinding),
  activeRunCount: Schema.Number,
  pendingApprovalCount: Schema.Number,
  /** 三文件各自的 `revision`，编辑器据此判断本地草稿是否过期。 */
  memoryRevisions: Schema.Struct({
    soul: Schema.NullOr(Schema.String),
    core_memory: Schema.NullOr(Schema.String),
    learnings: Schema.NullOr(Schema.String),
  }),
  deleteImpact: BotDeleteImpact,
});
export type BotDetail = typeof BotDetail.Type;

/**
 * `bot.get({ kind: "thread" })` 的返回：聊天识别条按 `threadId` 轻量查绑定。
 * 未绑定任何 Bot 的普通会话返回 `binding: null`，不报错（不是 `not_found`）。
 */
export const BotThreadLookup = Schema.Struct({
  kind: Schema.Literal("thread"),
  threadId: ThreadId,
  /** `home` / `delegated_run` / `project_task` 三者之一；普通会话为 null。 */
  binding: Schema.NullOr(BotThreadBinding),
  bot: Schema.NullOr(Bot),
  /** 非 Bot 线程为 null。 */
  permissions: Schema.NullOr(BotThreadPermissions),
});
export type BotThreadLookup = typeof BotThreadLookup.Type;

/** `bot.get` 的判别联合入参：不新增第 14 个方法。 */
export const BotGetInput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("bot"), botId: BotId }),
  Schema.Struct({ kind: Schema.Literal("thread"), threadId: ThreadId }),
]);
export type BotGetInput = typeof BotGetInput.Type;

export const BotGetResult = Schema.Union([BotDetail, BotThreadLookup]);
export type BotGetResult = typeof BotGetResult.Type;

export const BotSnapshot = Schema.Struct({
  bots: Schema.Array(Bot),
  /** 全量绑定；识别条与侧栏直接从快照里按 `threadId` 索引，不再单发 `bot.get`。 */
  bindings: Schema.Array(BotThreadBinding),
  runs: Schema.Array(BotRun),
  deleteApprovals: Schema.Array(BotDeleteApproval),
  /** 单调递增；客户端丢弃 `revision` 小于已见值的事件（重连回放去重）。 */
  revision: Schema.Number,
});
export type BotSnapshot = typeof BotSnapshot.Type;

/**
 * 每个事件都带 `revision`（同一进程内单调递增，snapshot 之后只增不减）。
 * 客户端保存 `lastRevision`，收到更小值即视为重连回放的旧事件并丢弃。
 */
export const BotStreamEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("snapshot"),
    snapshot: BotSnapshot,
    revision: Schema.Number,
  }),
  Schema.Struct({ type: Schema.Literal("bot.updated"), bot: Bot, revision: Schema.Number }),
  Schema.Struct({ type: Schema.Literal("bot.deleted"), botId: BotId, revision: Schema.Number }),
  Schema.Struct({ type: Schema.Literal("run.updated"), run: BotRun, revision: Schema.Number }),
  Schema.Struct({
    type: Schema.Literal("deleteApproval.updated"),
    approval: BotDeleteApproval,
    revision: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("memory.updated"),
    botId: BotId,
    file: BotMemoryFile,
    /** 写后的新摘要；编辑器据此判断本地草稿是否过期。 */
    memoryRevision: Schema.String,
    revision: Schema.Number,
  }),
]);
export type BotStreamEvent = typeof BotStreamEvent.Type;

export const BotFailureCode = Schema.Literals([
  "invalid_request",
  "not_found",
  "permission_denied",
  "recursion_denied",
  "not_available",
  "secretary_exists",
  "project_bot_exists",
  "slug_taken",
  "bot_disabled",
  "self_delete_forbidden",
  "approval_pending",
  "memory_too_large",
  "memory_conflict",
  "path_invalid",
  "launch_failed",
]);
export type BotFailureCode = typeof BotFailureCode.Type;

/** `OrchestratorMcpFailure` 没有 `permission_denied`，Bot 必须自带错误类型。 */
export class BotFailure extends Schema.TaggedError<BotFailure>()("BotFailure", {
  code: BotFailureCode,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
```

> 说明：`OrchestratorMcpFailure` 的 code 枚举（`packages/contracts/src/orchestratorMcp.ts:1193-1210`）**不含** `permission_denied`，因此记忆/审批相关的拒绝必须用 `BotFailure`。

### 7.2 `packages/contracts/src/bot/mcp.ts`

```ts
import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { ProviderOptionSelection } from "../model.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { ProviderInteractionMode, RuntimeMode } from "../providerPolicy.ts";
import {
  Bot,
  BotCallerTrust,
  BotDeleteApproval,
  BotFailure,
  BotId,
  BotMemoryDocument,
  BotMemoryFile,
  BotRole,
  BotRun,
  BotRunId,
  BotSlug,
} from "./types.ts";

export const BotMcpAction = Schema.Literals([
  "catalog",
  "ask",
  "run_status",
  "memory_read",
  "memory_write_core",
  "memory_append_learning",
  "soul_update",
  "project_launch_thread",
  "bot_create",
  "bot_update",
  "bot_delete_request",
]);
export type BotMcpAction = typeof BotMcpAction.Type;

export const BotMcpInput = Schema.Struct({
  action: BotMcpAction,
  /** catalog / ask / bot_update / bot_delete_request 的目标。 */
  bot: Schema.optional(BotSlug),
  /** ask / project_launch_thread 的任务文本。 */
  task: Schema.optional(Schema.String),
  /** run_status 的目标运行。 */
  runId: Schema.optional(BotRunId),
  /** memory_* / soul_update 的内容。 */
  content: Schema.optional(Schema.String),
  memoryFile: Schema.optional(BotMemoryFile),
  /** bot_create / bot_update 的字段。 */
  name: Schema.optional(TrimmedNonEmptyString),
  role: Schema.optional(BotRole),
  description: Schema.optional(Schema.String),
  enabled: Schema.optional(Schema.Boolean),
  projectId: Schema.optional(ProjectId),
  providerInstanceId: Schema.optional(ProviderInstanceId),
  model: Schema.optional(TrimmedNonEmptyString),
  options: Schema.optional(Schema.Array(ProviderOptionSelection)),
  runtimeMode: Schema.optional(RuntimeMode),
  interactionMode: Schema.optional(ProviderInteractionMode),
  mcpServers: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  exclusiveMcpServers: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  /** project_launch_thread：root 或 worktree。 */
  workspace: Schema.optional(Schema.Literals(["root", "worktree"])),
  baseRef: Schema.optional(Schema.String),
  branch: Schema.optional(Schema.String),
  /** bot_delete_request 的理由。 */
  reason: Schema.optional(Schema.String),
});
export type BotMcpInput = typeof BotMcpInput.Type;

export const BotMcpResult = Schema.Struct({
  action: BotMcpAction,
  summary: Schema.String,
  bots: Schema.optional(Schema.Array(Bot)),
  bot: Schema.optional(Bot),
  run: Schema.optional(BotRun),
  runs: Schema.optional(Schema.Array(BotRun)),
  memory: Schema.optional(Schema.Array(BotMemoryDocument)),
  approval: Schema.optional(BotDeleteApproval),
  threadId: Schema.optional(ThreadId),
  /** 当前调用方在本线程中的信任态，便于模型自解释权限。 */
  callerTrust: Schema.optional(BotCallerTrust),
});
export type BotMcpResult = typeof BotMcpResult.Type;

export const BotMcpError = Schema.Union([BotFailure, OrchestratorMcpFailure]);
```

### 7.3 `packages/contracts/src/bot/rpc.ts`

```ts
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "../auth.ts";
import { ProjectId, ThreadId } from "../baseSchemas.ts";
import { ProviderOptionSelection } from "../model.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { ProviderInteractionMode, RuntimeMode } from "../providerPolicy.ts";
import {
  Bot,
  BotApprovalId,
  BotDeleteApproval,
  BotDetail,
  BotFailure,
  BotGetInput,
  BotGetResult,
  BotId,
  BotListEntry,
  BotMemoryDocument,
  BotMemoryFile,
  BotRole,
  BotRun,
  BotSlug,
  BotStreamEvent,
  BotThreadLookup,
} from "./types.ts";

export const BOT_WS_METHODS = {
  list: "bot.list",
  get: "bot.get",
  ensureSecretary: "bot.ensureSecretary",
  create: "bot.create",
  update: "bot.update",
  delete: "bot.delete",
  memoryRead: "bot.memoryRead",
  memoryWrite: "bot.memoryWrite",
  openHomeThread: "bot.openHomeThread",
  listRuns: "bot.listRuns",
  listDeleteApprovals: "bot.listDeleteApprovals",
  resolveDeleteApproval: "bot.resolveDeleteApproval",
  subscribe: "bot.subscribe",
} as const;

const BotRpcError = Schema.Union([BotFailure, EnvironmentAuthorizationError]);

const BotIdInput = Schema.Struct({ botId: BotId });
```

（各方法定义见 §8。）

```ts
export const BOT_WS_RPCS = [
  WsBotListRpc,
  WsBotGetRpc,
  WsBotEnsureSecretaryRpc,
  WsBotCreateRpc,
  WsBotUpdateRpc,
  WsBotDeleteRpc,
  WsBotMemoryReadRpc,
  WsBotMemoryWriteRpc,
  WsBotOpenHomeThreadRpc,
  WsBotListRunsRpc,
  WsBotListDeleteApprovalsRpc,
  WsBotResolveDeleteApprovalRpc,
  WsBotSubscribeRpc,
] as const;

/** 服务端权威 scope 表：必须覆盖全部 13 个方法，否则 `RPC_REQUIRED_SCOPES` 的 `satisfies` 编译失败。 */
export const BOT_WS_REQUIRED_SCOPES = {
  [BOT_WS_METHODS.list]: AuthOrchestrationReadScope,
  [BOT_WS_METHODS.get]: AuthOrchestrationReadScope,
  [BOT_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
  [BOT_WS_METHODS.listRuns]: AuthOrchestrationReadScope,
  [BOT_WS_METHODS.listDeleteApprovals]: AuthOrchestrationReadScope,
  [BOT_WS_METHODS.memoryRead]: AuthOrchestrationReadScope,
  [BOT_WS_METHODS.ensureSecretary]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.create]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.update]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.delete]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.memoryWrite]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.openHomeThread]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.resolveDeleteApproval]: AuthOrchestrationOperateScope,
} as const;

/** 客户端增量执法：只登记变更类方法（与 CREW_CLIENT_GUARDED_RPC_SCOPES 同策略）。 */
export const BOT_CLIENT_GUARDED_RPC_SCOPES = {
  [BOT_WS_METHODS.ensureSecretary]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.create]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.update]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.delete]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.memoryWrite]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.openHomeThread]: AuthOrchestrationOperateScope,
  [BOT_WS_METHODS.resolveDeleteApproval]: AuthOrchestrationOperateScope,
} as const;

/** 观测聚合标签：Trace 查询与看板依赖它。 */
export const BOT_RPC_AGGREGATES = {
  [BOT_WS_METHODS.list]: "bot",
  [BOT_WS_METHODS.get]: "bot",
  [BOT_WS_METHODS.ensureSecretary]: "bot",
  [BOT_WS_METHODS.create]: "bot",
  [BOT_WS_METHODS.update]: "bot",
  [BOT_WS_METHODS.delete]: "bot",
  [BOT_WS_METHODS.memoryRead]: "bot",
  [BOT_WS_METHODS.memoryWrite]: "bot",
  [BOT_WS_METHODS.openHomeThread]: "bot",
  [BOT_WS_METHODS.listRuns]: "bot",
  [BOT_WS_METHODS.listDeleteApprovals]: "bot",
  [BOT_WS_METHODS.resolveDeleteApproval]: "bot",
  [BOT_WS_METHODS.subscribe]: "bot",
} as const;
```

### 7.4 `packages/contracts/src/bot/index.ts`

```ts
export * from "./types.ts";
export * from "./mcp.ts";
export * from "./rpc.ts";
```

---

## 8. 13 个 `bot.*` WS RPC 方法

| #   | 方法                        | payload                                                                                                                                                                                                                                                                                                                | success                                                                                                 | error                                                                           | stream            |
| --- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------- |
| 1   | `bot.list`                  | `{ role?: BotRole; projectId?: ProjectId; includeDisabled?: boolean }`                                                                                                                                                                                                                                                 | `Schema.Array(BotListEntry)`（每项含 `activeRunCount` / `pendingApprovalCount`）                        | `BotRpcError`                                                                   | –                 |
| 2   | `bot.get`                   | `BotGetInput`（`{kind:"bot",botId}` \| `{kind:"thread",threadId}`）                                                                                                                                                                                                                                                    | `BotGetResult`（`BotDetail` \| `BotThreadLookup`）                                                      | `BotRpcError`                                                                   | –                 |
| 3   | `bot.ensureSecretary`       | `Schema.Struct({})`                                                                                                                                                                                                                                                                                                    | `Bot`（不存在则创建默认秘书并返回；已存在则原样返回）                                                   | `BotRpcError`                                                                   | –                 |
| 4   | `bot.create`                | `{ role: BotRole; slug: BotSlug; name: string; description?: string; projectId?: ProjectId; providerInstanceId: ProviderInstanceId; model: string; options?: ProviderOptionSelection[]; runtimeMode?: RuntimeMode; interactionMode?: ProviderInteractionMode; mcpServers?: string[]; exclusiveMcpServers?: string[] }` | `Bot`                                                                                                   | `BotRpcError`                                                                   | –                 |
| 5   | `bot.update`                | `{ botId: BotId; name?; description?; enabled?; providerInstanceId?; model?; options?; runtimeMode?; interactionMode?; mcpServers?; exclusiveMcpServers? }`（**不允许**改 `role` / `boundProjectId` / `slug`）                                                                                                         | `Bot`                                                                                                   | `BotRpcError`                                                                   | –                 |
| 6   | `bot.delete`                | `{ botId: BotId }`（人类 UI 二次确认后调用）                                                                                                                                                                                                                                                                           | `Schema.Struct({ botId: BotId, deleted: Schema.Literal(true) })`                                        | `BotRpcError`                                                                   | –                 |
| 7   | `bot.memoryRead`            | `{ botId: BotId; file?: BotMemoryFile }`（省略 `file` 返回三文件）                                                                                                                                                                                                                                                     | `Schema.Array(BotMemoryDocument)`（每项带 `revision` 与 `writable`）                                    | `BotRpcError`                                                                   | –                 |
| 8   | `bot.memoryWrite`           | `{ botId: BotId; file: BotMemoryFile; content: string; baseRevision?: string }`（`baseRevision` 为读取时的 `revision`；省略则跳过乐观并发校验）                                                                                                                                                                        | `BotMemoryDocument`（含写入后的新 `revision`）                                                          | `BotRpcError`（`baseRevision` 不匹配 → `BotFailure({code:"memory_conflict"})`） | –                 |
| 9   | `bot.openHomeThread`        | `{ botId: BotId }`                                                                                                                                                                                                                                                                                                     | `Schema.Struct({ threadId: ThreadId, created: Schema.Boolean })`                                        | `BotRpcError`                                                                   | –                 |
| 10  | `bot.listRuns`              | `{ botId?: BotId; threadId?: ThreadId; status?: BotRunStatus; limit?: number; before?: string }`                                                                                                                                                                                                                       | `Schema.Array(BotRun)`                                                                                  | `BotRpcError`                                                                   | –                 |
| 11  | `bot.listDeleteApprovals`   | `{ status?: BotDeleteApprovalStatus }`                                                                                                                                                                                                                                                                                 | `Schema.Array(Schema.Struct({ approval: BotDeleteApproval, targetBot: Bot, impact: BotDeleteImpact }))` | `BotRpcError`                                                                   | –                 |
| 12  | `bot.resolveDeleteApproval` | `{ approvalId: BotApprovalId; decision: Schema.Literals(["approve","reject"]) }`                                                                                                                                                                                                                                       | `Schema.Struct({ approval: BotDeleteApproval, deletedBotId: Schema.NullOr(BotId) })`                    | `BotRpcError`                                                                   | –                 |
| 13  | `bot.subscribe`             | `Schema.Struct({})`                                                                                                                                                                                                                                                                                                    | `BotStreamEvent`（每个事件带单调 `revision`；`snapshot` 含 `bindings`）                                 | `BotRpcError`                                                                   | ✅ `stream: true` |

要点：

- **RPC 穷举是编译期强制的**：
  - `apps/server/src/auth/RpcAuthorization.ts:271` 的 `} as const satisfies Readonly<Record<WsRpcMethod, AuthEnvironmentScope>>` 要求 `WsRpcGroup` 中**每一个**方法都在 `RPC_REQUIRED_SCOPES` 中有条目；
  - `apps/server/src/observability/RpcInstrumentation.ts:296` 的 `satisfies Readonly<Record<WsRpcMethod, string>>` 同理要求 `RPC_AGGREGATES` 全覆盖。
  - 因此 §14 的两处 spread **缺一不可**，否则 `vp run check` 直接类型报错。
- **人类审批只能走 WS**：`bot.resolveDeleteApproval` 只有 WS 方法，MCP `bot` 工具**没有**对应 action（§6.2）。
- `bot.subscribe` 是全量订阅（无 `crewId` 之类的过滤参数），推送 §7.1 的 6 类事件；客户端首次订阅收到 `snapshot`（含 `bindings` 与起始 `revision`），其后每个事件带单调 `revision`。

### 8.1 为前端识别条与侧栏提供的轻量投影

以下全部通过**扩展既有方法的入参/返回**实现，**不新增第 14 个方法**，因此 §7.3 的三张表（`BOT_WS_REQUIRED_SCOPES` / `BOT_CLIENT_GUARDED_RPC_SCOPES` / `BOT_RPC_AGGREGATES`）与 §14 的 28 处挂载点**一个都不需要改**：

| 前端诉求                                                                | 落点                                                                                                | 说明                                                                                                                                                         |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 聊天识别条按 `threadId` 判断「这是不是 Bot 会话、是哪种、能不能写记忆」 | `bot.get({ kind: "thread", threadId })` → `BotThreadLookup`                                         | 一次往返拿 `binding`（`home` / `delegated_run` / `project_task`）+ `callerTrust` + `bot` + `permissions`；普通会话返回 `binding: null`，**不是** `not_found` |
| 侧栏目录的「活跃中 / 待审批」角标                                       | `bot.list` → `Schema.Array(BotListEntry)`                                                           | `activeRunCount` / `pendingApprovalCount` 由服务端一次聚合，前端不再逐 Bot 拉 `bot.listRuns`                                                                 |
| 删除确认框 / 审批卡片的「将连带删除什么」                               | `bot.get({ kind: "bot" })` 的 `deleteImpact`；`bot.listDeleteApprovals` 每项的 `impact`             | 线程数、run 数、记忆字节数与文件数、homeThreadId                                                                                                             |
| 三文件编辑器的并发安全                                                  | `BotMemoryDocument.revision` + `bot.memoryWrite.baseRevision`                                       | 不匹配即 `BotFailure({ code: "memory_conflict" })`；省略 `baseRevision` 时保持旧行为（盲写）                                                                 |
| 「该 Bot 独占隐藏了哪些 MCP」                                           | `BotThreadLookup.bot` / `BotDetail.bot` 上的 `mcpServers` + `exclusiveMcpServers`（`Bot` 既有字段） | 识别条与详情页直接读，无需新字段；`toolOverrides` 强制开启的行为在 §12.2                                                                                     |
| 订阅重连去重                                                            | `BotStreamEvent.revision`（单调）                                                                   | 客户端丢弃 `revision` 小于已见值的事件                                                                                                                       |

权限字段 `BotThreadPermissions` 是**服务端权威**的只读投影：前端仅用于置灰与提示，实际执法在 MCP 工具与 `BotService`（§10.3 权限矩阵）。它与 `callerTrust` 同源，均取 `bot_thread_bindings.caller_trust`，**绝不信入参**。

---

## 9. `bot.sqlite` 完整 DDL

文件：`join(ServerConfig.stateDir, "bot.sqlite")`；私有 `NodeSqliteClient.layer({ filename })`；`PRAGMA user_version = 1`；迁移后校验 `journal_mode` 必须为 `wal`（或 `memory`）。

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS bots (
  bot_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('secretary','project','specialist')),
  description TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  bound_project_id TEXT,
  provider_instance_id TEXT NOT NULL,
  model TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '[]',
  runtime_mode TEXT NOT NULL CHECK (runtime_mode IN ('approval-required','auto-accept-edits','auto','full-access')),
  interaction_mode TEXT NOT NULL CHECK (interaction_mode IN ('default','plan')),
  mcp_servers_json TEXT NOT NULL DEFAULT '[]',
  exclusive_mcp_servers_json TEXT NOT NULL DEFAULT '[]',
  home_thread_id TEXT,
  created_by TEXT NOT NULL CHECK (created_by IN ('user','secretary')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (role <> 'project' OR bound_project_id IS NOT NULL),
  CHECK (role = 'project' OR bound_project_id IS NULL)
);

CREATE TABLE IF NOT EXISTS bot_thread_bindings (
  thread_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
  binding_kind TEXT NOT NULL CHECK (binding_kind IN ('home','delegated_run','project_task')),
  caller_trust TEXT NOT NULL CHECK (caller_trust IN ('owner_direct','delegated')),
  caller_thread_id TEXT,
  caller_bot_id TEXT REFERENCES bots(bot_id) ON DELETE SET NULL,
  run_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bot_runs (
  run_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  caller_kind TEXT NOT NULL CHECK (caller_kind IN ('user','secretary','project_bot','specialist_bot','thread')),
  caller_thread_id TEXT,
  caller_bot_id TEXT REFERENCES bots(bot_id) ON DELETE SET NULL,
  task TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled')),
  result_preview TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS bot_delete_approvals (
  approval_id TEXT PRIMARY KEY,
  target_bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
  requested_by_bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

-- 唯一性
CREATE UNIQUE INDEX IF NOT EXISTS bots_slug ON bots(slug);
-- 秘书全局唯一：最多 1 个
CREATE UNIQUE INDEX IF NOT EXISTS bots_single_secretary
  ON bots(role) WHERE role = 'secretary';
-- 项目 Bot 1:1 绑定项目：每项目最多 1 个
CREATE UNIQUE INDEX IF NOT EXISTS bots_project_unique
  ON bots(bound_project_id) WHERE role = 'project' AND bound_project_id IS NOT NULL;

-- 每个 Bot 最多一个 Home Chat
CREATE UNIQUE INDEX IF NOT EXISTS bot_bindings_home
  ON bot_thread_bindings(bot_id) WHERE binding_kind = 'home';
CREATE INDEX IF NOT EXISTS bot_bindings_bot ON bot_thread_bindings(bot_id, binding_kind);
CREATE INDEX IF NOT EXISTS bot_bindings_run ON bot_thread_bindings(run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bot_bindings_caller_bot
  ON bot_thread_bindings(caller_bot_id) WHERE caller_bot_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS bot_runs_bot_created ON bot_runs(bot_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bot_runs_thread ON bot_runs(thread_id);
CREATE INDEX IF NOT EXISTS bot_runs_status ON bot_runs(status, created_at DESC);

-- 同一目标不得重复挂起 pending 审批
CREATE UNIQUE INDEX IF NOT EXISTS bot_delete_approvals_pending
  ON bot_delete_approvals(target_bot_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS bot_delete_approvals_status
  ON bot_delete_approvals(status, created_at DESC);
```

备注：

- **审计保留**：`bot_runs` 与 `bot_delete_approvals` 在 Bot 被删除时随 `ON DELETE CASCADE` 一并清理；UI 审计在删除前已通过 `bot.listRuns` 拿到快照。若产品要求删除后仍可审计，实现时改为 `ON DELETE SET NULL` + `bot_id` 冗余列（本规格默认采用 CASCADE，删除即彻底）。
- `bots_single_secretary` 使用 `ON bots(role) WHERE role = 'secretary'` 的部分唯一索引：表中至多一行 `role='secretary'`，即全局唯一。
- 所有时间列为 ISO-8601 UTC 文本（与 `CrewStore` 的 `iso(...)` 一致）。
- 迁移完成后：`PRAGMA user_version = 1`，并读取 `PRAGMA journal_mode`，非 `wal`/`memory` 时 `Effect.die("bot.sqlite must run in WAL mode, got ...")`。

---

## 10. 单工具 `bot` 的 11 个 action 与权限矩阵

### 10.1 工具声明（`apps/server/src/bot/mcp/tools.ts`）

```ts
const BotTool = Tool.make("bot", {
  description: "<见下>",
  parameters: BotMcpInput,
  success: BotMcpResult,
  failure: Schema.Union([BotFailure, OrchestratorMcpFailure]),
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, BotService.BotService, ...],
})
  .annotate(Tool.Title, "Bot 秘书 / 项目 / 专业 Bot")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, enabledWhen);
```

工具描述（模型可见文案，需进 evals 流程）要点：

- 说明 11 个 action 的用途与必填字段；
- 明确「核心记忆与人格只有用户直聊可写」；
- 明确「删除只能发起审批，不能直接删除」；
- 明确「`ask` 只能找专业 Bot，且专业 Bot 的委托运行不能再 `ask`」。

`enabledWhen`（`apps/server/src/bot/mcp/BotMcpVisibility.ts`，参照 `CrewMcpVisibility.ts:15-23`）：

```ts
export const makeEnabledWhen = (isBotThread: (threadId: ThreadId) => boolean) => (): boolean => {
  const fiber = Fiber.getCurrent();
  const scope =
    fiber && Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext);
  const thread = scope?.thread;
  if (thread === undefined) return false; // 外部 MCP 客户端不可见
  if (thread.subagent === true) return false; // 原生子代理不可见
  return true; // 其余线程可见（目录全局暴露）
};
```

> `enabledWhen` 必须登记进 `McpToolAccess.THREAD_ONLY`（§14 挂载点 8），否则 `McpToolAccess.routed` 会在 `McpToolAccess.ts:471-477` 直接 `Effect.die`。

### 10.2 11 个 action：入参 / 返回

| action                   | 必填入参                        | 可选入参                                                                                                                           | 返回（`BotMcpResult`）                                       | 说明                                                                                                                                 |
| ------------------------ | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `catalog`                | –                               | –                                                                                                                                  | `bots`（全部启用 Bot 的 `slug`/`name`/`role`/`description`） | 任何线程可调用；用于模型自发现                                                                                                       |
| `ask`                    | `bot`（目标 slug）、`task`      | `wait`                                                                                                                             | `run`、`threadId`、`summary`                                 | 目标必须是**启用**的 `specialist`（秘书 `owner_direct` 还可委托已启用的 `project`）；在目标名下开 `delegated_run`                    |
| `run_status`             | `runId`                         | –                                                                                                                                  | `run`（+ `runs` 列表形式可选）                               | 只能查自己发起的 run；秘书可查全部                                                                                                   |
| `memory_read`            | –                               | `bot`（默认自身）、`memoryFile`                                                                                                    | `memory`（三文件文档）                                       | 读不设防                                                                                                                             |
| `memory_write_core`      | `content`                       | `bot`（默认自身）                                                                                                                  | `memory`                                                     | 仅 `owner_direct`；`delegated` 硬拒                                                                                                  |
| `memory_append_learning` | `content`（≤600 字）            | `bot`（默认自身）                                                                                                                  | `memory`                                                     | `owner_direct` 与 `delegated` 均可；带时间戳；32KB 上限                                                                              |
| `soul_update`            | `content`                       | `bot`（默认自身）                                                                                                                  | `memory`                                                     | 仅 `owner_direct`；`delegated` 硬拒                                                                                                  |
| `project_launch_thread`  | `task`                          | `workspace`（`root`/`worktree`）、`baseRef`、`branch`                                                                              | `run`、`threadId`                                            | 仅 `project` Bot；目标项目必须是 `boundProjectId`；`worktree` 先 `checkWorktreeBase`，`ThreadLaunchNotRepositoryError` 时降级 `root` |
| `bot_create`             | `role`、`slug`、`name`、`model` | `description`、`projectId`、`providerInstanceId`、`options`、`runtimeMode`、`interactionMode`、`mcpServers`、`exclusiveMcpServers` | `bot`                                                        | 仅秘书；`role='secretary'` 时返回 `secretary_exists`（秘书唯一）                                                                     |
| `bot_update`             | `bot`                           | `name`、`description`、`enabled`、`model`、`options`、`runtimeMode`、`interactionMode`、`mcpServers`、`exclusiveMcpServers`        | `bot`                                                        | 仅秘书；不可改 `role`/`slug`/`boundProjectId`                                                                                        |
| `bot_delete_request`     | `bot`（目标 slug）、`reason`    | –                                                                                                                                  | `approval`（`status: "pending"`）                            | 仅秘书；非自删；同目标不得重复挂起；**绝不立即删除**                                                                                 |

### 10.3 权限矩阵（按调用身份）

列含义：

- **普通会话**：非 Bot 线程（`bot_thread_bindings` 中无该 `threadId`）。
- **秘书 / 项目 / 专业**：该 Bot 的线程；`owner_direct` = 用户在其 Home Chat 直聊；`delegated` = 该 Bot 的委托运行 / 项目任务线程。

| action                   | 普通会话                              | 秘书 `owner_direct`        | 秘书 `delegated`           | 项目 Bot `owner_direct`   | 项目 Bot `delegated`       | 专业 Bot `owner_direct` | 专业 Bot `delegated`             |
| ------------------------ | ------------------------------------- | -------------------------- | -------------------------- | ------------------------- | -------------------------- | ----------------------- | -------------------------------- |
| `catalog`                | ✅                                    | ✅                         | ✅                         | ✅                        | ✅                         | ✅                      | ✅                               |
| `ask`                    | ✅（仅 `specialist` 目标）            | ✅                         | ✅（受调用环限制）         | ✅                        | ✅（受调用环限制）         | ✅（受调用环限制）      | ❌ `permission_denied`（防递归） |
| `run_status`             | ✅（仅自己发起的 run）                | ✅（全部）                 | ✅（仅本调用链）           | ✅（自身相关）            | ✅（仅本调用链）           | ✅（自身相关）          | ✅（仅本调用链）                 |
| `memory_read`            | ❌ `permission_denied`（无 Bot 身份） | ✅                         | ✅                         | ✅                        | ✅                         | ✅                      | ✅                               |
| `memory_write_core`      | ❌                                    | ✅                         | ❌ **`permission_denied`** | ✅                        | ❌ **`permission_denied`** | ✅                      | ❌ **`permission_denied`**       |
| `memory_append_learning` | ❌                                    | ✅                         | ✅（≤600 字 / 32KB）       | ✅                        | ✅（≤600 字 / 32KB）       | ✅                      | ✅（≤600 字 / 32KB）             |
| `soul_update`            | ❌                                    | ✅                         | ❌ **`permission_denied`** | ✅                        | ❌ **`permission_denied`** | ✅                      | ❌ **`permission_denied`**       |
| `project_launch_thread`  | ❌                                    | ❌ `permission_denied`     | ❌                         | ✅（仅 `boundProjectId`） | ✅（仅 `boundProjectId`）  | ❌                      | ❌                               |
| `bot_create`             | ❌                                    | ✅                         | ❌                         | ❌                        | ❌                         | ❌                      | ❌                               |
| `bot_update`             | ❌                                    | ✅                         | ❌                         | ❌                        | ❌                         | ❌                      | ❌                               |
| `bot_delete_request`     | ❌                                    | ✅（非自删、不可重复挂起） | ❌                         | ❌                        | ❌                         | ❌                      | ❌                               |

补充规则：

1. **没有「直接删除」action**：11 个 action 中不存在删除实现，Bot 无法绕过审批门禁。
2. **没有 `resolveDeleteApproval` action**：审批裁决只能由人类经 WS 发起。
3. 所有 `delegated` 判定来自 `bot_thread_bindings.caller_trust`，**不信任**工具入参。
4. 目标 Bot `enabled === false` 时，`ask` / `bot_update` 返回 `bot_disabled`（秘书可通过 `bot_update` 重新启用）。
5. 调用环：任何 `ask` 都回溯 `caller_bot_id` 链，目标已在链中 → `recursion_denied`；链深 > 2 → `recursion_denied`。

---

## 11. `BotPromptBuilder` 精确规则

### 11.1 职责

为**每个线程会话**生成要注入模型上下文的 Bot 文本（记作 `botPrompt: string`），并保证：

- 未提供 `Bot.layer` → `botPrompt` 为 `undefined`（0 字节）；
- 非 Bot 会话且启用专业 Bot 数为 0 → `botPrompt` 为 `""`（0 字节）；
- 其余情况按 §11.3 拼装。

### 11.2 注入通道（唯一）

`botPrompt` 经由 **MCP 会话配置**下发给适配器，与 `browserToolsAvailable` / `capabilities` 同路：

1. `packages/provider-core/src/server/mcpSession.ts` 的 `McpProviderSessionConfig`（当前 `mcpSession.ts:58`）新增**可选**字段 `readonly botPrompt?: string`；
2. `ProviderSessionManager.prepareMcpSession`（`ProviderSessionManager.ts:823-949`）在两处 `mcpSessions.set({...})`（`889-899`、`928-945`）写入 `botPrompt`；
3. Claude：`ClaudeAdapterV2.makeClaudeQueryOptions`（声明 `ClaudeAdapterV2.ts:2853`，`systemPrompt.append` 拼装 `3038-3056`）新增可选入参 `botPromptAppend?: string`，作为独立一段 append；调用点 `ClaudeAdapterV2.ts:15690-15723` 传 `mcpSession?.botPrompt`；
4. Codex：`CodexDeveloperInstructions.buildCodexAdditionalContext`（`CodexDeveloperInstructions.ts:46`）新增可选 `botPrompt`，非空时产出 `t3_code_bots_01..NN` 条目；`CodexAdapterV2.buildCodexTurnStartParams`（`CodexAdapterV2.ts:1028`）接收并在 `8857-8871` 调用点传入。

**硬约束**：`AgentContextBudget.test.ts` 的三条测量路径（`claudeSystemAppend` `121-133`、`codexAdditionalContext` `135-143`、`layerTools` 工具列表 `145-148`）在未提供 Bot layer、且调用未带 `botPrompt` 参数时**必须 0 变化**。因此所有新增参数都是 optional、默认 `undefined`，且 `bot` 工具注册在 `layerTools` **之外**（§14 挂载点 9）。

### 11.3 拼装规则

**A. 非 Bot 会话**

- 启用专业 Bot 数 = 0 → `""`（0 字节，**必须**）。
- 启用专业 Bot 数 > 0 → 仅注入「专业 Bot 目录」段：

```
<t3-bots>
可用专业 Bot（通过 bot(action="ask", bot="<slug>", task="...") 委托；它们各自拥有专属 MCP 能力）：
- <slug> — <name>：<description 截断至 200 字>
...
</t3-bots>
```

- 只包含 `role = "specialist" && enabled === true` 的 Bot；
- 每条 `description` 截断到 200 字（超出加 `…`）；
- 整段字节上限 **2,000**；超出按 `slug` 字典序保留前若干条并追加「（其余 N 个见 bot(action="catalog")）」。

**B. Bot 会话（`home` / `delegated_run` / `project_task`）**

按固定顺序拼装，段与段之间空一行：

1. **身份段**：`role`、`name`、`slug`、`bindingKind`、`callerTrust`（`owner_direct` 文案为「用户直聊 · 核心记忆可写」，`delegated` 文案为「委托任务 · 核心记忆只读」）。
2. **SOUL.md 全文**（上限 8 KB，超出截断并标注 `…（已截断）`）。
3. **CORE_MEMORY.md 全文**（上限 8 KB 注入，超出截断；`delegated` 时附加「本段只读，禁止调用 memory_write_core / soul_update」）。
4. **LEARNINGS.md 尾部**（最多取最近 20 条或 4 KB，先到为准）。
5. **专业 Bot 目录段**（同 A）。
6. **工具规则段**：`ask` 仅在允许时可用（`delegated` + `specialist` 明确写「禁止调用 ask」）；删除只能 `bot_delete_request`；`project_launch_thread` 仅项目 Bot 可用。

**C. 稳定性与幂等**

- 同一 `(botId, 三文件内容哈希, 启用专业 Bot 目录版本)` 必须产出**逐字节相同**的文本（便于缓存与 diff）。
- 文本用固定标记 `<t3-bots>` / `</t3-bots>` 包裹，便于日志排查与 evals。
- **绝不**在 prompt 中出现：密钥、token、完整文件路径、`bot.sqlite` 细节。

**D. Codex 分片**

Codex 对 `additionalContext` 单值有 `CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000`（`CodexDeveloperInstructions.ts:12`）的静默截断限制，因此 `botPrompt` 必须按 UTF-8 字节切成 ≤ 4,000 的片段，键名 `t3_code_bots_01`、`t3_code_bots_02`……（按 key 顺序发送）。

---

## 12. `BotMcpFilter` 精确规则与 `fingerprint` 重算

### 12.1 挂载位置

在 `ProviderSessionManager.agentAccessSettings`（`ProviderSessionManager.ts:594-686`）内，两处 `resolveAgentTools(settings, thread.projectId, thread.toolOverrides)`（`636-639`、`647-650`）的结果之上，套一层：

```ts
const botFilter = yield* Effect.serviceOption(BotMcpFilter.BotMcpFilter); // 与 524-526 同处读取
...
tools: yield* withEnvironmentReferences(
  threadId,
  yield* BotMcpFilter.apply(botFilter, { threadId, settings, tools: resolveAgentTools(...) }),
),
```

`Option.isNone(botFilter)` → **原样返回 `tools`**（0 行为变化）。

### 12.2 规则

设：

- `H` = 所有 `enabled === true` 的专业 Bot 的 `exclusiveMcpServers` 的并集（去重）；
- `B` = 当前线程绑定的 Bot（无绑定则 `B = null`）；
- `forceOn(name)` = `thread.toolOverrides?.mcpServers?.[name] === true`（用户显式强制开启）。

**非 Bot 会话（`B = null`）**

```
servers' = tools.servers.filter(s => !H.has(s.name) || forceOn(s.name))
```

- `toolOverrides` 中 `false` 或缺省 → 仍然隐藏；
- 只有 `true` 能强制开启（与 `ThreadToolOverrides` 语义一致：`true` 打开、`false` 关闭、缺省跟随设置）。

**Bot 会话（`B != null`）**

```
hidden = H \ B.mcpServers
servers' = (tools.servers.filter(s => !hidden.has(s.name) || forceOn(s.name)))
           ∪ (B.mcpServers 中被 settings 关闭、但该 Bot 声明挂载的服务器)
```

- 「被 settings 关闭但 Bot 声明挂载」的服务器，从 `resolveProjectSettings(settings, thread.projectId).settings.mcpServers[name]` 重建 `ResolvedMcpServer`（`{ name, transport }`）后并入，保证该专业 Bot 会话里能力可用；
- Bot 自己的独占服务器**不隐藏**；
- 其他 Bot 的独占服务器**仍然隐藏**（除非用户 `forceOn`）。

**不变式**

- `disabledSkills`、`disabledAgentMcpServers` **原样透传**，Bot 不改技能与 agent 自带服务器开关。
- 结果必须按 `name` 排序（与 `resolveAgentTools.ts:39` 的 `toSorted(localeCompare)` 一致）。

### 12.3 `fingerprint` 重算规则（强制）

**禁止**手写或复用旧 `fingerprint`。过滤后必须调用 `agentTools(...)`（`apps/server/src/mcp/resolveAgentTools.ts:47-64`）重算：

```ts
return agentTools(servers', tools.disabledSkills, tools.disabledAgentMcpServers);
```

`agentTools` 的既有语义（不得改动）：

- `disabledSkills` / `disabledAgentMcpServers` 去重并排序；
- `fingerprint = (servers.length === 0 && disabledSkills.length === 0 && disabledAgentMcpServers.length === 0) ? "" : JSON.stringify({ servers, disabledSkills, disabledAgentMcpServers })`；
- `disabledAgentMcpServers` 为空时字段省略。

语义后果（必须写进实现注释与测试）：

1. 独占隐藏状态变化 → `fingerprint` 变化 → 适配器判定会话过期并重建 MCP 连接（正确：工具面真的变了）；
2. 无变化 → `fingerprint` 不变 → 不触发无谓重连；
3. `fingerprint` 只比较、**从不外发**（含密钥的完整配置不泄露）。

---

## 13. 服务端模块划分：`apps/server/src/bot/*`

| 文件                      | 职责                                                                                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BotStore.ts`             | `bot.sqlite` 私有客户端 + `migrate`（DDL、`user_version = 1`、WAL 校验）+ 全部 CRUD；导出 `layer` / `layerWithSqlite(filename)` / `layerWithClient`（照 `CrewStore.ts:789-806`） |
| `BotRegistry.ts`          | 内存索引：`threadId → binding`、`botId → Bot`、调用链回溯；启动时从 Store 装载                                                                                                   |
| `BotMemory.ts`            | 三文件读写：路径校验（`isWithinRoot`）、原子写、大小限制、时间戳追加                                                                                                             |
| `BotPromptBuilder.ts`     | §11 规则，产出 `botPrompt`                                                                                                                                                       |
| `BotMcpFilter.ts`         | §12 规则，产出过滤后的 `McpProviderSessionTools`（并重算 `fingerprint`）                                                                                                         |
| `BotService.ts`           | 业务编排：`ensureSecretary` / `create` / `update` / `delete` / `ask` / `run` / `projectLaunchThread` / `memory*` / `deleteApproval`                                              |
| `BotReactor.ts`           | 订阅 `OrchestratorV2.streamDomainEvents`，维护 `bot_runs` 状态（`queued→running→completed/failed/cancelled`）、镜像结果摘要（参照 `CrewReactor.ts:77-102` 的 `mirror`）          |
| `BotEvents.ts`            | `bot.subscribe` 的事件发布（`BotStreamEvent`）                                                                                                                                   |
| `wsHandlers.ts`           | 13 个 WS handler + `optionalLayer`（照 `crew/wsHandlers.ts:21-28` 用 `Effect.serviceOption`）                                                                                    |
| `layer.ts`                | 组合上述 layer（照 `crew/layer.ts`），导出单一 `Bot.layer`                                                                                                                       |
| `mcp/tools.ts`            | `Tool.make("bot", ...)` + `enabledWhen`                                                                                                                                          |
| `mcp/BotMcpVisibility.ts` | `makeEnabledWhen`                                                                                                                                                                |
| `mcp/handlers.ts`         | `McpToolAccess.toLayer(BotToolkit, { bot: McpToolAccess.actsAsCaller(dispatch) })`（照 `crew/mcp/handlers.ts:243-245`）                                                          |

关键实现约定：

- 服务方法用 `Effect.fn("BotService.xxx")` 命名（与仓库 Effect 规范一致）。
- `ask` 严格按 §4.4 的四步顺序；失败回滚用 `Effect.onError` / `Effect.acquireUseRelease` 保证绑定清理。
- 任何 `BotFailure` 的 `message` 使用**简体中文**（与 Crew 一致）。

---

## 14. 官方宿主文件极薄挂载点清单

> 行号基于撰写时的仓库状态（`main` @ `be03292b8d`）。落地时若漂移，以「锚点」定位。

| #   | 文件                                                           | 当前行号                                                                            | 锚点代码                                                                                                                     | 插入方式                                                                                                                                                                       |
| --- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `packages/contracts/src/index.ts`                              | **87**                                                                              | `export * from "./crew/index.ts";`                                                                                           | 在其后新增一行 `export * from "./bot/index.ts";`                                                                                                                               |
| 2   | `packages/contracts/src/rpc.ts`                                | **52**                                                                              | `import { CREW_WS_RPCS } from "./crew/rpc.ts";`                                                                              | 旁加 `import { BOT_WS_RPCS } from "./bot/rpc.ts";`                                                                                                                             |
| 3   | `packages/contracts/src/rpc.ts`                                | **2985**                                                                            | `...CREW_WS_RPCS,`（`WsRpcGroup.make(...)` 内，`.middleware(RpcScopeAuthorization)` 在 2986）                                | 追加一行 `...BOT_WS_RPCS,`                                                                                                                                                     |
| 4   | `packages/contracts/src/clientRpcPermissions.ts`               | **19**                                                                              | `import { CREW_CLIENT_GUARDED_RPC_SCOPES } from "./crew/rpc.ts";`                                                            | 旁加 `import { BOT_CLIENT_GUARDED_RPC_SCOPES } from "./bot/rpc.ts";`                                                                                                           |
| 5   | `packages/contracts/src/clientRpcPermissions.ts`               | **117**                                                                             | `...CREW_CLIENT_GUARDED_RPC_SCOPES,`（`CLIENT_GUARDED_RPC_SCOPES` 内）                                                       | 追加一行 `...BOT_CLIENT_GUARDED_RPC_SCOPES,`                                                                                                                                   |
| 6   | `apps/server/src/auth/RpcAuthorization.ts`                     | **3**                                                                               | `CREW_WS_REQUIRED_SCOPES,`（import 列表）                                                                                    | 旁加 `BOT_WS_REQUIRED_SCOPES,`                                                                                                                                                 |
| 7   | `apps/server/src/auth/RpcAuthorization.ts`                     | **270**                                                                             | `...CREW_WS_REQUIRED_SCOPES,`（`} as const satisfies Readonly<Record<WsRpcMethod, AuthEnvironmentScope>>` 在 **271**）       | 追加一行 `...BOT_WS_REQUIRED_SCOPES,`（**必须**，否则类型报错）                                                                                                                |
| 8   | `apps/server/src/observability/RpcInstrumentation.ts`          | **3**                                                                               | `CREW_RPC_AGGREGATES,`（import）                                                                                             | 旁加 `BOT_RPC_AGGREGATES,`                                                                                                                                                     |
| 9   | `apps/server/src/observability/RpcInstrumentation.ts`          | **295**                                                                             | `...CREW_RPC_AGGREGATES,`（`satisfies` 在 **296**）                                                                          | 追加一行 `...BOT_RPC_AGGREGATES,`（**必须**，否则类型报错）                                                                                                                    |
| 10  | `apps/server/src/ws.ts`                                        | **157**                                                                             | `import * as CrewWsHandlers from "./crew/wsHandlers.ts";`                                                                    | 旁加 `import * as BotWsHandlers from "./bot/wsHandlers.ts";`                                                                                                                   |
| 11  | `apps/server/src/ws.ts`                                        | **2734-2735**                                                                       | `const handlers = ServerWsRpcGroup.of({` / `...(yield* CrewWsHandlers.make),`                                                | 追加一行 `...(yield* BotWsHandlers.make),`                                                                                                                                     |
| 12  | `apps/server/src/ws.ts`                                        | **4825**                                                                            | `const crewLayer = yield* CrewWsHandlers.optionalLayer;`                                                                     | 旁加 `const botLayer = yield* BotWsHandlers.optionalLayer;`                                                                                                                    |
| 13  | `apps/server/src/ws.ts`                                        | **4947**                                                                            | `Layer.provide(crewLayer),`                                                                                                  | 追加一行 `Layer.provide(botLayer),`                                                                                                                                            |
| 14  | `apps/server/src/server.ts`                                    | **71**                                                                              | `import * as Crew from "./crew/layer.ts";`                                                                                   | 旁加 `import * as Bot from "./bot/layer.ts";`                                                                                                                                  |
| 15  | `apps/server/src/server.ts`                                    | **1040**                                                                            | `Layer.provide(Layer.merge(PeerLinkRequests.layer, Crew.layer)),`                                                            | 改为 `Layer.provide(Layer.mergeAll(PeerLinkRequests.layer, Crew.layer, Bot.layer)),`（或旁加一行 `Layer.provide(Bot.layer)`）                                                  |
| 16  | `apps/server/src/mcp/McpHttpServer.ts`                         | **37**                                                                              | `import { CrewToolkit } from "../crew/mcp/tools.ts";`                                                                        | 旁加 `import { BotToolkit } from "../bot/mcp/tools.ts";` 与 `import * as BotHandlers from "../bot/mcp/handlers.ts";`                                                           |
| 17  | `apps/server/src/mcp/McpHttpServer.ts`                         | **1691**                                                                            | `export const layerCrewRegistration = toolkitRegistration(CrewToolkit, CrewHandlers.layer);`                                 | 旁加 `export const layerBotRegistration = toolkitRegistration(BotToolkit, BotHandlers.layer);`（**必须放在 `layerTools` 之外**，见 #18）                                       |
| 18  | `apps/server/src/mcp/McpHttpServer.ts`                         | **1958**                                                                            | `Layer.mergeAll(layerTools, layerToolSearch, layerMilestoneEvents, layerCrewRegistration)`                                   | 追加 `layerBotRegistration`（保持 `bot` 工具**不在** `layerTools` 内，`AgentContextBudget` 不测量它）                                                                          |
| 19  | `apps/server/src/mcp/McpToolAccess.ts`                         | **35**                                                                              | `import { enabledWhen as crewEnabledWhen } from "../crew/mcp/tools.ts";`                                                     | 旁加 `import { enabledWhen as botEnabledWhen } from "../bot/mcp/tools.ts";`                                                                                                    |
| 20  | `apps/server/src/mcp/McpToolAccess.ts`                         | **447-451**                                                                         | `const THREAD_ONLY = new Set<unknown>([ ... crewEnabledWhen, ]);`                                                            | 在集合内追加 `botEnabledWhen,`（**必须**，否则 `routed` 在 `471-477` 直接 `Effect.die`）                                                                                       |
| 21  | `packages/provider-core/src/server/mcpSession.ts`              | **58**                                                                              | `export interface McpProviderSessionConfig {`                                                                                | 新增可选字段 `readonly botPrompt?: string;`                                                                                                                                    |
| 22  | `apps/server/src/orchestration-v2/ProviderSessionManager.ts`   | **524-526**                                                                         | `const serverSettings = yield* Effect.serviceOption(...)` 等                                                                 | 旁加 `const botFilter = yield* Effect.serviceOption(BotMcpFilter.BotMcpFilter);` 与 `const botPromptBuilder = yield* Effect.serviceOption(BotPromptBuilder.BotPromptBuilder);` |
| 23  | `apps/server/src/orchestration-v2/ProviderSessionManager.ts`   | **636-639** 与 **647-650**                                                          | `tools: yield* withEnvironmentReferences(threadId, resolveAgentTools(settings, thread.projectId, thread.toolOverrides)),`    | 包一层 `BotMcpFilter.apply(...)`（§12.1）                                                                                                                                      |
| 24  | `apps/server/src/orchestration-v2/ProviderSessionManager.ts`   | **836** 与 **889-899**、**928-945**                                                 | `} = yield* agentAccessSettings(threadId);` / 两处 `mcpSessions.set({...})`                                                  | 计算 `botPrompt` 并在两处 `set` 中加入 `botPrompt` 字段（§11.2）                                                                                                               |
| 25  | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` | **2853**（签名）/ **3038-3056**（`systemPrompt.append`）/ **15690-15723**（调用点） | `export function makeClaudeQueryOptions(input: {` … `systemPrompt: { type: "preset", preset: "claude_code", append: [...] }` | 新增可选入参 `botPromptAppend?: string`；非空时作为独立一段 append；调用点传 `mcpSession?.botPrompt`                                                                           |
| 26  | `apps/server/src/provider/CodexDeveloperInstructions.ts`       | **46**（`buildCodexAdditionalContext`）                                             | `export function buildCodexAdditionalContext(runtime, toolsAvailable = true)`                                                | 新增可选第三参 `botPrompt?: string`，非空时产出 `t3_code_bots_01..NN`（≤ 4,000 字节/片，见 `CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES` 第 **12** 行）                           |
| 27  | `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts`  | **1028**（`buildCodexTurnStartParams`）/ **8857-8871**（调用点）                    | `export const buildCodexTurnStartParams = Effect.fn(...)`                                                                    | 新增可选入参 `botPrompt`，转交 #26；调用点传 `mcpSession?.botPrompt`                                                                                                           |
| 28  | `apps/server/src/mcp/resolveAgentTools.ts`                     | **47-64**                                                                           | `export function agentTools(servers, skills, agentServersOff = [])`                                                          | **不改**；仅被 `BotMcpFilter` 复用（`fingerprint` 重算，§12.3）                                                                                                                |

### 14.1 挂载点注意事项

1. **`ws.ts` 的 RPC 分组**：`SPLIT_WS_RPC_PREFIXES`（`ws.ts:1216-1223`）为 `server / pullRequests / issues / issueTrackers / provider / orchestration`。`bot.*` **不在**其中，因此 13 个方法全部进入 `OtherWsRpcGroup`（`ws.ts:1232`）。该组的类型实例化成本随方法数增长（注释见 `ws.ts:1210-1215`），落地后需观察 `vp run check` 的类型检查耗时；必要时再拆一组前缀 `"bot"`。
2. **不要把 `bot` 工具放进 `layerTools`**：`AgentContextBudget.test.ts:145-148` 只测量 `McpHttpServer.layerTools`；`layerBotRegistration` 与 `layerCrewRegistration`（`McpHttpServer.ts:1690-1691` 的注释明确说明 Crew 被刻意排除）同级合并到 `McpHttpServer.ts:1958`。
3. **不要给 `bot` 工具加 `environmentId` 目标**：`McpToolAccess.takesLinkedEnvironment`（`McpToolAccess.ts:433-440`）会让带该字段的工具走跨环境转发；Bot 明确不支持跨环境，因此参数 Schema 中**不得**出现 `OrchestratorMcpEnvironmentTarget`。
4. **handler 声明必须用 `actsAsCaller`**：`McpToolAccess.toLayer`（`522-534`）要求「以调用线程身份行动」的工具带 `THREAD_ONLY` 中的 `EnabledWhen`（#20）。
5. **单测兼容**：所有 `Effect.serviceOption` 分支在 `Option.isNone` 时必须走原路径；不得把 `Bot.layer` 加入任何现有测试的 layer 组合。

---

## 15. 错误码、事件与可观测性

### 15.1 错误

- WS：`BotRpcError = Schema.Union([BotFailure, EnvironmentAuthorizationError])`。
- MCP 工具：`Schema.Union([BotFailure, OrchestratorMcpFailure])`，`failureMode: "return"`（与 `crew/mcp/tools.ts:23-24` 一致）。
- 关键码语义：
  - `permission_denied`：身份/信任态不允许（含 `delegated` 写核心记忆、改 SOUL、专业 Bot 委托运行再 `ask`）；
  - `recursion_denied`：调用环或超深；
  - `self_delete_forbidden` / `approval_pending`：审批门禁；
  - `secretary_exists` / `project_bot_exists` / `slug_taken`：唯一性冲突；
  - `memory_too_large` / `path_invalid`：记忆安全；
  - `memory_conflict`：`bot.memoryWrite.baseRevision` 与磁盘当前摘要不一致（多设备/多标签页并发编辑）；服务端不写盘，前端提示「重新载入后再保存」；
  - `launch_failed`：线程启动失败（绑定已回滚）。

### 15.2 事件（`bot.subscribe`）

`snapshot` / `bot.updated` / `bot.deleted` / `run.updated` / `deleteApproval.updated` / `memory.updated`。删除审批通过时必须同时广播 `bot.deleted` 与 `deleteApproval.updated`。

- **单调 `revision`**：每个事件（含 `snapshot`）都带 `revision`，同一进程内严格递增；客户端记录 `lastRevision`，收到更小值即丢弃（重连回放去重）。
- `snapshot` 必须携带 `bindings`（全量 `bot_thread_bindings`），识别条与侧栏据此本地索引，不再为每条线程单发 `bot.get({ kind: "thread" })`。
- `memory.updated` 额外带 `memoryRevision`（写后新摘要），编辑器据此判断本地草稿是否过期。

### 15.3 可观测性

- 13 个 WS 方法的 `rpc.aggregate` 统一为 `"bot"`（§7.3），保证 Trace 查询与看板可按 `bot` 聚合。
- `BotService` 的关键操作使用 `Effect.fn("BotService.xxx")` 命名 span。
- 记忆写入、审批创建/裁决必须打 `Effect.logInfo`（不含记忆正文）。

---

## 16. 测试与验证清单

### 16.1 必须保持绿的现有测试

| 测试                                                          | 关注点                                                                                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/provider/AgentContextBudget.test.ts`         | `claudeSystemAppend` / `codexAdditionalContext` / `mcpToolListJsonBytes` 三项与 `agentContextBudget.json` 完全相等（`169-201`） |
| `apps/server/src/mcp/McpToolAccess.test.ts` / `.race.test.ts` | `THREAD_ONLY` 集合新增 `botEnabledWhen` 后不回归                                                                                |
| `apps/server/src/mcp/McpHttpServer.test.ts`                   | `layerTools` 工具集合不变（`bot` 在其外）                                                                                       |
| `apps/server/src/mcp/resolveAgentTools.test.ts`               | `agentTools` / `fingerprint` 语义未被改动                                                                                       |
| `apps/server/src/crew/*.test.ts`                              | Crew 行为不受 `Bot.layer` 影响                                                                                                  |
| `apps/server/src/auth/*`、`observability/*` 的类型穷举        | `RPC_REQUIRED_SCOPES` / `RPC_AGGREGATES` 全覆盖（编译期）                                                                       |

### 16.2 新增测试（建议，`apps/server/src/bot/*.test.ts`）

1. `BotStore.test.ts`：DDL 迁移、`user_version = 1`、WAL 校验、秘书唯一 / 项目 Bot 唯一 / pending 审批唯一三类冲突。
2. `BotMemory.test.ts`：路径穿越拒绝、原子写、8KB/32KB/600 字上限、`delegated` 写核心记忆与 SOUL 硬拒 `permission_denied`、`baseRevision` 不匹配返回 `memory_conflict` 且磁盘内容未变。
3. `BotMcpFilter.test.ts`：独占隐藏、`toolOverrides` 强制开启、Bot 会话强制启用、`fingerprint` 重算与 `agentTools` 一致、`serviceOption` 为 None 时零变化。
4. `BotPromptBuilder.test.ts`：0 字节兜底（无启用专业 Bot + 非 Bot 会话）、目录截断、Codex 4,000 字节分片、幂等性。
5. `BotService.ask.test.ts`：预绑定顺序、`launch` 失败回滚、调用环 `A -> B -> A` 拒绝、专业 Bot 委托运行再 `ask` 拒绝。
6. `BotDeleteApproval.test.ts`：非自删、重复挂起拒绝、`approve` 后删除 + 目录清理 + 事件 + 秘书通知、`reject` 不删除。
7. `wsHandlers.test.ts`：未提供 `Bot.layer` 时 13 个方法返回 `not_available`（而非崩溃）。
8. `BotService.get.test.ts`：`bot.get({ kind: "thread" })` 对 `home` / `delegated_run` / `project_task` 各返回对应 `bindingKind` 与 `callerTrust`，普通会话返回 `binding: null`（非 `not_found`）；`BotDetail.deleteImpact` 的计数与库内实际行数一致。
9. `BotEvents.test.ts`：`revision` 单调递增；`snapshot` 含 `bindings`。

### 16.3 验证命令

- `vp test run apps/server/src/bot`（迭代）；
- `vp run check apps/server/src/bot packages/contracts/src/bot`（格式 + lint + 类型 + Effect 规则）；
- 推送前 `vp run check:changed`；
- 前端改动另由 UI 角色用 `test-t3-app` 做一次真实客户端走查。

---

## 17. 风险与开放问题

| 风险                                                   | 缓解                                                                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `OtherWsRpcGroup` 类型实例化成本上升（+13 方法）       | 落地后测量 `vp run check`；必要时在 `SPLIT_WS_RPC_PREFIXES` 增加 `"bot"`                                   |
| 独占 MCP 隐藏导致会话 fingerprint 变化 → 频繁重连      | `fingerprint` 只在真实工具面变化时变化（§12.3）；隐藏集合按启用 Bot 计算，Bot 启停才变                     |
| 专业 Bot 强制启用被 settings 关闭的 MCP                | 仅在该 Bot 会话内生效，且 `resolveProjectSettings` 读取的是已物化密钥的 settings，不引入新密钥路径         |
| 委托运行逃逸（Bot 在 `project_task` 线程里改项目代码） | 这是设计内行为（项目 Bot 的职责）；`runtimeMode` 由 Bot 配置决定，用户可在 UI 收紧                         |
| 记忆文件无限增长                                       | 三文件硬上限 + `LEARNINGS.md` 32KB 封顶；超限拒绝写入而非静默截断                                          |
| 删除审批被绕过                                         | MCP 工具无裁决 action；`bot.delete` 仅 WS；服务端以 `bot_thread_bindings.caller_trust` 为准，不信入参      |
| 与 Crew 概念重叠                                       | Bot 是**常驻角色**（有身份/记忆/目录），Crew 是**一次性协作组**；Bot 可在其线程内使用 Crew，二者不互相替代 |
