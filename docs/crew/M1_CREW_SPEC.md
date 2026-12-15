# M1 施工规格 · Swarm 服务端内核与跨 Provider `@mention` 闭环

> **命名说明（波次 6，`f4025ce932`）**：本文是 M1 合流当时的施工规格，正文中的 `swarm` / `Swarm*` 路径、文件名与符号名均为旧名，未随波次 6 改写，行号与代码清单按本文基线阅读。现行名称为 `crew` / `Crew*`（目录 `packages/contracts/src/crew/`、`apps/server/src/crew/`，数据库文件 `crew.sqlite`），新旧对照见 [项目开发文档](./PROJECT_DEV.md) §5.6。

> 面向 M1 全部施工子代理，可直接照表施工。项目级纪律、ADR 与挂载点总台账见 [PROJECT_DEV.md](./PROJECT_DEV.md)。
> 所有行号均基于提交 `64fe9a63cd`（上游 Tag `v0.1.16`）实读核对。标注「施工时核对」的条目表示该结论需实现者在动手时以源码为准再确认一次。
> 最后更新：2026-12-14（波次 2 · 落盘 Coordinator 6 项裁决，见 §9）

---

## 0. 范围与总目标

**M1 交付**：`packages/contracts/src/swarm/*` 与 `apps/server/src/swarm/*`，独立 `swarm.sqlite`，单个 MCP 工具 `swarm`，`@mention` 事件驱动唤醒、熔断器、普通输出自动镜像，以及 9 个 WS RPC。

**M1 不含**：前端面板（M2）、`model` 热切换与 `fork` 的真实实现（M3，M1 仅预留 action 与字段）、Watchdog（M3）、截图时间线渲染（M3）。

**验收总目标**：在一条 Antigravity 主线程内，Coordinator 通过 `swarm` 工具拉起 `codex`（`gpt-6.2-sol`）与 `opencode`（`magpie/group/deepseek-v4.1-flash`）两个 `worktree` 成员，完成一次真实的跨模型 `@mention` 协同写代码；全过程 `statev2.sqlite` 的 `sqlite_master` 结构零变化；官方 `AgentContextBudget.test.ts` 不改动且通过。

**施工铁律**（摘自 ADR-002）：新增代码只进 `swarm/` 目录；官方文件只留 §8 台账所列挂载点；不修改 `statev2.sqlite`；不启动子代理；全简体中文汇报。

---

## 1. 源码调研结论（已实读，作为设计依据）

| 事实                                                                                                                                                                                                                                    | 位置                                                                                                                                                                                                            | 对 M1 的含义                                                                                                                                                 |
| :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 预算测试只装载 `McpHttpServer.layerTools`，并把 `mcp.tools` 中「对线程可见」的工具按 `name + description + inputSchema` 的 JSON 字节数与 `agentContextBudget.json` 逐字节比对                                                           | `apps/server/src/provider/AgentContextBudget.test.ts:145-148`、`:169-200`；`layerTools` 定义于 `apps/server/src/mcp/McpHttpServer.ts:1668-1686`，其上方注释写明「AgentContextBudget.test.ts measures this set」 | 任何进入 `layerTools` 且可见的工具都会使预算值上升                                                                                                           |
| 测试的过滤器只识别两个恒等函数：`hiddenFromThreads` 与 `linkedCallersOnly`                                                                                                                                                              | `AgentContextBudget.test.ts:180-185`                                                                                                                                                                            | 自定义的 `EnabledWhen` 门控函数不会被测试过滤掉，工具若在 `layerTools` 内就一定被计入                                                                        |
| 官方已有「注册在 `layerTools` 之外」的先例：`tool_search` / `tool_call`，注释写明原因                                                                                                                                                   | `McpHttpServer.ts:1884-1889`；总装位于 `:1952-1956` 的 `layer = layerMcpTransport(Layer.mergeAll(layerTools, layerToolSearch, layerMilestoneEvents)…)`                                                          | Swarm 工具可沿用同样的注册位置                                                                                                                               |
| 所有已注册工具都能被 `tool_search` 检索到（检索器读取 `server.tools`），并按 `isEnabled()` 过滤                                                                                                                                         | `McpHttpServer.ts:1708-1723`；`McpToolExposure.ts:104-115`                                                                                                                                                      | 在 `layerTools` 之外注册不影响被检索                                                                                                                         |
| deferred-proxy 模式（每轮冻结工具列表的 ACP 客户端，如 Antigravity）只直接列出核心工具，其余经 `tool_search`（带 schema，单次结果上限 8000 字节）发现、经 `tool_call({ name, arguments })` 调用；`tool_call` 内部直接 `server.callTool` | `packages/provider-core/src/server/mcpSession.ts:9-23`；`McpToolExposure.ts:9-23`、`:116-142`、`:156-159`；`McpHttpServer.ts:1727-1852`（`callTool` 在 `:1806-1810`）                                           | Antigravity Coordinator 需先 `tool_search("swarm")` 再 `tool_call`；工具名必须能被 `swarm` 一词精确命中（名称完全匹配得 100 分，`McpToolExposure.ts:54-66`） |
| 线程绑定工具的 `EnabledWhen` 注解必须在 `THREAD_ONLY` 白名单内，否则构建处理器层时 `Effect.die`                                                                                                                                         | `McpToolAccess.ts:446-449`、`:469-475`                                                                                                                                                                          | 自定义门控函数需在白名单追加 1 行                                                                                                                            |
| 调用线程身份来自 `McpInvocationContext`：`scope.thread = { threadId, providerSessionId, providerInstanceId, subagent? }`；`subagent` 标记「受委派的子任务」                                                                             | `McpInvocationContext.ts:32-38`、`:157-183`                                                                                                                                                                     | Swarm 成员应创建为**普通顶层线程**（非 subagent），以便通过 `threadId` 识别成员身份                                                                          |
| `forkParked` 让后台工作在服务器激活后才启动，且不挂到调用方的 span 下                                                                                                                                                                   | `serverActivation.ts:23-41`                                                                                                                                                                                     | SwarmReactor 的启动方式与官方 Reactor 一致（参考 `ThreadSettlementService.ts:958-990`）                                                                      |
| 领域事件流 `orchestrator.streamDomainEvents`，事件基字段含 `threadId`、`runId?`、`occurredAt`；`thread.settled` 与 `run.updated` 等在同一联合类型中                                                                                     | `packages/contracts/src/orchestrationV2.ts:2397-2444`；消费示例 `ThreadSettlementService.ts:906-956`                                                                                                            | Reactor 据此驱动成员状态机                                                                                                                                   |
| 创建线程的入口 `ThreadLaunchService.launch`，可指定 `modelSelection`、`workspaceStrategy`、`initialMessage`、`createdBy` / `creationSource`                                                                                             | `ThreadLaunchService.ts:79-92`（工作区策略）、`:105-138`（输入）、`:258-308`（服务形状）                                                                                                                        | `swarm add` 直接复用，不自行拼装底层命令                                                                                                                     |
| 向已有线程发消息的入口 `ThreadManagementService.sendToThread`，`mode` 为 `"auto" \| "queue" \| "steer" \| "restart"`，返回 `delivery: "started" \| "queued" \| "steered" \| "restarted"`                                                | `ThreadManagementService.ts:87`、`:163-191`、`:512-514`                                                                                                                                                         | 「排队 / 打断」两种投递语义可直接映射                                                                                                                        |
| 中断线程 `interruptThread`                                                                                                                                                                                                              | `ThreadManagementService.ts:219-240`、`:550-552`                                                                                                                                                                | 一键急停与 `kill` 使用                                                                                                                                       |
| `delegate_task` 创建 worktree 子线程时以父线程 HEAD 提交（或指向该提交的分支名）为基线，且 `startFromOrigin: false`                                                                                                                     | `OrchestratorMcpService.ts:3288-3331`                                                                                                                                                                           | Swarm 成员的 worktree 基线沿用同一规则                                                                                                                       |

---

## 2. MCP 工具设计与 AgentContextBudget 约束

### 2.1 问题

`swarm` 需要同时供 Coordinator 与各 Provider 的 Worker 顺畅调用，又不能破坏 `AgentContextBudget.test.ts:169`。该测试把 `layerTools` 内所有可见工具的 `name + description + inputSchema` 序列化后与预算文件逐字节比对，任何新增可见工具都会使数值上升。

### 2.2 方案对比

| 方案                                                   | 做法                                                                                                                                    | 对官方预算测试的影响                                                                                                                        | 真实上下文成本                                                                  | 结论     |
| :----------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------ | :------- |
| A · 9 个独立工具                                       | `swarm_init`、`swarm_add`、`swarm_post` … 各自注册进 `layerTools`                                                                       | 每个工具都被计入，预算值需上调约 4~6 KB；上游每次改动预算文件都会与我们的上调值产生合并冲突；上游 CI 还要求打 `agent-context-increase` 标签 | 所有线程的 Agent 都要为 9 个工具付费，即使从不使用 Swarm                        | 否决     |
| B · 单工具聚合，注册进 `layerTools`                    | 一个 `swarm` 工具，按 `action` 分发                                                                                                     | 仍被计入，预算值需上调约 1.5 KB；同样带来预算文件的同步冲突                                                                                 | 所有线程的 Agent 都付费                                                         | 否决     |
| C · 单工具聚合，注册在 `layerTools` 之外并加可见性门控 | 同 B 的工具形态；注册到 `McpHttpServer.ts:1952-1956` 的 `layer`；用自定义 `EnabledWhen` 只对 Swarm 参与者（及 §2.6 所述的顶层线程）可见 | **零影响**：测试不装载该层，`agentContextBudget.json` 不改一行，无同步冲突                                                                  | 非 Swarm 参与者（外部 MCP 客户端、非成员的原生子代理）为 **0**；参与者约 1.5 KB | **采用** |

方案 C 与官方对 `tool_search` / `tool_call` 的处理方式同构（`McpHttpServer.ts:1884`）。为避免「绕过预算」之嫌，Swarm 工具自身的字节量由专属测试锁定（§7.6）。

