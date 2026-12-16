import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { ProviderOptionSelection } from "../model.ts";
import { OrchestratorMcpFailure } from "../orchestratorMcp.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { ProviderInteractionMode, RuntimeMode } from "../providerPolicy.ts";
import {
  Bot,
  BotCallerTrust,
  BotDeleteApproval,
  BotFailure,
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
  /** `ask` 是否等待目标运行完成（默认 `true`，超时后返回运行中的 run）。 */
  wait: Schema.optional(Schema.Boolean),
  /** run_status 的目标运行。 */
  runId: Schema.optional(BotRunId),
  /** memory_* / soul_update 的内容。 */
  content: Schema.optional(Schema.String),
  memoryFile: Schema.optional(BotMemoryFile),
  /** bot_create 的唯一短名。 */
  slug: Schema.optional(BotSlug),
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
