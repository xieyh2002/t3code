import {
  EnvironmentId,
  ProjectId,
  CrewId,
  CrewMemberId,
  CrewMessageId,
  ThreadId,
  ProviderInstanceId,
  type CrewMember,
  type CrewSnapshot,
  type CrewMessage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export const threadRef = {
  environmentId: EnvironmentId.make("crew-env"),
  threadId: ThreadId.make("crew-parent"),
};
const time = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
export const crewId = CrewId.make("crew-1");
export const member: CrewMember = {
  id: CrewMemberId.make("member-1"),
  crewId,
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

export const snapshot: CrewSnapshot = {
  crew: {
    id: crewId,
    parentThreadId: threadRef.threadId,
    projectId: ProjectId.make("crew-project"),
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

export function message(seq: number, body = `Message ${seq}`): CrewMessage {
  return {
    id: CrewMessageId.make(`message-${seq}`),
    crewId,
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