### 2.3 最终推荐方案（施工依据）

**一个工具：`swarm`，按 `action` 分发。**

- 注册位置：`apps/server/src/swarm/mcp/layer.ts` 调用 `McpHttpServer.toolkitRegistration(SwarmToolkit, SwarmHandlers.layer)`（`McpHttpServer.ts:1518` 导出的受控入口，满足 `t3code/no-raw-mcp-registration`），再由 `McpHttpServer.ts:1953` 的 `Layer.mergeAll` 并入 `layer`。**不得**加入 `:1669` 的 `layerTools`。
- 处理器声明：全部 action 使用 `McpToolAccess.actsAsCaller`（`McpToolAccess.ts:169-177`）——工具以调用线程的身份行事，外部客户端一律拒绝。
- 可见性注解：`McpSchema.EnabledWhen` 取 `SwarmMcpVisibility.enabledWhen`，并把该函数加入 `McpToolAccess.ts:446-449` 的 `THREAD_ONLY`（挂载 2 行）。
- `outputSchema` 与注解不计入预算（`AgentContextBudget.test.ts:175` 注释），因此返回值可以用完整的 `SwarmMcpResult` 结构。

### 2.4 可见性门控 `SwarmMcpVisibility`

```ts
// apps/server/src/swarm/mcp/SwarmMcpVisibility.ts
/** `McpSchema.EnabledWhen`：仅 Swarm 参与者（及按开关放行的顶层线程）可见。同步谓词，供 McpToolAccess 的白名单使用。 */
export const makeEnabledWhen = (registry: SwarmRegistry["Service"]) => (): boolean => {
  const fiber = Fiber.getCurrent();
  const scope =
    fiber && Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext);
  const thread = scope?.thread;
  if (thread === undefined) return false; // 外部 MCP 客户端不可见
  if (registry.isParticipant(thread.threadId)) return true; // Coordinator 或成员线程
  return SWARM_MCP_OPEN_TO_TOP_LEVEL_THREADS && thread.subagent !== true;
};
export const enabledWhen = makeEnabledWhen(SwarmRegistry.unsafeMake()); // 施工时在 layer 内以正式注册表构造
```

`SwarmRegistry` 在服务启动时从 `swarm.sqlite` 载入全部参与者 `threadId`，并在 `init` / `add` / `kill` 时同步维护；`isParticipant` 是同步的 `Set.has`，供 `EnabledWhen` 这种同步谓词使用。写法与官方 `hiddenFromSubagents` 等门控函数一致（`McpInvocationContext.ts:214-217`）。

**依赖方向约束**：`McpToolAccess.ts` 要 import 这个门控函数（加入 `THREAD_ONLY`），而 Swarm 的处理器层又 import `McpToolAccess`。因此 `SwarmMcpVisibility.ts` 必须是叶子模块——只 import `effect` 与 `McpInvocationContext`，注册表通过参数注入，不得反过来 import `McpToolAccess` 或 `SwarmService`，避免循环依赖。

### 2.5 各 Provider 的调用路径

| 调用方                        | 工具发现方式                                                                                                            | 调用方式                                                 | 备注                                                                                 |
| :---------------------------- | :---------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| Antigravity（deferred-proxy） | 工具列表被冻结，需 `tool_search("swarm")`（名称精确命中）                                                               | `tool_call({ name: "swarm", arguments: { action, … } })` | 唤醒提示与 `$team` 技能文本需写明「若列表中没有 `swarm`，先 `tool_search("swarm")`」 |
| Codex                         | 自带 ToolSearch 延迟加载                                                                                                | `swarm` 直接调用                                         |                                                                                      |
| OpenCode / Claude Code        | `tools/list` 直接列出（非 deferred 模式下列出除 `tool_search`、`tool_call` 外的全部工具，`McpHttpServer.ts:1874-1877`） | `swarm` 直接调用                                         |                                                                                      |

### 2.6 已拍板：M1 阶段顶层线程默认可见

`SWARM_MCP_OPEN_TO_TOP_LEVEL_THREADS` 解决「先有鸡还是先有蛋」：Coordinator 线程在创建任何 Swarm 之前并不是参与者，若工具完全不可见，它就无从调用 `init`。

- **M1（已拍板，见 §9 第 1 项）**：开关为 `true`，即所有「非子代理的线程内 Agent」与 Swarm 活跃成员都能看到 `swarm` 工具。实际成本：顶层线程的 Agent 多约 1.5 KB 上下文；原生子代理与外部客户端为 0。
- **M2 收紧**：面板上线后，改为由用户显式把线程设为 Coordinator（WS `swarm.create`）后可见，开关默认改为 `false`。这只改 `enabledWhen` 一处。

### 2.7 工具定义

```ts
// apps/server/src/swarm/mcp/tools.ts
const SwarmTool = Tool.make("swarm", {
  description:
    "Team board for THIS thread's swarm. actions: status lists members. Coordinator: init, add members, overview_update, kill. All: post with mentions (member name, all, coordinator); board_read afterSeq. Reply on the board; nothing to say, end your turn.",
  parameters: SwarmMcpInput,
  success: SwarmMcpResult,
  failure: SwarmMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, SwarmService.SwarmService],
})
  .annotate(Tool.Title, "Swarm 团队板面")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, SwarmMcpVisibility.enabledWhen);
```

描述保持英文短句以压低字节数（与官方工具一致）；工具返回给模型的文本（错误信息、状态摘要）使用简体中文。

**字节上限**：`name + description + inputSchema` 的 JSON ≤ **2000 字节**（预估约 1.5 KB），由 §7.6 的测试锁定。

### 2.8 输入 Schema 与 action 语义

```ts
// packages/contracts/src/swarm/mcp.ts
export const SwarmMcpInput = Schema.Struct({
  action: Schema.Literals([
    "init",
    "title",
    "overview_update",
    "add",
    "post",
    "board_read",
    "status",
    "model",
    "kill",
  ]),
  title: Schema.optional(SwarmTitle),
  goal: Schema.optional(Schema.String),
  groups: Schema.optional(Schema.Array(SwarmGroup)),
  timeline: Schema.optional(Schema.Array(SwarmTimelineEntry)),
  budget: Schema.optional(
    Schema.Struct({
      maxTurns: Schema.optional(Schema.Number),
      pairPingPong: Schema.optional(Schema.Number),
      maxMembers: Schema.optional(Schema.Number),
    }),
  ),
  members: Schema.optional(Schema.Array(SwarmMcpMemberSpec)),
  body: Schema.optional(Schema.String),
  mentions: Schema.optional(Schema.Array(SwarmMention)),
  afterSeq: Schema.optional(Schema.Number),
  name: Schema.optional(SwarmMemberName), // 成员花名
  target: Schema.optional(SwarmMcpTarget), // 显式模型路由
  reason: Schema.optional(Schema.String),
});
```

`SwarmMcpInput` 只做形态校验；**每个 action 的必填字段由处理器在运行时校验**（缺字段返回 `invalid_request` 并指出缺哪一项），避免在 JSON Schema 里表达条件必填而抬高字节数。

| `action`          | 谁可调用                            | 必填字段                                 | 可选字段                                                            | 行为                                                                                                                | 返回                                            |
| :---------------- | :---------------------------------- | :--------------------------------------- | :------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------- |
| `init`            | 任意顶层线程（非成员）              | `title`                                  | `goal`、`budget`、`members`                                         | 以调用线程为 Coordinator 创建 Swarm；`members` 存在时等价于随后立即 `add`                                           | `swarm`、`members`                              |
| `title`           | Coordinator                         | `title`                                  | —                                                                   | 重命名 Swarm                                                                                                        | `swarm`                                         |
| `overview_update` | Coordinator                         | 至少一项：`goal` / `groups` / `timeline` | —                                                                   | 更新总览，`revision` 自增                                                                                           | `overview`                                      |
| `add`             | Coordinator                         | `members`                                | —                                                                   | 校验路由 → 创建成员线程 → 公开投递简报                                                                              | `members`（含 `childThreadId`、`worktreePath`） |
| `post`            | Coordinator、成员                   | `body`                                   | `mentions`（缺省为 `[]`）、`name`（Coordinator 指定替谁发言时使用） | 写入板面并按 `mentions` 触发唤醒                                                                                    | `message`、`wakes`                              |
| `board_read`      | Coordinator、成员                   | —                                        | `afterSeq`、`limit`                                                 | 增量读取板面；成员调用时把其游标推进到返回的最大 `seq`                                                              | `messages`、`nextSeq`                           |
| `status`          | Coordinator、成员                   | —                                        | —                                                                   | 列出成员状态、模型、子线程、worktree、剩余预算                                                                      | `swarm`、`members`                              |
| `model`           | Coordinator                         | `name`、`target`                         | —                                                                   | **M1 不实现**：返回 `not_available`（M3 实现）                                                                      | —                                               |
| `kill`            | Coordinator：任意成员；成员：仅自己 | `name`                                   | `reason`                                                            | 结束成员：中断其线程；Coordinator 调用时若成员有未合流改动则先返回 `member_unmerged`，需带 `reason: "force"` 才继续 | `members`                                       |

**成员身份识别**：处理器从 `McpInvocationContext` 取 `scope.thread.threadId`，在 `SwarmRegistry` 中查询——等于 `parentThreadId` 即 Coordinator，等于某成员的 `childThreadId` 即该成员，否则返回 `not_member`。

---

## 3. 契约：`packages/contracts/src/swarm/*`

目录与出口：

| 文件       | 内容                                                                                                               |
| :--------- | :----------------------------------------------------------------------------------------------------------------- |
| `types.ts` | 领域 Schema（Swarm、成员、消息、总览、快照、事件）与 `SwarmFailure`                                                |
| `mcp.ts`   | `SwarmMcpInput`、`SwarmMcpResult`、成员规格、6 角色预设                                                            |
| `rpc.ts`   | `SWARM_WS_METHODS`、9 个 RPC 定义、权限登记表                                                                      |
| `index.ts` | `export * from "./types.ts"`、`"./mcp.ts"`、`"./rpc.ts"`（由官方 `packages/contracts/src/index.ts` 追加 1 行导出） |

