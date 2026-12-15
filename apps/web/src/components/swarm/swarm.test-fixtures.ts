import {
  EnvironmentId,
  ProjectId,
  SwarmId,
  SwarmMemberId,
  SwarmMessageId,
  ThreadId,
  ProviderInstanceId,
  type SwarmMember,
  type SwarmSnapshot,
  type SwarmMessage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export const threadRef = {
  environmentId: EnvironmentId.make("swarm-env"),
  threadId: ThreadId.make("swarm-parent"),
};
const time = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
export const swarmId = SwarmId.make("swarm-1");
export const member: SwarmMember = {
  id: SwarmMemberId.make("member-1"),
  swarmId,
  name: "builder",
  role: "implementation",
  preset: "frontend",
  providerInstanceId: ProviderInstanceId.make("codex"),
  model: "gpt-6.2-sol",
  options: [{ id: "serviceTier", value: "priority" }],
  workspace: "worktree",
  worktreePath: "/tmp/safe-worktree",
  childThreadId: null,
  status: "working",
  createdBy: "user",
  turnsUsed: 0,
  lastActiveAt: time,
};

export const snapshot: SwarmSnapshot = {
  swarm: {
    id: swarmId,
    parentThreadId: threadRef.threadId,
    projectId: ProjectId.make("swarm-project"),
    title: "Plan the release",
    status: "active",
    budget: { maxTurns: 40, maxMembers: 12, pairPingPong: 3 },
    totalTurnsUsed: 0,
    haltedReason: null,
    createdAt: time,
    updatedAt: time,
  },
  overview: {
    revision: 1,
    goalMarkdown: "Complete the release checklist",
    groups: [],
    timeline: [],
    updatedAt: time,
  },
  members: [member],
  messages: [],
  nextSeq: 1,
};

export function message(seq: number, body = `Message ${seq}`): SwarmMessage {
  return {
    id: SwarmMessageId.make(`message-${seq}`),
    swarmId,
    seq,
    sender: "user",
    memberId: null,
    mentions: [],
    body,
    kind: "chat",
    autoMirrored: false,
    createdAt: time,
  };
}
