import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { RegistryContext } from "@effect/atom-react";
import { useContext } from "react";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import { AuthOrchestrationReadScope, type EnvironmentId, type Swarm } from "@t3tools/contracts";
import { environmentCatalog } from "~/connection/catalog";
import { environmentSession } from "~/state/session";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import type { ScopedThreadRef, SwarmId, SwarmMember, SwarmMessageKind } from "@t3tools/contracts";
import { create } from "zustand";

import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";

export type Section = "overview" | "board" | "roster" | "graph";
interface BoardPosition {
  readonly id: string;
  readonly offset: number;
}

interface SwarmViewState {
  readonly section: Section;
  readonly left: "overview" | "roster";
  readonly draft: string;
  readonly sender: string;
  readonly kind: SwarmMessageKind | "";
  readonly mirrored: boolean;
  readonly boardQuery: string;
  readonly boardFilterRevision: number;
  readonly memberQuery: string;
  readonly expandedMemberId: SwarmMember["id"] | null;
}

const EMPTY: SwarmViewState = {
  section: "overview",
  left: "overview",
  draft: "",
  sender: "",
  kind: "",
  mirrored: false,
  boardQuery: "",
  boardFilterRevision: 0,
  memberQuery: "",
  expandedMemberId: null,
};
const useViews = create<ReadonlyMap<string, SwarmViewState>>(() => new Map());
const boardPositions = new Map<string, BoardPosition>();
export const swarmViewKey = (threadRef: ScopedThreadRef, swarmId: SwarmId) =>
  JSON.stringify([scopedThreadKey(threadRef), swarmId]);
const threadKeyOf = (key: string) => (JSON.parse(key) as [string, string])[0];

export function useSwarmViewState<K extends keyof SwarmViewState>(key: string, field: K) {
  return useViews((views) => (views.get(key) ?? EMPTY)[field]);
}

const usePreferred = create<ReadonlyMap<string, Swarm>>(() => new Map());
const watchers = new Map<EnvironmentId, () => void>();

function watch(ref: ScopedThreadRef, registry = appAtomRegistry) {
  const id = ref.environmentId;
  if (
    !selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).surfaces.some(
      (surface) => surface.kind === "swarm",
    )
  )
    return false;
  if (watchers.has(id)) return true;
  const session = environmentSession.sessionStateAtom(id);
  const catalog = environmentCatalog.catalogValueAtom;
  const denied = () => {
    const state = registry.get(catalog);
    return (
      (state.isReady && !state.entries.has(id)) ||
      sessionDeniesScope(registry.get(session), AuthOrchestrationReadScope)
    );
  };
  if (denied()) return false;
  const check = () => {
    if (denied()) dropSwarmViews((key) => parseScopedThreadKey(key)?.environmentId === id);
  };
  const stopSession = registry.subscribe(session, check);
  const stopCatalog = registry.subscribe(catalog, check);
  watchers.set(id, () => {
    stopSession();
    stopCatalog();
  });
  return true;
}

function releaseUnused() {
  const used = new Set<EnvironmentId>();
  function add(key: string) {
    const ref = parseScopedThreadKey(key);
    if (ref) used.add(ref.environmentId);
  }
  for (const key of useViews.getState().keys()) add(threadKeyOf(key));
  for (const key of boardPositions.keys()) add(threadKeyOf(key));
  for (const key of usePreferred.getState().keys()) add(key);
  for (const [id, stop] of watchers) {
    if (used.has(id)) continue;
    stop();
    watchers.delete(id);
  }
}

export function usePreferredSwarm(ref: ScopedThreadRef) {
  return usePreferred((values) => values.get(scopedThreadKey(ref)));
}

export function preferSwarm(
  ref: ScopedThreadRef,
  swarm: Swarm | undefined,
  registry = appAtomRegistry,
) {
  const key = scopedThreadKey(ref);
  const next = new Map(usePreferred.getState());
  if (swarm) {
    if (!watch(ref, registry)) return;
    next.set(key, swarm);
  } else if (!next.delete(key)) return;
  usePreferred.setState(next, true);
  if (!swarm) releaseUnused();
}

export function useViewActions(ref: ScopedThreadRef) {
  const registry = useContext(RegistryContext);
  return {
    updateSwarmView(key: string, update: (view: SwarmViewState) => Partial<SwarmViewState>) {
      if (!watch(ref, registry)) return;
      useViews.setState((views) => {
        const current = views.get(key) ?? EMPTY;
        return new Map(views).set(key, { ...current, ...update(current) });
      }, true);
    },
    saveBoardPosition(key: string, position: BoardPosition | undefined) {
      saveBoardPosition(key, position, registry);
    },
  };
}

export function readBoardPosition(key: string) {
  return boardPositions.get(key);
}

export function saveBoardPosition(
  key: string,
  position: BoardPosition | undefined,
  registry = appAtomRegistry,
) {
  if (position === undefined) {
    if (boardPositions.delete(key)) releaseUnused();
  } else {
    const ref = parseScopedThreadKey(threadKeyOf(key));
    if (ref && watch(ref, registry)) boardPositions.set(key, position);
  }
}

function dropSwarmViews(removeThread: (key: string) => boolean) {
  const remove = (key: string) => removeThread(threadKeyOf(key));
  const preferred = usePreferred.getState();
  if ([...preferred.keys()].some(removeThread)) {
    usePreferred.setState(new Map([...preferred].filter(([key]) => !removeThread(key))), true);
  }
  const views = useViews.getState();
  if ([...views.keys()].some(remove)) {
    useViews.setState(new Map([...views].filter(([key]) => !remove(key))), true);
  }
  for (const key of boardPositions.keys()) if (remove(key)) boardPositions.delete(key);
  releaseUnused();
}

useRightPanelStore.subscribe((state, previous) => {
  if (state.byThreadKey === previous.byThreadKey) return;
  dropSwarmViews((key) => {
    const threadRef = parseScopedThreadKey(key);
    return (
      !threadRef ||
      !selectThreadRightPanelState(state.byThreadKey, threadRef).surfaces.some(
        (surface) => surface.kind === "swarm",
      )
    );
  });
});
