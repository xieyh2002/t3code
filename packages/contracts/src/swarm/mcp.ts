import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "../baseSchemas.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { OrchestratorMcpTargetOptions, OrchestratorMcpTaskRole } from "../orchestratorMcp.ts";
import {
  Swarm,
  SwarmMember,
  SwarmMemberDiff,
  SwarmMessage,
  SwarmOverview,
  SwarmRolePreset,
} from "./types.ts";

export const SwarmMcpAction = Schema.Literals([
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
export type SwarmMcpAction = typeof SwarmMcpAction.Type;

export const SwarmMcpTarget = Schema.Struct({
  role: OrchestratorMcpTaskRole,
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optional(OrchestratorMcpTargetOptions),
});
export type SwarmMcpTarget = typeof SwarmMcpTarget.Type;

export const SwarmMcpMemberSpec = Schema.Struct({
  name: Schema.String,
  preset: Schema.optional(SwarmRolePreset),
  target: Schema.optional(SwarmMcpTarget),
  workspace: Schema.optional(Schema.Literals(["inherit", "worktree"])),
  task: TrimmedNonEmptyString,
  forkFrom: Schema.optional(Schema.String),
});
export type SwarmMcpMemberSpec = typeof SwarmMcpMemberSpec.Type;

export const SwarmMcpBudget = Schema.Struct({
  maxTurns: Schema.optional(Schema.Number),
  pairPingPong: Schema.optional(Schema.Number),
  maxMembers: Schema.optional(Schema.Number),
});
export type SwarmMcpBudget = typeof SwarmMcpBudget.Type;

export const SwarmMcpInput = Schema.Struct({
  action: SwarmMcpAction,
  title: Schema.optional(Schema.String),
  goal: Schema.optional(Schema.String),
  groups: Schema.optional(Schema.Array(Schema.Unknown)),
  timeline: Schema.optional(Schema.Array(Schema.Unknown)),
  budget: Schema.optional(SwarmMcpBudget),
  members: Schema.optional(Schema.Array(Schema.Unknown)),
  body: Schema.optional(Schema.String),
  mentions: Schema.optional(Schema.Array(Schema.String)),
  afterSeq: Schema.optional(Schema.Number),
  name: Schema.optional(Schema.String),
  target: Schema.optional(Schema.Unknown),
  reason: Schema.optional(Schema.String),
  mergeAction: Schema.optional(Schema.Literals(["begin", "done", "abort"])),
});
export type SwarmMcpInput = typeof SwarmMcpInput.Type;

export const SwarmWake = Schema.Struct({
  memberName: Schema.String,
  delivery: Schema.Literals(["started", "queued", "steered", "restarted"]),
});
export type SwarmWake = typeof SwarmWake.Type;

export const SwarmMcpResult = Schema.Struct({
  action: SwarmMcpAction,
  summary: Schema.String,
  swarm: Schema.optional(Swarm),
  members: Schema.optional(Schema.Array(SwarmMember)),
  messages: Schema.optional(Schema.Array(SwarmMessage)),
  overview: Schema.optional(SwarmOverview),
  wakes: Schema.optional(Schema.Array(SwarmWake)),
  nextSeq: Schema.optional(Schema.Number),
  diff: Schema.optional(SwarmMemberDiff),
});
export type SwarmMcpResult = typeof SwarmMcpResult.Type;
