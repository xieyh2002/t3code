import type { ThreadStructureTurnItem } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2ProviderTurn, ProviderThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

type SpeedSample =
  | { readonly id: string; readonly pending: true }
  | {
      readonly id: string;
      readonly pending?: false;
      readonly done: boolean;
      readonly start: number;
      readonly end: number;
      readonly tokens: number;
      readonly waits: ReadonlyArray<readonly [number, number]>;
    };

type SpeedReading = { readonly rate: string; readonly done: boolean };
type SpeedState = {
  readonly id: string;
  readonly end?: number;
  readonly reading: SpeedReading | null;
};

// The projection normalizes MCP and provider tool calls to dynamic_tool.
const toolWaitTypes: ReadonlySet<ThreadStructureTurnItem["type"]> = new Set([
  "command_execution",
  "dynamic_tool",
  "approval_request",
]);

export function speedSample(
  activeProviderThreadId: ProviderThreadId | null,
  keptTurns: ReadonlyArray<OrchestrationV2ProviderTurn>,
  rows: ReadonlyArray<{ readonly item: ThreadStructureTurnItem }>,
): SpeedSample | null {
  if (activeProviderThreadId === null) return null;
  let latest: { turn: OrchestrationV2ProviderTurn; start: number } | undefined;
  for (const turn of keptTurns) {
    if (turn.providerThreadId !== activeProviderThreadId || turn.startedAt === null) continue;
    const start = DateTime.toEpochMillis(turn.startedAt);
    if (!latest || start >= latest.start) latest = { turn, start };
  }
  if (!latest) return null;
  const { turn, start } = latest;
  const completedAt = turn.completedAt;
  if (completedAt === null && turn.nativeTurnRef?.driver !== "codex") return null;
  const usage = completedAt === null ? turn.tokenUsage : turn.turnTokenUsage;
  if (!usage && completedAt === null) return { id: turn.id, pending: true };
  const tokens = usage?.outputTokens;
  if (tokens == null || !Number.isFinite(tokens)) return null;

  const waits: [number, number][] = [];
  for (const { item } of rows) {
    if (
      item.providerTurnId === turn.id &&
      item.startedAt !== null &&
      item.completedAt !== null &&
      toolWaitTypes.has(item.type)
    ) {
      waits.push([
        DateTime.toEpochMillis(item.startedAt),
        DateTime.toEpochMillis(item.completedAt),
      ]);
    }
  }
  const done = completedAt !== null;
  const end = done
    ? DateTime.toEpochMillis(completedAt)
    : Date.parse(turn.tokenUsage?.updatedAt ?? "");
  return { id: turn.id, done, start, end, tokens, waits };
}

export function advanceSpeedMeter(
  previous: SpeedState | null,
  sample: SpeedSample | null,
): SpeedState | null {
  if (sample === null) return null;
  const { id } = sample;
  const current = previous?.id === id ? previous : null;
  if (sample.pending) return { id, reading: null };
  const { done, start, end, tokens, waits } = sample;
  if (!done && current?.end === end) return current;
  if (!done && current === null) return { id, end, reading: null };

  const from = done ? start : (current?.end ?? start);
  if (!(end > from) || !Number.isFinite(tokens) || tokens <= 0) {
    return { id, end: current?.end ?? start, reading: null };
  }
  let cursor = from;
  let duration = 0;
  for (const [waitStart, waitEnd] of waits.toSorted(([a], [b]) => a - b)) {
    if (!(waitEnd > waitStart && waitEnd > cursor && waitStart < end)) continue;
    duration += Math.max(0, waitStart - cursor);
    cursor = Math.min(end, waitEnd);
  }
  duration += end - cursor;
  const reading = duration < 250 ? null : { rate: ((tokens * 1_000) / duration).toFixed(1), done };
  return { id, end, reading };
}