标识符用带品牌字符串，不依赖 `baseSchemas.ts` 内未导出的辅助函数：`SwarmId = Schema.UUID.pipe(Schema.brand("SwarmId"))`，`SwarmMemberId`、`SwarmMessageId` 同理。

### 3.1 领域 Schema（`types.ts`）

```ts
export const SwarmStatus = Schema.Literals(["active", "paused", "stopped", "completed"]);
export const SwarmMemberStatus = Schema.Literals([
  "pending",
  "working",
  "waiting",
  "stopped",
  "killed",
]);
export const SwarmMessageKind = Schema.Literals(["brief", "chat", "status", "system"]);
export const SwarmWorkspaceMode = Schema.Literals(["inherit", "worktree"]);
export const SwarmHaltReason = Schema.Literals([
  "budget_turns",
  "budget_pair",
  "emergency_stop",
  "coordinator",
  "user",
]);

export const SwarmBudget = Schema.Struct({
  maxTurns: Schema.Number, // 1..500，默认 40
  pairPingPong: Schema.Number, // 1..50，默认 3
  maxMembers: Schema.Number, // 1..24，默认 12
});

export const Swarm = Schema.Struct({
  id: SwarmId,
  parentThreadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  status: SwarmStatus,
  budget: SwarmBudget,
  totalTurnsUsed: Schema.Number,
  haltedReason: Schema.NullOr(SwarmHaltReason),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});

export const SwarmMember = Schema.Struct({
  id: SwarmMemberId,
  swarmId: SwarmId,
  name: SwarmMemberName,
  preset: Schema.NullOr(SwarmRolePreset), // 显式 target 时为 null
  role: OrchestratorMcpTaskRole,
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  options: Schema.Array(ProviderOptionSelection), // 统一为数组形态
  workspace: SwarmWorkspaceMode,
  worktreePath: Schema.NullOr(Schema.String),
  childThreadId: Schema.NullOr(ThreadId),
  status: SwarmMemberStatus,
  createdBy: Schema.String, // "coordinator" | "user" | <成员花名>
  turnsUsed: Schema.Number,
  lastActiveAt: Schema.NullOr(Schema.DateTimeUtc),
});

export const SwarmMessage = Schema.Struct({
  id: SwarmMessageId,
  swarmId: SwarmId,
  seq: Schema.Number,
  sender: Schema.String, // "coordinator" | "user" | <成员花名> | "system"
  memberId: Schema.NullOr(SwarmMemberId),
  mentions: Schema.Array(SwarmMention),
  body: Schema.String,
  kind: SwarmMessageKind,
  autoMirrored: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
});

export const SwarmGroup = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  owner: Schema.NullOr(SwarmMemberName), // 负责成员
  status: Schema.Literals(["todo", "in_progress", "blocked", "done"]),
  note: Schema.optional(Schema.String),
});

export const SwarmTimelineEntry = Schema.Struct({
  at: Schema.DateTimeUtc,
  kind: Schema.Literals(["screenshot", "artifact", "note"]),
  path: Schema.String,
  caption: Schema.optional(Schema.String),
});

export const SwarmOverview = Schema.Struct({
  revision: Schema.Number,
  goalMarkdown: Schema.String,
  groups: Schema.Array(SwarmGroup),
  timeline: Schema.Array(SwarmTimelineEntry),
  updatedAt: Schema.DateTimeUtc,
});

export const SwarmSnapshot = Schema.Struct({
  swarm: Swarm,
  overview: SwarmOverview,
  members: Schema.Array(SwarmMember),
  messages: Schema.Array(SwarmMessage), // 最近 50 条
  nextSeq: Schema.Number,
});

export const SwarmStreamEvent = Schema.Union(
  Schema.Struct({ type: Schema.Literal("snapshot"), snapshot: SwarmSnapshot }),
  Schema.Struct({ type: Schema.Literal("swarm.updated"), swarm: Swarm }),
  Schema.Struct({ type: Schema.Literal("member.updated"), member: SwarmMember }),
  Schema.Struct({ type: Schema.Literal("message.appended"), message: SwarmMessage }),
  Schema.Struct({ type: Schema.Literal("overview.updated"), overview: SwarmOverview }),
);

export const SwarmMention = Schema.Union([
  SwarmMemberName,
  Schema.Literal("all"),
  Schema.Literal("coordinator"),
]);
export const SwarmMemberName = Schema.String.pipe(
  // 小写字母/数字/-/_，1..24，保留名不可用
  Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,23}$/)),
  Schema.check(Schema.isNot(Schema.Literals(["all", "coordinator"]))),
  Schema.check((name) => !name.startsWith("coordinator-")),
);
```

### 3.2 错误类型 `SwarmFailure`

```ts
export class SwarmFailure extends Schema.TaggedError<SwarmFailure>()("SwarmFailure", {
  code: Schema.Literals([
    "invalid_request",
    "not_found",
    "not_coordinator",
    "not_member",
    "forbidden_model",
    "invalid_options",
    "name_taken",
    "budget_exhausted",
    "swarm_halted",
    "member_busy",
    "member_unmerged",
    "not_available",
  ]),
  message: Schema.String, // 简体中文
}) {}
```

形态参照 `OrchestratorMcpFailure`（`packages/contracts/src/orchestratorMcp.ts:1172`）。MCP 以 `failureMode: "return"` 返回，WS RPC 的 `error` 为 `Schema.Union([SwarmFailure, EnvironmentAuthorizationError])`。

### 3.3 成员规格与 6 角色预设（`mcp.ts`）

```ts
export const SwarmRolePreset = Schema.Literals([
  "ui-design",
  "frontend",
  "backend",
  "docs",
  "summary",
  "escalation",
]);

export const SwarmMcpTarget = Schema.Struct({
  role: OrchestratorMcpTaskRole, // implementation|research|review|design|test|general
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optional(OrchestratorMcpTargetOptions), // 已有契约，orchestratorMcp.ts:100-104
});

export const SwarmMcpMemberSpec = Schema.Struct({
  name: SwarmMemberName,
  preset: Schema.optional(SwarmRolePreset),
  target: Schema.optional(SwarmMcpTarget), // 与 preset 二选一；两者都给时以 target 为准
  workspace: Schema.optional(SwarmWorkspaceMode), // 缺省按预设决定
  task: TrimmedNonEmptyString,
  forkFrom: Schema.optional(SwarmMemberName), // M1 仅记录，M3 实现摘要继承
});

export const SwarmMcpResult = Schema.Struct({
  action: SwarmMcpAction,
  summary: Schema.String, // 一句简体中文摘要
  swarm: Schema.optional(Swarm),
  members: Schema.optional(Schema.Array(SwarmMember)),
  messages: Schema.optional(Schema.Array(SwarmMessage)),
  overview: Schema.optional(SwarmOverview),
  wakes: Schema.optional(
    Schema.Array(
      Schema.Struct({
        target: SwarmMention, // 成员花名或 "coordinator"
        delivery: Schema.Literals(["started", "queued", "steered", "restarted"]), // 即 ThreadManagementSendResult["delivery"]（ThreadManagementService.ts:188）
      }),
    ),
  ),
  nextSeq: Schema.optional(Schema.Number),
});
```

### 3.4 WS RPC 契约（`rpc.ts`）

```ts
export const SWARM_WS_METHODS = {
  list: "swarm.list",
  get: "swarm.get",
  create: "swarm.create",
  dispatch: "swarm.dispatch",
  post: "swarm.post",
  overview: "swarm.overview",
  stop: "swarm.stop",
  kill: "swarm.kill",
  subscribe: "swarm.subscribe",
} as const;
```

方法名常量放在 Swarm 自己的文件里，不改官方 `WS_METHODS`（`rpc.ts:519`）；先例是 `ORCHESTRATION_V2_WS_METHODS` 定义在 `orchestrationV2.ts` 并被 `clientRpcPermissions.ts:17` 引用。

| RPC                   | 方法              | `payload`                                                                         | `success`                                             | 作用域 |
| :-------------------- | :---------------- | :-------------------------------------------------------------------------------- | :---------------------------------------------------- | :----- |
| `WsSwarmListRpc`      | `swarm.list`      | `{ projectId?: ProjectId, parentThreadId?: ThreadId }`                            | `Array<Swarm>`                                        | 读     |
| `WsSwarmGetRpc`       | `swarm.get`       | `{ swarmId }`                                                                     | `SwarmSnapshot`                                       | 读     |
| `WsSwarmCreateRpc`    | `swarm.create`    | `{ parentThreadId, title, budget?: Partial<SwarmBudget> }`                        | `SwarmSnapshot`                                       | 操作   |
| `WsSwarmDispatchRpc`  | `swarm.dispatch`  | `{ swarmId, memberName, text, mode: "queue" \| "steer" }`                         | `{ message: SwarmMessage, delivery: string }`         | 操作   |
| `WsSwarmPostRpc`      | `swarm.post`      | `{ swarmId, body, mentions?: Array<SwarmMention> }`                               | `{ message, wakes }`（发送者为 `user`）               | 操作   |
| `WsSwarmOverviewRpc`  | `swarm.overview`  | `{ swarmId, goalMarkdown?, groups?, timeline? }`                                  | `SwarmOverview`                                       | 操作   |
| `WsSwarmStopRpc`      | `swarm.stop`      | `{ swarmId, action: "pause" \| "resume" }`                                        | `Swarm`                                               | 操作   |
| `WsSwarmKillRpc`      | `swarm.kill`      | `{ swarmId, memberName?: string, reason?: string }`；不带 `memberName` 即全员急停 | `{ swarm: Swarm, members: Array<SwarmMember> }`       | 操作   |
| `WsSwarmSubscribeRpc` | `swarm.subscribe` | `{ swarmId }`                                                                     | `SwarmStreamEvent`，`stream: true`；首帧为 `snapshot` | 读     |

