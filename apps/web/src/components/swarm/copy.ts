import {
  SWARM_WS_METHODS,
  type SwarmFailureCode,
  type SwarmMember,
  type SwarmMessage,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import { swarmFailureCode, unsupportedSwarm } from "./state";
import * as Cause from "effect/Cause";

export const readCopy = {
  loading: msg("Loading Swarm…"),
  denied: msg("You cannot view this Swarm."),
  readOnly: msg("You have read-only access."),
  old: msg("Update the server to use this version of Swarm."),
  noAdd: msg("This server cannot add members from the panel yet."),
  offline: msg("Disconnected. Showing the last synced data."),
  failed: msg("Could not load Swarm."),
  uncertain: msg("The outcome is unknown. Refresh to check."),
  refresh: msg("Refresh"),
  retry: msg("Retry"),
  cancel: msg("Cancel"),
  unknown: msg("Unknown"),
  busy: msg("Working…"),
  required: msg("This field is required."),
  limit: msg("The member limit was reached."),
  initialize: msg("Initialize Swarm"),
};

export const statusCopy = {
  active: msg("Active"),
  paused: msg("Paused"),
  stopped: msg("Stopped"),
  completed: msg("Completed"),
};

export const haltCopy = {
  budget_turns: msg("Turn budget exhausted. Resuming adds no turns."),
  budget_pair: msg("The back-and-forth mention limit was reached."),
  emergency_stop: msg("Emergency stop activated. Pending deliveries were canceled."),
  coordinator: msg("Paused by the coordinator."),
  user: msg("Paused by the user."),
};

export const workspaceCopy = {
  inherit: msg("Shared workspace"),
  worktree: msg("Separate worktree"),
};

export const failureCopy = {
  invalid_request: msg("Check your input."),
  not_found: msg("Target not found. Refresh the panel."),
  not_coordinator: msg("Only the coordinator can do this."),
  not_member: msg("You are not a member of this Swarm."),
  forbidden_model: msg("This model cannot be used for this role."),
  invalid_options: msg("Invalid model options."),
  name_taken: msg("This name is taken."),
  budget_exhausted: msg("Budget exhausted."),
  swarm_halted: msg("Swarm is paused or finished."),
  member_busy: msg("The member is busy."),
  member_unmerged: msg("Review worktree changes before forcing termination."),
  not_available: msg("This action is unavailable."),
} satisfies Record<SwarmFailureCode, string>;

export const modelCopy = {
  pick: msg("Choose a model"),
  empty: msg("No compatible models available"),
  busy: msg("The member is working. Wait until it is idle before switching models."),
};

export const mergeCopy = {
  begin: msg("Start merge"),
  done: msg("Confirm merged"),
  abort: msg("Cancel merge"),
  busy: msg("The member cannot merge right now. Refresh its status and try again."),
  merging: msg("Merging"),
  merged: msg("Merged"),
};

export function failureMessage(cause: Cause.Cause<unknown>, method?: string) {
  if (unsupportedSwarm(cause, SWARM_WS_METHODS.add)) return readCopy.noAdd;
  const code = swarmFailureCode(Cause.squash(cause));
  if (code === "member_busy") {
    if (method === SWARM_WS_METHODS.model) return modelCopy.busy;
    if (method === SWARM_WS_METHODS.merge) return mergeCopy.busy;
  }
  return code === undefined ? msg("The action failed. Try again.") : failureCopy[code];
}

export function orderedMembers(members: readonly SwarmMember[]) {
  return members.toSorted(
    (left, right) => Number(left.status === "killed") - Number(right.status === "killed"),
  );
}

export function memberIndex(members: readonly SwarmMember[]) {
  return {
    byId: new Map(members.map((member) => [member.id, member])),
    byName: new Map(members.map((member) => [member.name, member])),
  };
}

export function messageSender(message: SwarmMessage, members: ReturnType<typeof memberIndex>) {
  const name = message.sender;
  if (message.memberId !== null) {
    return { kind: "member", member: members.byId.get(message.memberId), name } as const;
  }
  if (name === "user" || name === "system") return { kind: name, name } as const;
  if (name === "coordinator" || name.startsWith("coordinator-"))
    return { kind: "coordinator", name } as const;
  return { kind: "member", member: members.byName.get(name), name } as const;
}

export function isCoordinatorMessage(message: SwarmMessage) {
  return (
    message.memberId === null &&
    (message.sender === "coordinator" || message.sender.startsWith("coordinator-"))
  );
}
