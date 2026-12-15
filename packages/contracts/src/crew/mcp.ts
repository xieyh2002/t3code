import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "../baseSchemas.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { OrchestratorMcpTargetOptions, OrchestratorMcpTaskRole } from "../orchestratorMcp.ts";
import {
  Crew,
  CrewMember,
  CrewMemberDiff,
  CrewMessage,
  CrewOverview,
  CrewRolePreset,
} from "./types.ts";

export const CrewMcpAction = Schema.Literals([
  "init",
  "title",
  "overview_update",
  "add",
  "post",
  "board_read",
  "status",
  "model",
  "kill",
  "diff",
  "merge",
]);
export type CrewMcpAction = typeof CrewMcpAction.Type;

export const CrewMcpTarget = Schema.Struct({
  role: OrchestratorMcpTaskRole,
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optional(OrchestratorMcpTargetOptions),
});
export type CrewMcpTarget = typeof CrewMcpTarget.Type;

export const CrewMcpMemberSpec = Schema.Struct({
  name: Schema.String,
  preset: Schema.optional(CrewRolePreset),
  target: Schema.optional(CrewMcpTarget),
  workspace: Schema.optional(Schema.Literals(["inherit", "worktree"])),
  task: TrimmedNonEmptyString,
  forkFrom: Schema.optional(Schema.String),
});
export type CrewMcpMemberSpec = typeof CrewMcpMemberSpec.Type;

export const CrewMcpBudget = Schema.Struct({
  maxTurns: Schema.optional(Schema.Number),
  pairPingPong: Schema.optional(Schema.Number),
  maxMembers: Schema.optional(Schema.Number),
});
export type CrewMcpBudget = typeof CrewMcpBudget.Type;

export const CrewMcpInput = Schema.Struct({
  action: CrewMcpAction,
  title: Schema.optional(Schema.String),
  goal: Schema.optional(Schema.String),
  groups: Schema.optional(Schema.Array(Schema.Unknown)),
  timeline: Schema.optional(Schema.Array(Schema.Unknown)),
  budget: Schema.optional(CrewMcpBudget),
  members: Schema.optional(Schema.Array(Schema.Unknown)),
  body: Schema.optional(Schema.String),
  mentions: Schema.optional(Schema.Array(Schema.String)),
  afterSeq: Schema.optional(Schema.Number),
  name: Schema.optional(Schema.String),
  target: Schema.optional(Schema.Unknown),
  reason: Schema.optional(Schema.String),
  mergeAction: Schema.optional(Schema.Literals(["begin", "done", "abort"])),
});
export type CrewMcpInput = typeof CrewMcpInput.Type;

export const CrewWake = Schema.Struct({
  memberName: Schema.String,
  delivery: Schema.Literals(["started", "queued", "steered", "restarted"]),
});
export type CrewWake = typeof CrewWake.Type;

export const CrewMcpResult = Schema.Struct({
  action: CrewMcpAction,
  summary: Schema.String,
  crew: Schema.optional(Crew),
  members: Schema.optional(Schema.Array(CrewMember)),
  messages: Schema.optional(Schema.Array(CrewMessage)),
  overview: Schema.optional(CrewOverview),
  wakes: Schema.optional(Schema.Array(CrewWake)),
  nextSeq: Schema.optional(Schema.Number),
  diff: Schema.optional(CrewMemberDiff),
});
export type CrewMcpResult = typeof CrewMcpResult.Type;