```ts
export const SWARM_WS_RPCS = [
  WsSwarmListRpc,
  WsSwarmGetRpc,
  WsSwarmCreateRpc,
  WsSwarmDispatchRpc,
  WsSwarmPostRpc,
  WsSwarmOverviewRpc,
  WsSwarmStopRpc,
  WsSwarmKillRpc,
  WsSwarmSubscribeRpc,
] as const;

export const SWARM_WS_REQUIRED_SCOPES = {
  [SWARM_WS_METHODS.list]: AuthOrchestrationReadScope,
  [SWARM_WS_METHODS.get]: AuthOrchestrationReadScope,
  [SWARM_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
  [SWARM_WS_METHODS.create]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.dispatch]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.post]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.overview]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.stop]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.kill]: AuthOrchestrationOperateScope,
} as const;

/** 客户端增量执法：只登记变更类方法。 */
export const SWARM_CLIENT_GUARDED_RPC_SCOPES = {
  [SWARM_WS_METHODS.create]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.dispatch]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.post]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.overview]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.stop]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.kill]: AuthOrchestrationOperateScope,
} as const;
```

**登记要求（穷举约束）**：

1. `apps/server/src/auth/RpcAuthorization.ts:268` 用 `satisfies Readonly<Record<WsRpcMethod, AuthEnvironmentScope>>` 穷举全部方法——9 个方法必须全部出现在 `SWARM_WS_REQUIRED_SCOPES`，否则类型检查失败。
2. `packages/contracts/src/clientRpcPermissions.ts:21` 的 `CLIENT_GUARDED_RPC_SCOPES` 必须登记全部变更类方法。
3. `swarm/rpc.ts` **不得** import 官方 `rpc.ts`（后者会 import `swarm/rpc.ts`，避免循环依赖）；它只依赖 `baseSchemas.ts`、`auth.ts`、`orchestratorMcp.ts`、`model.ts` 与 `swarm/types.ts`。

### 3.5 已拍板：M1 严格拦截护栏外模型

M1 规定 MCP 入口**没有**绕过路由护栏的途径：`SwarmRouterGuard` 在服务端强制执行 §5.3 的全部规则，命中禁用名单或不在开放范围内的模型一律返回 `forbidden_model`。M1 同样**不**提供「用户在面板上显式点名使用护栏外模型」的 WS 旁路；是否开放该能力留待后续里程碑另行裁决。

---

## 4. `swarm.sqlite`：精确 DDL、索引与迁移

