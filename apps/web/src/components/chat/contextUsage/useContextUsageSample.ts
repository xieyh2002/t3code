import { useAtomValue } from "@effect/atom-react";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type {
  ThreadStructure,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { environmentThreadDetails } from "../../../state/threads";
import { advanceSpeedMeter, speedSample } from "./speedMeter";

export function deriveContextUsageSample(
  projection: ThreadStructure | null,
  rows: ReadonlyArray<ThreadStructureVisibleTurnItem>,
  previousSpeed: ReturnType<typeof advanceSpeedMeter> = null,
) {
  if (projection === null) return null;
  const activeId = projection.thread.activeProviderThreadId;
  if (!activeId) return { context: null, speed: null };
  const providerThread = projection.providerThreads.find((thread) => thread.id === activeId);
  const kept = keptProviderTurns(projection);
  return {
    context: deriveLatestContextWindowSnapshot(
      rows,
      latestProviderTurnTokenUsage(kept, projection, providerThread),
      providerThread,
    ),
    speed: advanceSpeedMeter(previousSpeed, speedSample(activeId, kept, rows)),
  };
}

type ContextUsageSample = ReturnType<typeof deriveContextUsageSample>;

const emptySampleAtom = Atom.make<ContextUsageSample>(null);
const contextUsageAtom = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  const projectionAtom = environmentThreadDetails.quietThreadAtom(ref);
  const rowsAtom = environmentThreadDetails.quietVisibleTurnItemsAtom(ref);
  return Atom.make((get): ContextUsageSample =>
    deriveContextUsageSample(
      get(projectionAtom)?.projection ?? null,
      get(rowsAtom),
      Option.getOrNull(get.self<ContextUsageSample>())?.speed,
    ),
  );
});

export function useContextUsageSample(ref: ScopedThreadRef | null) {
  return useAtomValue(ref === null ? emptySampleAtom : contextUsageAtom(threadKey(ref)));
}
