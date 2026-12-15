import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { OrchestratorMcpTaskRole } from "../orchestratorMcp.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { ProviderOptionSelection } from "../model.ts";

export const CrewId = TrimmedNonEmptyString.pipe(Schema.brand("CrewId"));
export type CrewId = typeof CrewId.Type;

export const CrewMemberId = TrimmedNonEmptyString.pipe(Schema.brand("CrewMemberId"));
export type CrewMemberId = typeof CrewMemberId.Type;

export const CrewMessageId = TrimmedNonEmptyString.pipe(Schema.brand("CrewMessageId"));
export type CrewMessageId = typeof CrewMessageId.Type;

export const CrewMemberName = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,23}$/)),
  Schema.check(
    Schema.makeFilter(
      (name: string) =>
        name !== "all" && name !== "coordinator" && !name.startsWith("coordinator-"),
    ),
  ),
);
export type CrewMemberName = typeof CrewMemberName.Type;

export const CrewMention = Schema.Union([
  CrewMemberName,
  Schema.Literal("all"),
  Schema.Literal("coordinator"),
]);
export type CrewMention = typeof CrewMention.Type;

export const CrewStatus = Schema.Literals(["active", "paused", "stopped", "completed"]);
export type CrewStatus = typeof CrewStatus.Type;

export const CrewMemberStatus = Schema.Literals([
  "pending",
  "working",
  "waiting",
  "stopped",
  "killed",
]);
export type CrewMemberStatus = typeof CrewMemberStatus.Type;

export const CrewMessageKind = Schema.Literals(["brief", "chat", "status", "system"]);
export type CrewMessageKind = typeof CrewMessageKind.Type;

export const CrewWorkspaceMode = Schema.Literals(["inherit", "worktree"]);
export type CrewWorkspaceMode = typeof CrewWorkspaceMode.Type;

export const CrewHaltReason = Schema.Literals([
  "budget_turns",
  "budget_pair",
  "emergency_stop",
  "coordinator",
  "user",
]);
export type CrewHaltReason = typeof CrewHaltReason.Type;

export const CrewRolePreset = Schema.Literals([
  "ui-design",
  "frontend",
  "backend",
  "docs",
  "summary",
  "escalation",
]);
export type CrewRolePreset = typeof CrewRolePreset.Type;

export const CrewBudget = Schema.Struct({
  maxTurns: Schema.Number,
  pairPingPong: Schema.Number,
  maxMembers: Schema.Number,
});
export type CrewBudget = typeof CrewBudget.Type;

export const Crew = Schema.Struct({
  id: CrewId,
  parentThreadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  status: CrewStatus,
  budget: CrewBudget,
  totalTurnsUsed: Schema.Number,
  haltedReason: Schema.NullOr(CrewHaltReason),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type Crew = typeof Crew.Type;

export const CrewMember = Schema.Struct({
  id: CrewMemberId,
  crewId: CrewId,
  name: CrewMemberName,
  preset: Schema.NullOr(CrewRolePreset),
  role: OrchestratorMcpTaskRole,
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  options: Schema.Array(ProviderOptionSelection),
  workspace: CrewWorkspaceMode,
  worktreePath: Schema.NullOr(Schema.String),
  childThreadId: Schema.NullOr(ThreadId),
  status: CrewMemberStatus,
  createdBy: Schema.String,
  turnsUsed: Schema.Number,
  lastActiveAt: Schema.NullOr(Schema.DateTimeUtc),
  baseRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  forkedFrom: Schema.optionalKey(Schema.NullOr(Schema.String)),
  mergeStartedAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)),
  mergedAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)),
});
export type CrewMember = typeof CrewMember.Type;

export const CrewMessage = Schema.Struct({
  id: CrewMessageId,
  crewId: CrewId,
  seq: Schema.Number,
  sender: Schema.String,
  memberId: Schema.NullOr(CrewMemberId),
  mentions: Schema.Array(CrewMention),
  body: Schema.String,
  kind: CrewMessageKind,
  autoMirrored: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
});
export type CrewMessage = typeof CrewMessage.Type;

export const CrewGroup = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  owner: Schema.NullOr(CrewMemberName),
  status: Schema.Literals(["todo", "in_progress", "blocked", "done"]),
  note: Schema.optional(Schema.String),
});
export type CrewGroup = typeof CrewGroup.Type;

export const CrewTimelineEntry = Schema.Struct({
  at: Schema.DateTimeUtcFromString,
  kind: Schema.Literals(["screenshot", "artifact", "note"]),
  path: Schema.String,
  caption: Schema.optional(Schema.String),
  memberName: Schema.optional(CrewMemberName),
});
export type CrewTimelineEntry = typeof CrewTimelineEntry.Type;

export const CrewMemberDiffFile = Schema.Struct({
  path: Schema.String,
  additions: Schema.Number,
  deletions: Schema.Number,
});
export type CrewMemberDiffFile = typeof CrewMemberDiffFile.Type;

export const CrewMemberDiff = Schema.Struct({
  memberName: CrewMemberName,
  baseRef: Schema.NullOr(Schema.String),
  files: Schema.Array(CrewMemberDiffFile),
  patch: Schema.String,
  truncated: Schema.Boolean,
});
export type CrewMemberDiff = typeof CrewMemberDiff.Type;

export const CrewOverview = Schema.Struct({
  revision: Schema.Number,
  goalMarkdown: Schema.String,
  groups: Schema.Array(CrewGroup),
  timeline: Schema.Array(CrewTimelineEntry),
  updatedAt: Schema.DateTimeUtc,
});
export type CrewOverview = typeof CrewOverview.Type;

export const CrewSnapshot = Schema.Struct({
  crew: Crew,
  overview: CrewOverview,
  members: Schema.Array(CrewMember),
  messages: Schema.Array(CrewMessage),
  nextSeq: Schema.Number,
});
export type CrewSnapshot = typeof CrewSnapshot.Type;

export const CrewStreamEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), snapshot: CrewSnapshot }),
  Schema.Struct({ type: Schema.Literal("crew.updated"), crew: Crew }),
  Schema.Struct({ type: Schema.Literal("member.updated"), member: CrewMember }),
  Schema.Struct({ type: Schema.Literal("message.appended"), message: CrewMessage }),
  Schema.Struct({
    type: Schema.Literal("overview.updated"),
    crewId: CrewId,
    overview: CrewOverview,
  }),
]);
export type CrewStreamEvent = typeof CrewStreamEvent.Type;

export const CrewFailureCode = Schema.Literals([
  "invalid_request",
  "not_found",
  "not_coordinator",
  "not_member",
  "forbidden_model",
  "invalid_options",
  "name_taken",
  "budget_exhausted",
  "crew_halted",
  "member_busy",
  "member_unmerged",
  "not_available",
]);
export type CrewFailureCode = typeof CrewFailureCode.Type;

export class CrewFailure extends Schema.TaggedError<CrewFailure>()("CrewFailure", {
  code: CrewFailureCode,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
