import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { ProviderOptionSelection } from "../model.ts";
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

export const BotAvatarMascot = Schema.Literals(["owl", "penguin", "beaver"]);
export type BotAvatarMascot = typeof BotAvatarMascot.Type;

export const BotAvatarAccent = Schema.Literals(["info", "success", "warning", "guest"]);
export type BotAvatarAccent = typeof BotAvatarAccent.Type;

export const BotAvatarRevision = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[0-9a-f]{16}$/)),
);
export type BotAvatarRevision = typeof BotAvatarRevision.Type;

export const BotAvatarMimeType = Schema.Literals(["image/png", "image/jpeg", "image/webp"]);
export type BotAvatarMimeType = typeof BotAvatarMimeType.Type;

export const BotAvatar = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("default") }),
  Schema.Struct({
    kind: Schema.Literal("preset"),
    mascot: BotAvatarMascot,
    accent: BotAvatarAccent,
  }),
  Schema.Struct({
    kind: Schema.Literal("custom"),
    revision: BotAvatarRevision,
    mimeType: BotAvatarMimeType,
  }),
]);
export type BotAvatar = typeof BotAvatar.Type;

export const BOT_AVATAR_DEFAULT: BotAvatar = { kind: "default" };
export const BOT_AVATAR_MAX_BYTES = 512 * 1024;

const BotAvatarPreset = Schema.Struct({
  kind: Schema.Literal("preset"),
  mascot: BotAvatarMascot,
  accent: BotAvatarAccent,
});

export const BotAvatarWriteInput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("default") }),
  BotAvatarPreset,
  Schema.Struct({ kind: Schema.Literal("custom"), dataUrl: Schema.String }),
]);
export type BotAvatarWriteInput = typeof BotAvatarWriteInput.Type;

export const BotAvatarCreateInput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("default") }),
  BotAvatarPreset,
]);
export type BotAvatarCreateInput = typeof BotAvatarCreateInput.Type;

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
  exclusiveMcpServers: Schema.Array(TrimmedNonEmptyString),
  homeThreadId: Schema.NullOr(ThreadId),
  avatar: BotAvatar.pipe(Schema.withDecodingDefault(Effect.succeed(BOT_AVATAR_DEFAULT))),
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
   * 避免多设备/多标签页互相覆盖（原子写只保证单次写不撕裂，不保证不丢更新）。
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

/** 服务端权威；前端仅据此置灰，实际执法在 MCP 工具与 `BotService`。 */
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
  /** 编辑器据此判断本地草稿是否过期。 */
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
  /** 目录投影：带 `activeRunCount` / `pendingApprovalCount`，侧栏无需逐 Bot 拉取。 */
  bots: Schema.Array(BotListEntry),
  /** 全量绑定；识别条与侧栏直接从快照里按 `threadId` 索引，不再单发 `bot.get`。 */
  bindings: Schema.Array(BotThreadBinding),
  /** 最近最多 20 条运行记录，不传全量历史，确保侧栏订阅轻量。 */
  runs: Schema.Array(BotRun),
  deleteApprovals: Schema.Array(BotDeleteApproval),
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
  /** 绑定创建、启动失败回滚、删除时广播；`binding: null` 表示该线程的绑定已撤除。 */
  Schema.Struct({
    type: Schema.Literal("binding.updated"),
    threadId: ThreadId,
    binding: Schema.NullOr(BotThreadBinding),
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