- 文件路径：`join(ServerConfig.stateDir, "swarm.sqlite")`（`stateDir` 见 `apps/server/src/config.ts:39`；官方库路径在 `:157`，两者互不相干）。
- 连接：Swarm 私有的 `NodeSqliteClient.layer({ filename })`（`packages/shared/src/nodeSqliteClient.ts:32-40`、`:1178`）。WAL 由该客户端统一管理（`:218-221` 校验 journal_mode 必须为 `wal`，`:956` 设置 wal_autocheckpoint），SwarmStore 不额外执行 PRAGMA。
- 迁移策略：用 `PRAGMA user_version` 记录版本；每次打开时按版本顺序执行幂等的 `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`，执行完写回 `user_version`。M1 版本号为 `1`。
- 时间戳一律存 ISO-8601 UTC 字符串。

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS swarms (
  swarm_id                TEXT PRIMARY KEY,
  parent_thread_id        TEXT NOT NULL,
  project_id              TEXT NOT NULL,
  title                   TEXT NOT NULL,
  status                  TEXT NOT NULL CHECK (status IN ('active','paused','stopped','completed')),
  budget_max_turns        INTEGER NOT NULL DEFAULT 40 CHECK (budget_max_turns BETWEEN 1 AND 500),
  budget_pair_ping_pong   INTEGER NOT NULL DEFAULT 3  CHECK (budget_pair_ping_pong BETWEEN 1 AND 50),
  budget_max_members      INTEGER NOT NULL DEFAULT 12 CHECK (budget_max_members BETWEEN 1 AND 24),
  total_turns_used        INTEGER NOT NULL DEFAULT 0,
  coordinator_cursor_seq  INTEGER NOT NULL DEFAULT 0,
  halted_reason           TEXT CHECK (halted_reason IS NULL OR halted_reason IN
                            ('budget_turns','budget_pair','emergency_stop','coordinator','user')),
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS swarm_members (
  member_id            TEXT PRIMARY KEY,
  swarm_id             TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  preset               TEXT,
  role                 TEXT NOT NULL CHECK (role IN ('implementation','research','review','design','test','general')),
  provider_instance_id TEXT NOT NULL,
  model                TEXT NOT NULL,
  options_json         TEXT NOT NULL DEFAULT '[]',
  workspace_mode       TEXT NOT NULL CHECK (workspace_mode IN ('inherit','worktree')),
  worktree_path        TEXT,
  child_thread_id      TEXT,
  status               TEXT NOT NULL CHECK (status IN ('pending','working','waiting','stopped','killed')),
  created_by           TEXT NOT NULL,
  turns_used           INTEGER NOT NULL DEFAULT 0,
  board_cursor_seq     INTEGER NOT NULL DEFAULT 0,
  last_active_at       TEXT,
  created_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS swarm_messages (
  message_id       TEXT PRIMARY KEY,
  swarm_id         TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE,
  seq              INTEGER NOT NULL CHECK (seq >= 1),
  sender           TEXT NOT NULL,
  member_id        TEXT,
  mentions_json    TEXT NOT NULL DEFAULT '[]',
  body             TEXT NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('brief','chat','status','system')),
  auto_mirrored    INTEGER NOT NULL DEFAULT 0 CHECK (auto_mirrored IN (0,1)),
  reply_to_seq     INTEGER,
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS swarm_overview (
  swarm_id       TEXT PRIMARY KEY REFERENCES swarms(swarm_id) ON DELETE CASCADE,
  revision       INTEGER NOT NULL DEFAULT 1,
  goal_markdown  TEXT NOT NULL DEFAULT '',
  groups_json    TEXT NOT NULL DEFAULT '[]',
  timeline_json  TEXT NOT NULL DEFAULT '[]',
  updated_at     TEXT NOT NULL
);

-- 一个线程同时只能是一个进行中 Swarm 的 Coordinator
CREATE UNIQUE INDEX IF NOT EXISTS swarms_active_parent
  ON swarms(parent_thread_id) WHERE status IN ('active','paused');
CREATE INDEX IF NOT EXISTS swarms_project_status ON swarms(project_id, status);

-- 花名在 Swarm 内唯一；一个线程最多绑定一个未 killed 的成员
CREATE UNIQUE INDEX IF NOT EXISTS swarm_members_name ON swarm_members(swarm_id, name);
CREATE UNIQUE INDEX IF NOT EXISTS swarm_members_thread
  ON swarm_members(child_thread_id)
  WHERE child_thread_id IS NOT NULL AND status <> 'killed';
CREATE INDEX IF NOT EXISTS swarm_members_status ON swarm_members(swarm_id, status);

-- 按游标增量读取
CREATE UNIQUE INDEX IF NOT EXISTS swarm_messages_seq ON swarm_messages(swarm_id, seq);

PRAGMA user_version = 1;
```

**`seq` 分配**：同一 Swarm 内单调递增，在单个写事务内 `SELECT COALESCE(MAX(seq), 0) + 1 FROM swarm_messages WHERE swarm_id = ?`。Swarm 规模下无需全局序号发生器。

**重启恢复**：服务启动时把所有 `working` 成员对照线程实际状态重新判定（§5.5）。

---

## 5. `apps/server/src/swarm/*` 模块划分

```
apps/server/src/swarm/
  SwarmStore.ts           SQLite 存储与迁移
  SwarmRegistry.ts        参与者内存索引（threadId → swarm/成员）
  SwarmRouterGuard.ts     6 角色路由与模型护栏
  SwarmCircuitBreaker.ts  总轮次上限 / 双人互 @ 上限 / 2s 合并防抖 / 一键急停
  SwarmReactor.ts         基于 streamDomainEvents 的状态机与自动镜像
  SwarmWakePrompt.ts      简报与唤醒提示模板（纯函数）
  SwarmService.ts         对外服务：MCP 与 WS 共用的唯一入口
  wsHandlers.ts           9 个 WS RPC 处理器
  mcp/tools.ts            swarm 工具定义
  mcp/handlers.ts         action 分发
  mcp/SwarmMcpVisibility.ts  EnabledWhen 门控
  mcp/layer.ts            注册层
```

所有服务操作以 `Effect.fn("Service.operation")` 命名；只写代码的模块互相通过 `SwarmService` 交互，不直接依赖 MCP 或 WS 层。

### 5.1 `SwarmStore`

```ts
export class SwarmStore extends Context.Service<
  SwarmStore,
  {
    readonly migrate: Effect.Effect<void, SqlError>;
    readonly insertSwarm: (swarm: Swarm) => Effect.Effect<void, SqlError>;
    readonly updateSwarm: (patch: SwarmPatch) => Effect.Effect<void, SqlError>; // 状态、计数、游标、halted_reason、标题
    readonly getSwarm: (swarmId: SwarmId) => Effect.Effect<Swarm | null, SqlError>;
    readonly listSwarms: (input: {
      projectId?: ProjectId;
      parentThreadId?: ThreadId;
    }) => Effect.Effect<ReadonlyArray<Swarm>, SqlError>;
    readonly insertMembers: (members: ReadonlyArray<SwarmMember>) => Effect.Effect<void, SqlError>;
    readonly updateMember: (patch: SwarmMemberPatch) => Effect.Effect<void, SqlError>;
    readonly listMembers: (swarmId: SwarmId) => Effect.Effect<ReadonlyArray<SwarmMember>, SqlError>;
    readonly appendMessage: (input: {
      swarmId;
      sender;
      memberId;
      mentions;
      body;
      kind;
      autoMirrored;
      replyToSeq;
    }) => Effect.Effect<SwarmMessage, SqlError>;
    readonly readMessages: (input: {
      swarmId;
      afterSeq: number;
      limit?: number;
    }) => Effect.Effect<ReadonlyArray<SwarmMessage>, SqlError>;
    readonly upsertOverview: (input: {
      swarmId;
      goalMarkdown?;
      groups?;
      timeline?;
    }) => Effect.Effect<SwarmOverview, SqlError>;
    readonly listAllParticipants: Effect.Effect<
      ReadonlyArray<{ swarmId; parentThreadId; memberThreadId: ThreadId | null }>,
      SqlError
    >;
  }
>()("t3/swarm/SwarmStore") {}

/** 把 ServerConfig.stateDir 下的 swarm.sqlite 交给 Swarm 私有的 SqlClient。 */
export const layerSqlite: Layer.Layer<
  Client.SqlClient,
  SqlError | UnsupportedNodeSqliteVersionError,
  ServerConfig
> = Layer.unwrap(
  Effect.map(ServerConfig, (config) =>
    NodeSqliteClient.layer({ filename: Path.join(config.stateDir, "swarm.sqlite") }),
  ),
);

export const layer: Layer.Layer<
  SwarmStore,
  SqlError | UnsupportedNodeSqliteVersionError,
  ServerConfig
> = Layer.effect(SwarmStore, make).pipe(
  Layer.flatMap((store) => store.migrate.pipe(Effect.andThen(Layer.succeed(SwarmStore, store)))),
  Layer.provide(layerSqlite),
);
```

> 依赖 `ServerConfig`（`apps/server/src/config.ts:66`）取得 `stateDir`（`:39`）；`NodeSqliteClient.layer` 的签名见 `packages/shared/src/nodeSqliteClient.ts:1178`。

### 5.2 `SwarmRegistry`

```ts
export class SwarmRegistry extends Context.Service<
  SwarmRegistry,
  {
    readonly load: Effect.Effect<void, SqlError, SwarmStore>;
    readonly isParticipant: (threadId: ThreadId) => boolean;
    readonly resolve: (threadId: ThreadId) => SwarmParticipant | null; // { kind: "coordinator", swarmId } | { kind: "member", swarmId, member }
    readonly trackSwarm: (swarm: Swarm) => void;
    readonly trackMember: (member: SwarmMember) => void;
    readonly untrackThread: (threadId: ThreadId) => void;
    readonly memberByThread: (threadId: ThreadId) => { swarm: Swarm; member: SwarmMember } | null;
  }
>()("t3/swarm/SwarmRegistry") {}
```

纯内存，两张 `Map<ThreadId, …>`；供同步的 `enabledWhen` 与 Reactor 的 O(1) 判定使用。启动时 `load` 一次，之后由 `SwarmService` 的写操作同步维护。

### 5.3 `SwarmRouterGuard`

```ts
export interface SwarmRoute {
  readonly role: OrchestratorMcpTaskRole;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly options: ReadonlyArray<ProviderOptionSelection>;   // [{ id, value }]
}

export const PRESETS: Readonly<Record<SwarmRolePreset, SwarmRoute>>;   // 取值见 PROJECT_DEV.md ADR-003

/** 默认工作区：会写代码的预设用 worktree，只读预设用 inherit。 */
export const defaultWorkspace: Readonly<Record<SwarmRolePreset, SwarmWorkspaceMode>> = {
  "ui-design": "inherit",
  frontend: "worktree",
  backend: "worktree",
  docs: "inherit",
  summary: "inherit",
  escalation: "worktree",
};

export const DENIED_MODEL_PATTERNS: readonly RegExp[] = [
  /^group\/aoko/i,
  /^magpie\/group\/aoko/i,
  /gemini-pro-orchestrator/i,
];

export const resolveRoute = (input: {
  readonly spec: SwarmMcpMemberSpec;
  readonly coordinator: SwarmRoute;              // Coordinator 线程当前的模型选择
}) => Effect.Effect<SwarmRoute, SwarmMcpFailure>;

/** 显式 target 的校验：先查禁用名单，再按 Provider 锁定档位。 */
export const validateTarget = (target: SwarmMcpTarget) => Effect.Effect<SwarmRoute, SwarmMcpFailure>;
```

**规则（按顺序执行，命中即返回对应 `code`）**：

| 序  | 规则                                                                                           | 失败 `code`       |
| :-- | :--------------------------------------------------------------------------------------------- | :---------------- |
| 1   | `preset` 与 `target` 至少其一；`preset` 存在且无 `target` 时直接取 `PRESETS[preset]`           | `invalid_request` |
| 2   | `model` 命中 `DENIED_MODEL_PATTERNS`                                                           | `forbidden_model` |
| 3   | `providerInstanceId` 不属于 `codex` / `opencode`（M1 只开放这两个 Provider）                   | `forbidden_model` |
| 4   | （`providerInstanceId`, `model`）与 Coordinator 当前模型相同                                   | `forbidden_model` |
| 5   | `codex`：`serviceTier` 缺省则**补入** `priority`；存在且不等于 `priority` 则拒绝               | `invalid_options` |
| 6   | `codex` + `gpt-6.3-astra`：`reasoningEffort` 只允许 `medium` 或 `low`                          | `invalid_options` |
| 7   | `codex` + `gpt-6.2-sol`：`reasoningEffort` 必须为 `high`                                       | `invalid_options` |
| 8   | `opencode` + 三个 `magpie/*` 模型：`variant` 缺省则**补入** `high`；存在且不等于 `high` 则拒绝 | `invalid_options` |
| 9   | `opencode` 的其他模型                                                                          | `forbidden_model` |

`options` 统一规范化为数组形态 `[{ id, value }]`（`ProviderOptionSelections` 会把对象形态解码为数组，`packages/contracts/src/model.ts:73-77`）。

### 5.4 `SwarmCircuitBreaker`

```ts
export const DEBOUNCE_WINDOW = "2 seconds";

export class SwarmCircuitBreaker extends Context.Service<
  SwarmCircuitBreaker,
  {
    /** 为一次唤醒占用一个轮次；超限则冻结 Swarm 并失败。 */
    readonly reserveTurn: (input: {
      swarm: Swarm;
      memberName: string;
    }) => Effect.Effect<Swarm, SwarmFailure, SwarmStore>;
    /** 记录一次 mention 的方向并检查双人互 @ 上限。 */
    readonly checkPair: (input: {
      swarm: Swarm;
      from: string;
      to: string;
    }) => Effect.Effect<Swarm, SwarmFailure, SwarmStore>;
    /** 同一目标（成员或 Coordinator）2 秒内的多条 mention 合并为一次投递。 */
    readonly scheduleWake: (input: {
      swarmId;
      target: SwarmMention; // 成员花名或 "coordinator"
    }) => Effect.Effect<"scheduled", never, Scope.Scope>;
    /** 全员急停：冻结、取消待投递、中断所有 working 成员。 */
    readonly emergencyStop: (input: {
      swarmId;
      reason: string;
    }) => Effect.Effect<Swarm, SwarmFailure>;
  }
>()("t3/swarm/SwarmCircuitBreaker") {}
```

**总轮次上限**：`reserveTurn` 在 `swarm.totalTurnsUsed >= budget.maxTurns` 时把 Swarm 置为 `paused`、`haltedReason = "budget_turns"`，写一条 `system` 消息，唤醒 Coordinator 一次，然后以 `budget_exhausted` 失败。

**双人互 @ 上限**：每对成员维护「连续互相 @」计数。键为排序后的两个花名；新 mention 的方向与该对上一次相反则计数加一，否则重置为 1；计数超过 `budget.pairPingPong` 时把 Swarm 置为 `paused`、`haltedReason = "budget_pair"`，写 `system` 消息并唤醒 Coordinator。任一方发帖给第三方或 Coordinator 时该对计数清零。计数保存在内存中，服务重启后归零。

**合并防抖**：`scheduleWake` 对同一 `(swarmId, target)` 只保留一个待执行的 fiber；窗口内再次调用只合并、不新建。窗口到期后由 Reactor 读取该目标游标之后的全部未读帖一次性投递。

**Coordinator 唤醒（已拍板：M1 即支持）**：`post` 提及 `coordinator` 时走与成员相同的通道——`scheduleWake({ swarmId, target: "coordinator" })` 经 2 秒防抖合并后，由 Reactor 向 `swarm.parentThreadId` 投递一次唤醒提示（`mode: "queue"`），并把 `swarms.coordinator_cursor_seq` 推进到已投递的最大 `seq`。约束如下：

- **熔断器**：Swarm 处于 `paused`（预算冻结或急停）时不再唤醒 Coordinator，帖子照常写入板面；`emergencyStop` 同时取消待投递的 Coordinator 唤醒。
- **防抖**：窗口内多条提及 `coordinator` 的帖子合并为一次投递，提示中的帖数与 `seq` 范围取合并后的全部未读帖。
- 轮次预算（`reserveTurn`）与双人互 @ 计数（`checkPair`）只针对成员，Coordinator 唤醒不调用这两项。

**一键急停**：`haltedReason = "emergency_stop"`、状态 `paused`，对所有 `working` / `pending` 成员调用 `interruptThread`，清空待投递。WS `swarm.kill`（不带 `memberName`）与 M2 面板急停按钮都走这里。恢复需人工调用 `swarm.stop({ action: "resume" })`。

### 5.5 `SwarmReactor`

```ts
export class SwarmReactor extends Context.Service<
  SwarmReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly wake: (input: {
      swarm: Swarm;
      target:
        | { readonly kind: "member"; readonly member: SwarmMember }
        | { readonly kind: "coordinator" }; // 成员或 Coordinator，见下方「唤醒」
      mode: "queue" | "steer";
    }) => Effect.Effect<ThreadManagementSendResult, SwarmFailure | ThreadManagementFailure>;
    readonly reconcileOnStartup: Effect.Effect<void>;
  }
