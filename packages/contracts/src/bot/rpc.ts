import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "../auth.ts";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { ProviderOptionSelection } from "../model.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { ProviderInteractionMode, RuntimeMode } from "../providerPolicy.ts";
import {
  Bot,
  BotApprovalId,
  BotAvatarCreateInput,
  BotAvatarWriteInput,
  BotDeleteApproval,
  BotDeleteApprovalStatus,
  BotDeleteImpact,
  BotFailure,
  BotGetInput,
  BotGetResult,
  BotId,
  BotListEntry,
  BotMemoryDocument,
  BotMemoryFile,
  BotRole,
  BotRun,
  BotRunStatus,
  BotSlug,
  BotStreamEvent,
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

const WsBotListRpc = Rpc.make(BOT_WS_METHODS.list, {
  payload: Schema.Struct({
    role: Schema.optional(BotRole),
    projectId: Schema.optional(ProjectId),
    includeDisabled: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Array(BotListEntry),
  error: BotRpcError,
});

const WsBotGetRpc = Rpc.make(BOT_WS_METHODS.get, {
  payload: BotGetInput,
  success: BotGetResult,
  error: BotRpcError,
});

const WsBotEnsureSecretaryRpc = Rpc.make(BOT_WS_METHODS.ensureSecretary, {
  payload: Schema.Struct({
    initialAvatar: Schema.optional(BotAvatarCreateInput),
  }),
  success: Bot,
  error: BotRpcError,
});

const WsBotCreateRpc = Rpc.make(BOT_WS_METHODS.create, {
  payload: Schema.Struct({
    role: BotRole,
    slug: BotSlug,
    name: TrimmedNonEmptyString,
    description: Schema.optional(Schema.String),
    projectId: Schema.optional(ProjectId),
    providerInstanceId: ProviderInstanceId,
    model: TrimmedNonEmptyString,
    options: Schema.optional(Schema.Array(ProviderOptionSelection)),
    runtimeMode: Schema.optional(RuntimeMode),
    interactionMode: Schema.optional(ProviderInteractionMode),
    mcpServers: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
    exclusiveMcpServers: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
    avatar: Schema.optional(BotAvatarCreateInput),
  }),
  success: Bot,
  error: BotRpcError,
});

const WsBotUpdateRpc = Rpc.make(BOT_WS_METHODS.update, {
  payload: Schema.Struct({
    botId: BotId,
    name: Schema.optional(TrimmedNonEmptyString),
    description: Schema.optional(Schema.String),
    enabled: Schema.optional(Schema.Boolean),
    providerInstanceId: Schema.optional(ProviderInstanceId),
    model: Schema.optional(TrimmedNonEmptyString),
    options: Schema.optional(Schema.Array(ProviderOptionSelection)),
    runtimeMode: Schema.optional(RuntimeMode),
    interactionMode: Schema.optional(ProviderInteractionMode),
    mcpServers: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
    exclusiveMcpServers: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
    avatar: Schema.optional(BotAvatarWriteInput),
  }),
  success: Bot,
  error: BotRpcError,
});

const WsBotDeleteRpc = Rpc.make(BOT_WS_METHODS.delete, {
  payload: Schema.Struct({ botId: BotId }),
  success: Schema.Struct({
    botId: BotId,
    deleted: Schema.Literal(true),
    directoryCleaned: Schema.Boolean,
  }),
  error: BotRpcError,
});

const WsBotMemoryReadRpc = Rpc.make(BOT_WS_METHODS.memoryRead, {
  payload: Schema.Struct({
    botId: BotId,
    file: Schema.optional(BotMemoryFile),
  }),
  success: Schema.Array(BotMemoryDocument),
  error: BotRpcError,
});

const WsBotMemoryWriteRpc = Rpc.make(BOT_WS_METHODS.memoryWrite, {
  payload: Schema.Struct({
    botId: BotId,
    file: BotMemoryFile,
    content: Schema.String,
    baseRevision: Schema.optional(Schema.String),
  }),
  success: BotMemoryDocument,
  error: BotRpcError,
});

const WsBotOpenHomeThreadRpc = Rpc.make(BOT_WS_METHODS.openHomeThread, {
  payload: Schema.Struct({ botId: BotId }),
  success: Schema.Struct({ threadId: ThreadId, created: Schema.Boolean }),
  error: BotRpcError,
});

const WsBotListRunsRpc = Rpc.make(BOT_WS_METHODS.listRuns, {
  payload: Schema.Struct({
    botId: Schema.optional(BotId),
    threadId: Schema.optional(ThreadId),
    status: Schema.optional(BotRunStatus),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
    /** `(created_at, run_id)` 倒序游标，取自上一页的 `nextBefore`。 */
    before: Schema.optional(Schema.String),
  }),
  success: Schema.Struct({
    runs: Schema.Array(BotRun),
    nextBefore: Schema.NullOr(Schema.String),
  }),
  error: BotRpcError,
});

const WsBotListDeleteApprovalsRpc = Rpc.make(BOT_WS_METHODS.listDeleteApprovals, {
  payload: Schema.Struct({ status: Schema.optional(BotDeleteApprovalStatus) }),
  success: Schema.Array(
    Schema.Struct({
      approval: BotDeleteApproval,
      targetBot: Bot,
      impact: BotDeleteImpact,
    }),
  ),
  error: BotRpcError,
});

const WsBotResolveDeleteApprovalRpc = Rpc.make(BOT_WS_METHODS.resolveDeleteApproval, {
  payload: Schema.Struct({
    approvalId: BotApprovalId,
    decision: Schema.Literals(["approve", "reject"]),
  }),
  success: Schema.Struct({
    approval: BotDeleteApproval,
    deletedBotId: Schema.NullOr(BotId),
    directoryCleaned: Schema.NullOr(Schema.Boolean),
  }),
  error: BotRpcError,
});

const WsBotSubscribeRpc = Rpc.make(BOT_WS_METHODS.subscribe, {
  payload: Schema.Struct({}),
  success: BotStreamEvent,
  error: BotRpcError,
  stream: true,
});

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
