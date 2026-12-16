import {
  BotApprovalId,
  BotId,
  BotRunId,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  type Bot,
  type BotDeleteApproval,
  type BotDetail,
  type BotRun,
  type BotStreamEvent,
  type BotThreadBinding,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export const env = EnvironmentId.make("bot-test");
export const now = DateTime.makeUnsafe("2026-10-01T12:00:00Z");
export const secretary: Bot = {
  id: BotId.make("bot-secretary"),
  name: "Office secretary",
  slug: "office-secretary",
  role: "secretary",
  enabled: true,
  description: "",
  boundProjectId: null,
  providerInstanceId: ProviderInstanceId.make("devReplay"),
  model: "showcase",
  options: [],
  runtimeMode: "approval-required",
  interactionMode: "default",
  mcpServers: [],
  exclusiveMcpServers: [],
  homeThreadId: ThreadId.make("secretary-home"),
  createdBy: "user",
  createdAt: now,
  updatedAt: now,
};
export const specialist: Bot = {
  ...secretary,
  id: BotId.make("bot-specialist"),
  name: "Notebook expert",
  slug: "notebook-expert",
  role: "specialist",
  homeThreadId: ThreadId.make("specialist-home"),
};
export const binding: BotThreadBinding = {
  threadId: specialist.homeThreadId!,
  botId: specialist.id,
  callerTrust: "owner_direct",
  bindingKind: "home",
  callerThreadId: null,
  callerBotId: null,
  runId: null,
  createdAt: now,
};
export const run: BotRun = {
  id: BotRunId.make("bot-run"),
  botId: specialist.id,
  threadId: ThreadId.make("execution-thread"),
  callerKind: "secretary",
  callerThreadId: secretary.homeThreadId,
  callerBotId: secretary.id,
  task: "Read the notebook",
  status: "queued",
  resultPreview: null,
  error: null,
  createdAt: now,
  startedAt: null,
  finishedAt: null,
};
export const approval: BotDeleteApproval = {
  id: BotApprovalId.make("delete-1"),
  targetBotId: specialist.id,
  requestedByBotId: secretary.id,
  reason: "Fixture reason",
  status: "pending",
  createdAt: now,
  resolvedAt: null,
};
export function detail(bot: Bot, pendingApprovalCount = 0): BotDetail {
  return {
    kind: "bot",
    bot,
    bindings: [],
    activeRunCount: 0,
    pendingApprovalCount,
    memoryRevisions: { soul: "a", core_memory: "a", learnings: "a" },
    deleteImpact: {
      botId: bot.id,
      threadCount: 1,
      runCount: 0,
      memoryBytes: 12,
      memoryFiles: 1,
      homeThreadId: bot.homeThreadId,
    },
  };
}
export const snapshot: Extract<BotStreamEvent, { type: "snapshot" }> = {
  type: "snapshot",
  revision: 1,
  snapshot: {
    revision: 1,
    bots: [secretary, specialist].map((bot) => ({
      bot,
      activeRunCount: 0,
      pendingApprovalCount: 0,
    })),
    bindings: [binding],
    runs: [run],
    deleteApprovals: [approval],
  },
};