>()("t3/swarm/SwarmReactor") {}
```

启动方式与官方 Reactor 相同：`forkParked(Stream.runForEach(orchestrator.streamDomainEvents, processEvent))`（参照 `ThreadSettlementService.ts:963-990`；`forkParked` 见 `serverActivation.ts:39-41`）。

**事件处理 `processEvent`**（只处理 `SwarmRegistry` 能识别的成员线程）：

| 事件               | 条件                           | 动作                                                                                                                                              |
| :----------------- | :----------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| `run.created`      | 成员线程出现新的 run           | 成员置 `working`，`lastActiveAt` 更新；若该 run 并非由本 Reactor 的唤醒触发（例如用户直接对话该线程），`totalTurnsUsed` 与成员 `turnsUsed` 各加一 |
| `thread.settled`   | 成员处于 `working`             | 置 `waiting`；若本轮没有发过板帖，执行**自动镜像**（见下）                                                                                        |
| `thread.unsettled` | 成员处于 `waiting` / `stopped` | 置 `working`（外部把线程重新激活）                                                                                                                |
| `thread.deleted`   | 任意                           | 成员置 `killed`，写 `system` 消息，`SwarmRegistry.untrackThread`                                                                                  |
| 其他               | —                              | 忽略                                                                                                                                              |

**唤醒 `wake`**：目标处于 `waiting` / `stopped` 时调用 `threadManagement.sendToThread`，`mode` 取入参（默认 `"queue"`；仅人类经 WS `swarm.dispatch({ mode: "steer" })` 才用 `"steer"`）。`createdBy: "system"`、`creationSource: "server"`。目标已处于 `working` 时投递模式固定为 `"queue"`（由 Orchestrator 排到当前轮之后）。每次成功唤醒把成员 `board_cursor_seq` 推进到已投递的最大 `seq`。目标为 Coordinator 时同样处理：向 `swarm.parentThreadId` 投递，`mode` 固定为 `"queue"`，游标取 `swarms.coordinator_cursor_seq`。

**自动镜像**（应对不同厂商模型忘记调用 `swarm_post`）：Reactor 记录每次唤醒时的板面最大 `seq`。成员线程 `thread.settled` 时，若该成员在本次唤醒之后没有发过板帖（其最近一条板帖的 `seq` 不大于唤醒时的最大 `seq`），读取该 run 的最后一条助手文本，截断到 2000 字符，以 `kind: "status"`、`autoMirrored: true`、`mentions: []` 写入板面。镜像消息**不触发任何唤醒**，只产生 `message.appended` 事件供面板显示，并推进 Coordinator 的未读角标。取最后一条助手文本的具体 API 在施工时核对（候选：`ThreadManagementService.getThreadSnapshot` 或 `getThreadTranscript`，`ThreadManagementService.ts:469-475`）。

**重启恢复 `reconcileOnStartup`**：对每个 `working` 成员调用 `getThreadProjection`（`ThreadManagementService.ts:464-466`），线程已结算则置 `waiting`，否则保持 `working`；`pending` 且 `childThreadId` 为空的成员置 `stopped`。

### 5.6 `SwarmWakePrompt`（纯函数，全部简体中文）

**成员简报**（作为成员线程的 `initialMessage.text`）：

```
【Swarm 任务简报 · <Swarm 标题>】
你的花名：<name>（角色：<预设中文标签>）。Coordinator 是发起本任务的线程。
任务：
<task>
[继承上下文摘要：<forkFrom 成员摘要；M3 启用>]
工作区：<worktree 路径 | 共享工作区>
纪律：
1) 严禁再启动子代理或调用 delegate_task；需要协作时在板面 @对方。
2) 进度、结果与阻塞一律用 swarm 工具（action=post）发到公共板面，mentions 可填成员花名、"coordinator" 或 "all"；不要只在对话里回复。
3) 被唤醒时：先用 swarm（action=board_read，afterSeq=<游标>）读取新帖；无需回复则直接结束本轮。
4) 若工具列表中没有 swarm，先 tool_search("swarm")。全程使用简体中文。
```

**唤醒提示**（固定 3 行，成员与 Coordinator 共用；面向 Coordinator 时「@你的新帖」指提及 `coordinator` 的帖子）：

```
【Swarm 唤醒】<Swarm 标题>：板面有 <N> 条 @你的新帖（seq <最小>..<最大>），来自 <发送者列表>。
请用 swarm（action=board_read，afterSeq=<游标>）读取；回复请用 swarm（action=post，mentions=[...]）。
无需回复则直接结束本轮。
```

### 5.7 `SwarmService`

```ts
export type SwarmCaller =
  | { readonly kind: "coordinator"; readonly swarmId: SwarmId }
  | { readonly kind: "member"; readonly swarmId: SwarmId; readonly member: SwarmMember }
  | { readonly kind: "user" }                         // 仅 WS 调用
  | { readonly kind: "thread"; readonly threadId: ThreadId };   // 尚未加入任何 Swarm 的线程

export class SwarmService extends Context.Service<SwarmService, {
  readonly resolveCaller: (threadId: ThreadId) => SwarmCaller;
  readonly init: (input: { caller: SwarmCaller; title: string; budget?: Partial<SwarmBudget>; goal?: string }) => Effect.Effect<Swarm, SwarmFailure>;
  readonly rename: (input: { caller: SwarmCaller; swarmId: SwarmId; title: string }) => Effect.Effect<Swarm, SwarmFailure>;
  readonly get: (swarmId: SwarmId) => Effect.Effect<SwarmSnapshot, SwarmFailure>;
  readonly list: (input: { projectId?: ProjectId; parentThreadId?: ThreadId }) => Effect.Effect<ReadonlyArray<Swarm>, SwarmFailure>;
  readonly addMembers: (input: { caller: SwarmCaller; swarmId: SwarmId; members: ReadonlyArray<SwarmMcpMemberSpec> }) => Effect.Effect<ReadonlyArray<SwarmMember>, SwarmFailure>;
  readonly post: (input: { caller: SwarmCaller; swarmId: SwarmId; body: string; mentions: ReadonlyArray<SwarmMention>; kind?: SwarmMessageKind }) => Effect.Effect<{ message: SwarmMessage; wakes: ReadonlyArray<{ target: SwarmMention; delivery: string }> }, SwarmFailure>;
  readonly readBoard: (input: { caller: SwarmCaller; swarmId: SwarmId; afterSeq?: number; limit?: number }) => Effect.Effect<{ messages: ReadonlyArray<SwarmMessage>; nextSeq: number }, SwarmFailure>;
  readonly updateOverview: (input: { caller: SwarmCaller; swarmId: SwarmId; goalMarkdown?: string; groups?: ReadonlyArray<SwarmGroup>; timeline?: ReadonlyArray<SwarmTimelineEntry> }) => Effect.Effect<SwarmOverview, SwarmFailure>;
  readonly pause: (input: { swarmId: SwarmId; reason: SwarmHaltReason }) => Effect.Effect<Swarm, SwarmFailure>;
  readonly resume: (swarmId: SwarmId) => Effect.Effect<Swarm, SwarmFailure>;
  readonly emergencyStop: (swarmId: SwarmId) => Effect.Effect<Swarm, SwarmFailure>;
  readonly killMember: (input: { caller: SwarmCaller; swarmId: SwarmId; memberName: string; reason?: string }) => Effect.Effect<ReadonlyArray<SwarmMember>, SwarmFailure>;
  readonly subscribe: (swarmId: SwarmId) => Stream.Stream<SwarmStreamEvent>;
}>()("t3/swarm/SwarmService") {}

