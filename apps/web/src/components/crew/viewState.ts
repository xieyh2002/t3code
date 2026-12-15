import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { RegistryContext } from "@effect/atom-react";
import { useContext } from "react";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import { AuthOrchestrationReadScope, type EnvironmentId, type Crew } from "@t3tools/contracts";
import { environmentCatalog } from "~/connection/catalog";
import { environmentSession } from "~/state/session";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import type { ScopedThreadRef, CrewId, CrewMember, CrewMessageKind } from "@t3tools/contracts";
import { create } from "zustand";

import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";

export type Section = "overview" | "board" | "roster" | "graph";
interface BoardPosition {
  readonly id: string;
  readonly offset: number;
}

interface CrewViewState {
  readonly section: Section;
  readonly left: "overview" | "roster";
  readonly draft: string;
  readonly sender: string;
  readonly kind: CrewMessageKind | "";
  readonly mirrored: boolean;
  readonly boardQuery: string;
  readonly boardFilterRevision: number;
  readonly memberQuery: string;
  readonly expandedMemberId: CrewMember["id"] | null;
}

const EMPTY: CrewViewState = {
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
const useViews = create<ReadonlyMap<string, CrewViewState>>(() => new Map());
const boardPositions = new Map<string, BoardPosition>();
export const crewViewKey = (threadRef: ScopedThreadRef, crewId: CrewId) =>
  JSON.stringify([scopedThreadKey(threadRef), crewId]);
const threadKeyOf = (key: string) => (JSON.parse(key) as [string, string])[0];

export function useCrewViewState<K extends keyof CrewViewState>(key: string, field: K) {
  return useViews((views) => (views.get(key) ?? EMPTY)[field]);
}

const usePreferred = create<ReadonlyMap<string, Crew>>(() => new Map());
const watchers = new Map<EnvironmentId, () => void>();

function watch(ref: ScopedThreadRef, registry = appAtomRegistry) {
  const id = ref.environmentId;
  if (
    !selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).surfaces.some(
      (surface) => surface.kind === "crew",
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
    if (denied()) dropCrewViews((key) => parseScopedThreadKey(key)?.environmentId === id);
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

export function usePreferredCrew(ref: ScopedThreadRef) {
  return usePreferred((values) => values.get(scopedThreadKey(ref)));
}

export function preferCrew(
  ref: ScopedThreadRef,
  crew: Crew | undefined,
  registry = appAtomRegistry,
) {
  const key = scopedThreadKey(ref);
  const next = new Map(usePreferred.getState());
  if (crew) {
    if (!watch(ref, registry)) return;
    next.set(key, crew);
  } else if (!next.delete(key)) return;
  usePreferred.setState(next, true);
  if (!crew) releaseUnused();
}

export function useViewActions(ref: ScopedThreadRef) {
  const registry = useContext(RegistryContext);
  return {
    updateCrewView(key: string, update: (view: CrewViewState) => Partial<CrewViewState>) {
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

function dropCrewViews(removeThread: (key: string) => boolean) {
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
  dropCrewViews((key) => {
    const threadRef = parseScopedThreadKey(key);
    return (
      !threadRef ||
      !selectThreadRightPanelState(state.byThreadKey, threadRef).surfaces.some(
        (surface) => surface.kind === "crew",
      )
    );
  });
});
