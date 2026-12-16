import {
  BOT_AVATAR_DEFAULT,
  BotApprovalId,
  BotId,
  BotRunId,
  EnvironmentId,
  ProviderInstanceId,
  ProjectId,
  ThreadId,
  type Bot,
  type BotDeleteApproval,
  type BotDetail,
  type BotRun,
  type BotStreamEvent,
  type BotThreadBinding,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";

export const env = EnvironmentId.make("bot-test");
export const now = DateTime.makeUnsafe("2026-10-01T12:00:00Z");
export const secretary: Bot = {
  id: BotId.make("bot-secretary"),
  name: "Office secretary",
  slug: "office-secretary",
  role: "secretary",
  enabled: true,
  avatar: BOT_AVATAR_DEFAULT,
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

const stamp = DateTime.formatIso(now);
export function threadShell(
  id: ThreadId,
  patch: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: env,
    id,
    projectId: ProjectId.make("fixture-project"),
    title: id,
    providerInstanceId: specialist.providerInstanceId,
    modelSelection: {
      instanceId: specialist.providerInstanceId,
      model: specialist.model,
      options: [],
    },
    runtimeMode: specialist.runtimeMode,
    interactionMode: specialist.interactionMode,
    branch: null,
    worktreePath: null,
    lineage: { parentThreadId: null, rootThreadId: id, relationshipToParent: null },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    handoff: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: stamp,
    updatedAt: stamp,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {} as EnvironmentThreadShell["source"],
    ...patch,
  };
}

export const projectTask: BotThreadBinding = {
  ...binding,
  threadId: run.threadId,
  bindingKind: "project_task",
  callerTrust: "delegated",
  runId: run.id,
  callerThreadId: ThreadId.make("ordinary"),
};