/** 服务 + 存储 + 注册表 + 熔断器 + Reactor 启动；由 server.ts 挂载。 */
export const layer: Layer.Layer<SwarmService, never, OrchestratorV2 | ThreadLaunchService | ThreadManagementService | ServerConfig>;
```

**权限矩阵**（在 `SwarmService` 内强制，MCP 与 WS 都不能绕过）：

| 操作                                                            | Coordinator | 成员                 | 用户（WS）                      | 未加入的线程           |
| :-------------------------------------------------------------- | :---------- | :------------------- | :------------------------------ | :--------------------- |
| `init`                                                          | ✅          | ❌ `not_coordinator` | —                               | ✅（成为 Coordinator） |
| `rename` / `addMembers` / `updateOverview` / `pause` / `resume` | ✅          | ❌ `not_coordinator` | ✅                              | ❌ `not_member`        |
| `post`                                                          | ✅          | ✅                   | ✅（发送者记为 `user`）         | ❌ `not_member`        |
| `readBoard`                                                     | ✅          | ✅                   | —                               | ❌ `not_member`        |
| `killMember`                                                    | ✅ 任意成员 | 仅自己               | ✅ 任意成员；不带花名即全员急停 | ❌                     |
| `subscribe` / `get` / `list`                                    | ✅          | ✅                   | ✅                              | ✅                     |

**`addMembers` 流程**（对每个成员规格）：

1. `SwarmRouterGuard.resolveRoute` 校验路由；失败即整批失败（原子）。
2. 检查花名未被占用（`name_taken`）、成员数未超 `budget.maxMembers`、Swarm 未冻结（`swarm_halted`）。
3. `workspace` 为 `worktree` 时先调用 `threadLaunch.checkWorktreeBase`（`ThreadLaunchService.ts:268-281`）；遇到非 Git 仓库错误则降级为 `inherit` 并在返回的 `summary` 中说明。
4. 调用 `threadLaunch.launch`：

```ts
threadLaunch.launch({
  commandId,
  projectId: parent.thread.projectId,
  title: `[${预设中文标签}] ${任务首行}`,
  generateTitle: false,
  titleRenamed: true,
  modelSelection: { instanceId: route.providerInstanceId, model: route.model, options: route.options },
  runtimeMode: parent.thread.runtimeMode,          // 不得高于 Coordinator
  interactionMode: parent.thread.interactionMode,
  workspaceStrategy:
    workspace === "worktree"
      ? { type: "worktree", baseRef: parent.thread.branch ?? "HEAD", startFromOrigin: false }
      : { type: "root" },
  initialMessage: { text: SwarmWakePrompt.brief(…), attachments: [] },
  createdBy: "agent",
  creationSource: "mcp",
});
```

不设置 `delegatedFrom`，成员是普通顶层线程。`senderThreadId` 的语义在施工时核对，默认不设置。 5. 以 `threadLaunch.launch` 返回的 `threadId` 写入成员记录（状态 `pending`），`SwarmRegistry.trackMember`。 6. 把 `task` 以 `kind: "brief"`、`sender: "coordinator"`、`mentions: [<花名>]` 公开写入板面；该简报已包含在初始消息中，因此成员的 `board_cursor_seq` 初始化为简报的 `seq`，不会被再次投递。

**`post` 流程**：

1. 校验发送者身份与 Swarm 状态。
2. `appendMessage` 得到新 `seq`。
3. 对每个 mention 目标：`all` 展开为全部未 `killed` 成员；`coordinator` 作为独立目标处理（不展开、不参与 `checkPair`）；成员名不存在则返回 `not_found`。
4. 对每个目标成员调用 `checkPair`（发送者与目标构成一对）；通过后调用 `scheduleWake`。对 `coordinator` 目标直接调用 `scheduleWake({ target: "coordinator" })`，经熔断器与防抖队列唤醒 `parentThreadId`（见 §5.4「Coordinator 唤醒」）。
5. 返回 `{ message, wakes }`，其中 `wakes` 表示已排入投递队列的目标（成员或 `coordinator`）。

**`subscribe`**：以当前 `SwarmSnapshot` 作为首帧 `snapshot`，随后转发 `SwarmService` 内部 `PubSub` 的变更事件。只有状态、消息、总览发生变化时才发布事件（避免高频重绘）。

### 5.8 `wsHandlers.ts`

```ts
export const make: Effect.Effect<Handlers<typeof SWARM_WS_RPCS>, never, SwarmService> = Effect.gen(function* () {
  const swarm = yield* SwarmService.SwarmService;
  return {
    [SWARM_WS_METHODS.list]: (input) => swarm.list(input),
    [SWARM_WS_METHODS.get]: ({ swarmId }) => swarm.get(swarmId),
    [SWARM_WS_METHODS.create]: (input) => /* 以 input.parentThreadId 为 Coordinator 调用 init，再 get 快照 */,
    [SWARM_WS_METHODS.dispatch]: (input) => /* post（发送者 user）+ 对目标成员按 mode 调用 reactor.wake */,
    [SWARM_WS_METHODS.post]: (input) => swarm.post({ caller: { kind: "user" }, … }),
    [SWARM_WS_METHODS.overview]: (input) => swarm.updateOverview({ caller: { kind: "user" }, … }),
    [SWARM_WS_METHODS.stop]: ({ swarmId, action }) => action === "pause" ? swarm.pause(…) : swarm.resume(swarmId),
    [SWARM_WS_METHODS.kill]: (input) => input.memberName === undefined ? /* emergencyStop */ : swarm.killMember({ caller: { kind: "user" }, … }),
    [SWARM_WS_METHODS.subscribe]: ({ swarmId }) => swarm.subscribe(swarmId),
  };
});
```

处理器的类型由 `SWARM_WS_RPCS` 推导；`ws.ts` 中以 `...swarmWsHandlers` 并入 `ServerWsRpcGroup.of({ ... })`（挂载点见 §8）。

### 5.9 `mcp/handlers.ts`

```ts
const handlers = {
  swarm: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const swarm = yield* SwarmService.SwarmService;
      const caller = swarm.resolveCaller(scope.thread.threadId);
      switch (input.action) {
        case "init": /* … */
        case "title": /* … */
        case "overview_update": /* … */
        case "add": /* … */
        case "post": /* … */
        case "board_read": /* … */
        case "status": /* … */
        case "model":
          return yield* new SwarmFailure({
            code: "not_available",
            message: "模型热切换将在 M3 提供。",
          });
        case "kill": /* … */
      }
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof SwarmToolkit.tools>;

export const layer = McpToolAccess.toLayer(SwarmToolkit, handlers);
```

各 action 的 `swarmId` 一律取自调用者身份（`resolveCaller` 的结果），输入中**不接受** `swarmId`，防止跨 Swarm 操作。

---

## 6. 端到端时序（M1 验收路径）

1. 用户在 Antigravity 主线程发起 `$team` 任务。Coordinator（该线程）`tool_search("swarm")` 后调用 `swarm({ action: "init", title: "…" })`，线程成为 Coordinator。
2. Coordinator 调用 `swarm({ action: "add", members: [{ name: "sol-ui", preset: "frontend", task }, { name: "deepseek-api", preset: "backend", task }] })`：两个成员线程在各自 worktree 中启动，板面出现两条简报。
3. 成员各自工作；完成后调用 `swarm({ action: "post", body, mentions: ["coordinator"] })`，然后结束本轮，状态变为 `waiting`。服务端在 2 秒防抖窗口结束后向 Coordinator 线程（`parentThreadId`）投递唤醒提示，Coordinator 读取板面后继续下一步。
4. Coordinator 调用 `swarm({ action: "board_read" })` 看到结果，再 `post` 并 `mentions: ["deepseek-api"]`：服务端在 2 秒窗口内合并提及，向该成员线程投递唤醒提示，成员状态变为 `working`。
5. 成员处理后再次 `post`；若它只输出了普通回复而没有调用 `post`，Reactor 自动把最终回复镜像到板面（标记 `auto_mirrored`），不触发新的唤醒。
6. 全程 `statev2.sqlite` 只出现正常的线程与消息记录，表结构不变。

---

## 7. M1 测试与验收清单

测试遵循 `docs/internals/15_testing.md`：使用 `@effect/vitest` 与 `TestClock`，不使用真实等待或轮询。本节的测试都是新模块的首次覆盖，属于应当保留的范围；M1 之外的后续修复仍按该文档的「保留门槛」判断是否新增测试。

### 7.1 `SwarmStore.test.ts`

| 用例                             | 通过标准                                                       |
| :------------------------------- | :------------------------------------------------------------- |
| 首次打开空库                     | 4 张表与全部索引存在，`PRAGMA user_version` 为 1               |
| 连续打开两次                     | 第二次不报错、不产生重复对象                                   |
| 同一 Swarm 连续追加消息          | `seq` 从 1 起严格单调递增；两个 Swarm 的 `seq` 各自独立        |
| 同一线程创建第二个进行中的 Swarm | 违反 `swarms_active_parent` 唯一索引                           |
| 同一 Swarm 内重复花名            | 违反 `swarm_members_name`                                      |
| 删除 Swarm                       | 成员、消息、总览级联删除                                       |
| `readMessages({ afterSeq })`     | 只返回 `seq > afterSeq` 的记录，按 `seq` 升序，受 `limit` 限制 |

### 7.2 `SwarmRouterGuard.test.ts`

| 用例                                                                  | 通过标准                                                       |
| :-------------------------------------------------------------------- | :------------------------------------------------------------- |
| 6 个预设逐一解析                                                      | `providerInstanceId`、`model`、`options` 与 ADR-003 表逐项相等 |
| `group/aoko[1m]`、`magpie/group/aoko`、`gemini-pro-orchestrator-neon` | 均返回 `forbidden_model`                                       |
| `gpt-6.3-astra` + `reasoningEffort: "high"`                           | `invalid_options`                                              |
| `gpt-6.2-sol` + `reasoningEffort: "medium"`                           | `invalid_options`                                              |
| Codex 未传 `serviceTier`                                              | 结果补入 `serviceTier: "priority"`                             |
| Codex 传 `serviceTier: "default"`                                     | `invalid_options`                                              |
| `magpie/*` 未传 `variant`                                             | 结果补入 `variant: "high"`                                     |
| `magpie/*` 传 `variant: "low"`                                        | `invalid_options`                                              |
| 目标与 Coordinator 模型相同                                           | `forbidden_model`                                              |
| 同时给 `preset` 与 `target`                                           | 以 `target` 为准，且仍经过全部校验                             |
| 其他 Provider（如 `claudeAgent`、`antigravity`）                      | `forbidden_model`                                              |

### 7.3 `SwarmCircuitBreaker.test.ts`

| 用例                                                        | 通过标准                                                                                                                          |
| :---------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- |
| 总轮次达到 `maxTurns` 后再次唤醒                            | Swarm 变为 `paused`、`haltedReason = "budget_turns"`，返回 `budget_exhausted`，写入一条 `system` 消息，Coordinator 恰好被唤醒一次 |
| 两名成员连续互相 `@` 超过 `pairPingPong`                    | Swarm 冻结，`haltedReason = "budget_pair"`，Coordinator 被唤醒一次                                                                |
| 互相 `@` 中穿插一次发给 Coordinator 的帖                    | 计数清零，不触发冻结                                                                                                              |
| `TestClock` 推进前对同一成员调用 `scheduleWake` 5 次        | 只排入 1 个投递 fiber                                                                                                             |
| `TestClock` 推进 2 秒                                       | 恰好执行 1 次投递                                                                                                                 |
| `TestClock` 推进前对 `coordinator` 调用 `scheduleWake` 3 次 | 合并为 1 个投递 fiber；`TestClock` 推进 2 秒后恰好向 Coordinator 线程投递 1 次                                                    |
| `emergencyStop` 时存在待投递的 Coordinator 唤醒             | 该唤醒被取消，之后不再投递                                                                                                        |
| 不同成员的 `scheduleWake`                                   | 互不合并                                                                                                                          |
| `emergencyStop`                                             | 每个处于 `working` 的成员恰好被中断一次，待投递被取消，之后任何唤醒都返回 `swarm_halted`                                          |

### 7.4 `SwarmReactor.test.ts`

| 用例                                                 | 通过标准                                                                          |
| :--------------------------------------------------- | :-------------------------------------------------------------------------------- |
| 成员线程 `thread.settled`                            | 成员变为 `waiting`                                                                |
| 被唤醒后没有发过板帖                                 | 写入一条 `autoMirrored: true`、`kind: "status"` 的消息，且没有调用 `sendToThread` |
| 被唤醒后发过板帖                                     | 不写镜像消息                                                                      |
| 成员线程 `run.created`                               | 状态为 `working`，轮次计数加一                                                    |
| 成员线程 `thread.deleted`                            | 成员变为 `killed`，注册表不再把该线程识别为参与者                                 |
| 非成员线程的任何事件                                 | 状态与存储均无变化                                                                |
| `reconcileOnStartup` 遇到线程已结算的 `working` 成员 | 置为 `waiting`                                                                    |

### 7.5 `SwarmService.test.ts`

| 用例                                                          | 通过标准                                                                                                                                              |
| :------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init` 后再 `init`                                            | 第二次返回 `invalid_request`（该线程已是 Coordinator）                                                                                                |
| `addMembers`                                                  | 每个成员各调用一次 `threadLaunch.launch`；`modelSelection` 与路由一致；不设置 `delegatedFrom`；每个成员各产生一条 `brief` 消息                        |
| 成员调用 `addMembers`                                         | `not_coordinator`                                                                                                                                     |
| 未加入的线程调用 `post`                                       | `not_member`                                                                                                                                          |
| `post` 提及处于 `waiting` 的成员                              | 调用一次 `sendToThread`，模式为 `"queue"`，成员变为 `working`                                                                                         |
| `post` 提及处于 `working` 的成员                              | 调用一次 `sendToThread`，模式为 `"queue"`，返回的 `delivery` 为 `"queued"`                                                                            |
| `post` 提及 `coordinator`                                     | 对 `parentThreadId` 调用一次 `sendToThread`，模式为 `"queue"`；`coordinator_cursor_seq` 推进到该帖的 `seq`；返回的 `wakes` 含 `target: "coordinator"` |
| Swarm 已冻结（`paused`）时 `post` 提及 `coordinator`          | 帖子写入成功，但不调用 `sendToThread`                                                                                                                 |
| `post` 未提及任何成员                                         | 不调用 `sendToThread`                                                                                                                                 |
| 成员调用 `readBoard`                                          | 成员游标推进到返回的最大 `seq`                                                                                                                        |
| 成员 `kill` 其他成员                                          | `not_coordinator`；`kill` 自己成功                                                                                                                    |
| Coordinator `kill` 有未合流改动的成员且未带 `reason: "force"` | `member_unmerged`；带 `force` 后成功                                                                                                                  |
| 预设为 `frontend` 的成员                                      | `launch` 收到 `type: "worktree"` 的工作区策略；预设为 `docs` 的成员收到 `type: "root"`                                                                |

### 7.6 `mcp/SwarmMcp.test.ts`

| 用例                                                                                     | 通过标准                                       |
| :--------------------------------------------------------------------------------------- | :--------------------------------------------- |
| `swarm` 工具的 `name + description + inputSchema` JSON                                   | ≤ 2000 字节（专属字节预算）                    |
| 装载 `McpHttpServer.layerTools` 后读取 `server.tools`                                    | 不包含 `swarm`（即不计入官方预算）             |
| 外部 MCP 客户端（无线程作用域）                                                          | `enabledWhen()` 为 `false`                     |
| 已注册的 Coordinator / 成员线程                                                          | `enabledWhen()` 为 `true`                      |
| 子代理线程且非成员                                                                       | `enabledWhen()` 为 `false`                     |
| 在 deferred-proxy 模式下 `tool_search("swarm")`                                          | 返回 `swarm` 工具且带 `inputSchema`            |
| 在 deferred-proxy 模式下 `tool_call({ name: "swarm", arguments: { action: "status" } })` | 正常返回结果                                   |
| 调用 `swarm({ action: "post", swarmId: "…" })`                                           | `swarmId` 被忽略，操作作用于调用者所属的 Swarm |

### 7.7 回归与集成验收

| 项目                                                                                     | 通过标准                                                                                                                                                                        |
| :--------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/server/src/provider/AgentContextBudget.test.ts`                                    | **不改动**测试与 `agentContextBudget.json`，测试通过                                                                                                                            |
| `apps/server/src/auth` 的权限测试                                                        | 9 个 `swarm.*` 方法全部有作用域；缺少读权限的调用被拒绝                                                                                                                         |
| `vp test run apps/server/src/swarm`                                                      | 全部通过                                                                                                                                                                        |
| `vp run check apps/server/src/swarm packages/contracts/src/swarm` 以及 §8 的全部挂载文件 | 无格式、lint、类型错误                                                                                                                                                          |
| 真实应用验收（`test-t3-app` 的 Scenarios，隔离的开发状态）                               | 完成 §6 的端到端时序；验收前后对隔离状态目录的 `statev2.sqlite` 执行 `SELECT name, sql FROM sqlite_master ORDER BY name` 并比对，结果完全一致；`swarm.sqlite` 出现且包含 4 张表 |

---

## 8. 挂载点复核清单（M1 施工时逐项核对）

| #   | 官方文件                                              | 行号（`64fe9a63cd`） | 挂载内容                                                                     | 上限 |
| :-- | :---------------------------------------------------- | :------------------- | :--------------------------------------------------------------------------- | :--- |
| 1   | `packages/contracts/src/index.ts`                     | `:84`（文件末行）    | `export * from "./swarm/index.ts";`                                          | 1 行 |
| 2   | `packages/contracts/src/rpc.ts`                       | `:2972` 之后         | `...SWARM_WS_RPCS,`（另加 1 行 import）                                      | 2 行 |
| 3   | `packages/contracts/src/clientRpcPermissions.ts`      | `:115`               | `...SWARM_CLIENT_GUARDED_RPC_SCOPES,`（另加 1 行 import）                    | 2 行 |
| 4   | `apps/server/src/auth/RpcAuthorization.ts`            | `:267`               | `...SWARM_WS_REQUIRED_SCOPES,`（另加 1 行 import）                           | 2 行 |
| 5   | `apps/server/src/ws.ts`                               | `:2677`              | `...swarmWsHandlers,`（另加 1 行 import，必要时加 1 行 `Layer.provide`）     | 3 行 |
| 6   | `apps/server/src/mcp/McpToolAccess.ts`                | `:446-449`           | `THREAD_ONLY` 追加 `SwarmMcpVisibility.enabledWhen`（另加 1 行 import）      | 2 行 |
| 7   | `apps/server/src/mcp/McpHttpServer.ts`                | `:1952-1956`         | `Layer.mergeAll` 追加 `SwarmMcp.layer`（另加 1 行 import）                   | 2 行 |
| 8   | `apps/server/src/server.ts`                           | `:776`、`:987-991`   | `SwarmService.layer,` 与 `Layer.provide(SwarmMcp.layer)`（另加 1 行 import） | 3 行 |
| 9   | `apps/server/src/provider/AgentContextBudget.test.ts` | `:145-148`、`:169`   | 不改动                                                                       | 0 行 |
| 10  | `apps/server/src/provider/agentContextBudget.json`    | 全文件               | 不改动                                                                       | 0 行 |

合计上限 17 行、8 个文件。任何超出本清单的官方文件改动都视为违反 ADR-002，需先回报 Coordinator。

---

## 9. 已拍板决策记录

以下 6 项由 Coordinator 于 2026-12-14 裁决，正文已同步。施工子代理不得自行更改；如需调整，先回报 Coordinator。

| #   | 事项                              | 裁决                                                                                                                       | 正文位置                                |
| :-- | :-------------------------------- | :------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------- |
| 1   | `swarm` 工具的默认可见性          | M1 阶段，非子代理的顶层线程与 Swarm 活跃成员默认可见（`SWARM_MCP_OPEN_TO_TOP_LEVEL_THREADS = true`）；M2 面板上线后收紧    | §2.6                                    |
| 2   | 护栏外模型                        | M1 严格拦截：MCP 与 WS 均不提供绕过路由护栏的途径                                                                          | §3.5、§5.3                              |
| 3   | 成员 worktree 基线                | 沿用父线程 `branch ?? "HEAD"`，`startFromOrigin: false`（与 `delegate_task` 一致）；解析为精确提交 SHA 与多仓库校验留到 M3 | §5.7                                    |
| 4   | `@coordinator` 唤醒               | M1 即支持：提及 `coordinator` 时，通过熔断器与防抖队列唤醒 `parentThreadId`（`mode: "queue"`）                             | §5.4、§5.5、§5.7、§7.3、§7.5            |
| 5   | 双人互 @ 计数的持久化             | M1 只存内存，不落库；服务重启后归零                                                                                        | §5.4                                    |
| 6   | `apps/web/src/lib/bootError.ts:5` | 保持原状，问题反馈链接不改指 Fork 仓库                                                                                     | [PROJECT_DEV.md](./PROJECT_DEV.md) §5.1 |

---

## 10. 施工时需再次核对的源码点

以下结论已按当前源码阅读，但实现时仍应以编译结果与实际行为为准：

- `thread.settled` 事件在成员线程「一轮结束」时的触发时机，以及它与 `run.updated` 的先后顺序（`packages/contracts/src/orchestrationV2.ts:2417-2444`）。
- 读取某 run 最后一条助手文本的接口与字段（`ThreadManagementService.ts:464-475`）。
- `senderThreadId` 的语义（`ThreadLaunchService.ts:94-103`、`ThreadManagementService.ts:169`）。
- `NodeSqliteClient.layer` 的 `SqliteClientConfig` 形态与迁移在 `Layer` 中的执行时机（见 §5.1）。
- Coordinator 线程正在运行时投递唤醒提示的实际表现（预期 `delivery: "queued"`，排到当前轮之后），见 §5.4。
- 在 `ws.ts` 中并入 9 个处理器后，TypeScript 是否出现实例化深度报错（见 [PROJECT_DEV.md](./PROJECT_DEV.md) §7.3）。
