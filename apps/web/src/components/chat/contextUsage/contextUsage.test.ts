import {
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  TurnItemId,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { makeThreadProjectionFixture } from "../../../test-fixtures";
import { contextMeter } from "./contextMeter";
import { advanceSpeedMeter, speedSample } from "./speedMeter";
import { deriveContextUsageSample } from "./useContextUsageSample";

const activeId = ProviderThreadId.make("active");
const nodeId = NodeId.make("root");
const at = (ms: number) => DateTime.makeUnsafe(ms);

function providerTurn(
  overrides: Partial<OrchestrationV2ProviderTurn> = {},
): OrchestrationV2ProviderTurn {
  return {
    id: ProviderTurnId.make("turn"),
    providerThreadId: activeId,
    nodeId,
    runAttemptId: null,
    nativeTurnRef: {
      driver: ProviderDriverKind.make("codex"),
      nativeId: "native-turn",
      strength: "strong",
    },
    ordinal: 1,
    status: "running",
    startedAt: at(0),
    completedAt: null,
    ...overrides,
  };
}

function projectionWithActiveTurns(providerTurns: readonly OrchestrationV2ProviderTurn[]) {
  const projection = makeThreadProjectionFixture();
  const providerThread: OrchestrationV2ProviderThread = {
    id: activeId,
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: projection.thread.providerInstanceId,
    providerSessionId: null,
    appThreadId: projection.thread.id,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "active",
    firstRunOrdinal: 1,
    lastRunOrdinal: 1,
    handoffIds: [],
    forkedFrom: null,
    createdAt: at(0),
    updatedAt: at(0),
  };
  return {
    ...projection,
    thread: { ...projection.thread, activeProviderThreadId: activeId },
    providerThreads: [providerThread],
    providerTurns,
  };
}

it("handles missing usage, token fallback, explicit percentages and clamping", () => {
  expect(contextMeter(null).percent).toBeNull();
  expect(contextMeter({ usedTokens: 33, maxTokens: 0 }).percent).toBeNull();
  expect(contextMeter({ usedTokens: 33, maxTokens: 100 }).percent).toBe(33);
  expect(contextMeter({ usedTokens: 33, maxTokens: 100, usedPercentage: 40 }).percent).toBe(40);
  expect(contextMeter({ usedPercentage: 112 }).percent).toBe(100);
  expect(contextMeter({ usedPercentage: -1 }).percent).toBe(0);
});

it("uses the current projection and clears usage when switching to an empty conversation", () => {
  const projection = projectionWithActiveTurns([
    providerTurn({
      tokenUsage: {
        usedTokens: 36_504,
        maxTokens: 258_400,
        updatedAt: DateTime.formatIso(at(1_000)),
      },
    }),
  ]);
  const populated = deriveContextUsageSample(projection, []);
  expect(contextMeter(populated?.context ?? null).percent?.toFixed(1)).toBe("14.1");
  expect(deriveContextUsageSample(makeThreadProjectionFixture(), [])?.context).toBeNull();
  expect(deriveContextUsageSample(null, [])).toBeNull();
});

it("ignores other provider threads and rolled-back attempts in the bound conversation", () => {
  const runId = RunId.make("rolled-back");
  const attemptId = RunAttemptId.make("discarded");
  const usage = { maxTokens: 100, updatedAt: DateTime.formatIso(at(2_000)) };
  const projection = projectionWithActiveTurns([
    providerTurn({
      providerThreadId: ProviderThreadId.make("retired"),
      tokenUsage: { ...usage, usedTokens: 99 },
    }),
    providerTurn({ runAttemptId: attemptId, tokenUsage: { ...usage, usedTokens: 80 } }),
    providerTurn({ tokenUsage: { ...usage, usedTokens: 36 } }),
  ]);
  const bound = {
    ...projection,
    runs: [
      {
        id: runId,
        threadId: projection.thread.id,
        ordinal: 1,
        providerInstanceId: projection.thread.providerInstanceId,
        modelSelection: projection.thread.modelSelection,
        providerThreadId: activeId,
        userMessageId: MessageId.make("prompt"),
        rootNodeId: nodeId,
        activeAttemptId: attemptId,
        status: "rolled_back",
        requestedAt: at(0),
        startedAt: at(0),
        completedAt: at(1_000),
        checkpointId: null,
        contextHandoffId: null,
      },
    ],
    attempts: [
      {
        id: attemptId,
        runId,
        attemptOrdinal: 1,
        rootNodeId: nodeId,
        providerInstanceId: projection.thread.providerInstanceId,
        providerThreadId: activeId,
        providerTurnId: null,
        reason: "initial",
        status: "completed",
        startedAt: at(0),
        completedAt: at(1_000),
      },
    ],
  } as const;
  const selected = deriveContextUsageSample(bound, []);
  expect(selected?.context?.usedTokens).toBe(36);
  const cleared = deriveContextUsageSample(
    { ...bound, thread: { ...bound.thread, activeProviderThreadId: null } },
    [],
    selected?.speed,
  );
  expect(cleared?.context).toBeNull();
  expect(cleared?.speed).toBeNull();
});

it("deduplicates segments, resets on turn changes and merges overlapping waits", () => {
  const sample = { id: "a", start: 0, end: 2_000, tokens: 100, waits: [], done: false };
  const pending = advanceSpeedMeter(null, { id: "a", pending: true });
  expect(pending?.reading).toBeNull();
  const first = advanceSpeedMeter(pending, sample);
  expect(first?.reading?.rate).toBe("50.0");
  expect(advanceSpeedMeter(first, sample)).toBe(first);
  const next = advanceSpeedMeter(first, { ...sample, end: 3_000, tokens: 60 });
  expect(next?.reading?.rate).toBe("60.0");
  expect(advanceSpeedMeter(next, { ...sample, end: 3_249 })?.reading).toBeNull();
  const done = advanceSpeedMeter(next, {
    ...sample,
    done: true,
    end: 6_000,
    tokens: 160,
    waits: [
      [3_000, 5_000],
      [2_000, 4_000],
    ],
  });
  expect(done?.reading).toEqual({ rate: "53.3", done: true });
  expect(advanceSpeedMeter(done, { ...sample, id: "b" })?.reading).toBeNull();
  expect(advanceSpeedMeter(done, null)).toBeNull();
});

it("waits for non-Codex turns to finish and uses the whole-turn output count", () => {
  const turn = providerTurn({
    nativeTurnRef: {
      driver: ProviderDriverKind.make("claudeAgent"),
      nativeId: "native-turn",
      strength: "strong",
    },
    tokenUsage: { usedTokens: 500, outputTokens: 10, updatedAt: DateTime.formatIso(at(1_000)) },
  });
  const retired = {
    ...turn,
    providerThreadId: ProviderThreadId.make("retired"),
    startedAt: at(3_000),
  };
  expect(speedSample(activeId, [turn, retired], [])).toBeNull();
  const done = providerTurn({
    ...turn,
    status: "completed",
    completedAt: at(4_000),
    turnTokenUsage: {
      usageScope: "main_agent",
      usageStatus: "complete",
      hasSubagents: false,
      inputTokens: 400,
      outputTokens: 90,
    },
  });
  const sample = speedSample(
    activeId,
    [done, retired],
    [
      {
        item: {
          type: "command_execution",
          input: "example",
          id: TurnItemId.make("tool"),
          threadId: makeThreadProjectionFixture().thread.id,
          runId: null,
          nodeId,
          providerThreadId: activeId,
          providerTurnId: turn.id,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: null,
          startedAt: at(1_000),
          completedAt: at(2_000),
          updatedAt: at(2_000),
        },
      },
    ],
  );
  expect(advanceSpeedMeter(null, sample)?.reading).toEqual({ rate: "30.0", done: true });
});
