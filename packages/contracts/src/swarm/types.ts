import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { OrchestratorMcpTaskRole } from "../orchestratorMcp.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { ProviderOptionSelection } from "../model.ts";

export const SwarmId = TrimmedNonEmptyString.pipe(Schema.brand("SwarmId"));
export type SwarmId = typeof SwarmId.Type;

export const SwarmMemberId = TrimmedNonEmptyString.pipe(Schema.brand("SwarmMemberId"));
export type SwarmMemberId = typeof SwarmMemberId.Type;

export const SwarmMessageId = TrimmedNonEmptyString.pipe(Schema.brand("SwarmMessageId"));
export type SwarmMessageId = typeof SwarmMessageId.Type;

export const SwarmMemberName = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,23}$/)),
  Schema.check(
    Schema.makeFilter(
      (name: string) =>
        name !== "all" && name !== "coordinator" && !name.startsWith("coordinator-"),
    ),
  ),
);
export type SwarmMemberName = typeof SwarmMemberName.Type;

export const SwarmMention = Schema.Union([
  SwarmMemberName,
  Schema.Literal("all"),
  Schema.Literal("coordinator"),
]);
export type SwarmMention = typeof SwarmMention.Type;

export const SwarmStatus = Schema.Literals(["active", "paused", "stopped", "completed"]);
export type SwarmStatus = typeof SwarmStatus.Type;

export const SwarmMemberStatus = Schema.Literals([
  "pending",
  "working",
  "waiting",
  "stopped",
  "killed",
]);
export type SwarmMemberStatus = typeof SwarmMemberStatus.Type;

export const SwarmMessageKind = Schema.Literals(["brief", "chat", "status", "system"]);
export type SwarmMessageKind = typeof SwarmMessageKind.Type;

export const SwarmWorkspaceMode = Schema.Literals(["inherit", "worktree"]);
export type SwarmWorkspaceMode = typeof SwarmWorkspaceMode.Type;

export const SwarmHaltReason = Schema.Literals([
  "budget_turns",
  "budget_pair",
  "emergency_stop",
  "coordinator",
  "user",
]);
export type SwarmHaltReason = typeof SwarmHaltReason.Type;

export const SwarmRolePreset = Schema.Literals([
  "ui-design",
  "frontend",
  "backend",
  "docs",
  "summary",
  "escalation",
]);
export type SwarmRolePreset = typeof SwarmRolePreset.Type;

export const SwarmBudget = Schema.Struct({
  maxTurns: Schema.Number,
  pairPingPong: Schema.Number,
  maxMembers: Schema.Number,
});
export type SwarmBudget = typeof SwarmBudget.Type;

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
export type Swarm = typeof Swarm.Type;

export const SwarmMember = Schema.Struct({
  id: SwarmMemberId,
  swarmId: SwarmId,
  name: SwarmMemberName,
  preset: Schema.NullOr(SwarmRolePreset),
  role: OrchestratorMcpTaskRole,
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  options: Schema.Array(ProviderOptionSelection),
  workspace: SwarmWorkspaceMode,
  worktreePath: Schema.NullOr(Schema.String),
  childThreadId: Schema.NullOr(ThreadId),
  status: SwarmMemberStatus,
  createdBy: Schema.String,
  turnsUsed: Schema.Number,
  lastActiveAt: Schema.NullOr(Schema.DateTimeUtc),
  baseRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  forkedFrom: Schema.optionalKey(Schema.NullOr(Schema.String)),
  mergeStartedAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)),
  mergedAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)),
});
export type SwarmMember = typeof SwarmMember.Type;

export const SwarmMessage = Schema.Struct({
  id: SwarmMessageId,
  swarmId: SwarmId,
  seq: Schema.Number,
  sender: Schema.String,
  memberId: Schema.NullOr(SwarmMemberId),
  mentions: Schema.Array(SwarmMention),
  body: Schema.String,
  kind: SwarmMessageKind,
  autoMirrored: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
});
export type SwarmMessage = typeof SwarmMessage.Type;

export const SwarmGroup = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  owner: Schema.NullOr(SwarmMemberName),
  status: Schema.Literals(["todo", "in_progress", "blocked", "done"]),
  note: Schema.optional(Schema.String),
});
export type SwarmGroup = typeof SwarmGroup.Type;

export const SwarmTimelineEntry = Schema.Struct({
  at: Schema.DateTimeUtcFromString,
  kind: Schema.Literals(["screenshot", "artifact", "note"]),
  path: Schema.String,
  caption: Schema.optional(Schema.String),
  memberName: Schema.optional(SwarmMemberName),
});
export type SwarmTimelineEntry = typeof SwarmTimelineEntry.Type;

export const SwarmMemberDiffFile = Schema.Struct({
  path: Schema.String,
  additions: Schema.Number,
  deletions: Schema.Number,
});
export type SwarmMemberDiffFile = typeof SwarmMemberDiffFile.Type;

export const SwarmMemberDiff = Schema.Struct({
  memberName: SwarmMemberName,
  baseRef: Schema.NullOr(Schema.String),
  files: Schema.Array(SwarmMemberDiffFile),
  patch: Schema.String,
  truncated: Schema.Boolean,
});
export type SwarmMemberDiff = typeof SwarmMemberDiff.Type;

export const SwarmOverview = Schema.Struct({
  revision: Schema.Number,
  goalMarkdown: Schema.String,
  groups: Schema.Array(SwarmGroup),
  timeline: Schema.Array(SwarmTimelineEntry),
  updatedAt: Schema.DateTimeUtc,
});
export type SwarmOverview = typeof SwarmOverview.Type;

export const SwarmSnapshot = Schema.Struct({
  swarm: Swarm,
  overview: SwarmOverview,
  members: Schema.Array(SwarmMember),
  messages: Schema.Array(SwarmMessage),
  nextSeq: Schema.Number,
});
export type SwarmSnapshot = typeof SwarmSnapshot.Type;

export const SwarmStreamEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), snapshot: SwarmSnapshot }),
  Schema.Struct({ type: Schema.Literal("swarm.updated"), swarm: Swarm }),
  Schema.Struct({ type: Schema.Literal("member.updated"), member: SwarmMember }),
  Schema.Struct({ type: Schema.Literal("message.appended"), message: SwarmMessage }),
  Schema.Struct({
    type: Schema.Literal("overview.updated"),
    swarmId: SwarmId,
    overview: SwarmOverview,
  }),
]);
export type SwarmStreamEvent = typeof SwarmStreamEvent.Type;

export const SwarmFailureCode = Schema.Literals([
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
]);
export type SwarmFailureCode = typeof SwarmFailureCode.Type;

export class SwarmFailure extends Schema.TaggedError<SwarmFailure>()("SwarmFailure", {
  code: SwarmFailureCode,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
