import { RegistryContext, useAtomValue, useAtomRefresh } from "@effect/atom-react";
import {
  SWARM_WS_METHODS,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { useMessages } from "gt-react";
import { environmentPresentations } from "~/state/presentation";
import { useEnvironmentQuery } from "~/state/query";
import { environmentSession, sessionHasScope } from "~/state/session";

import * as DateTime from "effect/DateTime";
import { preferSwarm, usePreferredSwarm } from "./viewState";
import {
  currentSwarm,
  swarmList,
  markUnsupported,
  swarmSession,
  swarmCapabilities,
  unsupportedSwarm,
} from "./state";

export function useSwarmList(threadRef: ScopedThreadRef) {
  const atom = swarmList({
    environmentId: threadRef.environmentId,
    input: { parentThreadId: threadRef.threadId },
  });
  const query = useEnvironmentQuery(atom, useMessages());
  const cause = useAtomValue(atom, (result) =>
    result._tag === "Failure" ? result.cause : undefined,
  );
  const registry = useContext(RegistryContext);
  const { environmentId } = threadRef;
  const session = useAtomValue(swarmSession(environmentId));
  const preferred = usePreferredSwarm(threadRef);
  const listed = currentSwarm(query.data ?? [], threadRef.threadId);
  const confirmed =
    preferred &&
    (query.data?.some((item) => item.id === preferred.id) ||
      (listed &&
        (listed.status === "active" || listed.status === "paused") &&
        DateTime.toEpochMillis(listed.updatedAt) > DateTime.toEpochMillis(preferred.updatedAt)));
  const unavailable = unsupportedSwarm(cause, SWARM_WS_METHODS.list);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconcile server results with the shared thread selection and session capabilities
  useLayoutEffect(() => {
    if (unavailable) markUnsupported(registry, environmentId, session, "subscribeUnsupported");
    if (confirmed) preferSwarm(threadRef, undefined, registry);
  }, [registry, environmentId, session, unavailable, confirmed, threadRef]);
  return {
    query,
    cause,
    current: unavailable ? undefined : preferred && !confirmed ? preferred : listed,
    unavailable,
  };
}

export function useSwarmOnline(environmentId: EnvironmentId) {
  return useAtomValue(environmentPresentations.connectionPhaseAtom(environmentId)) === "connected";
}

export function useSwarmWriteGuard(environmentId: EnvironmentId) {
  const registry = useContext(RegistryContext);
  return (permission: Atom.Atom<boolean>) => {
    if (registry.get(environmentPresentations.connectionPhaseAtom(environmentId)) !== "connected")
      return false;
    const session = registry.get(environmentSession.sessionStateAtom(environmentId));
    return (
      !registry.get(swarmCapabilities(environmentId)).subscribeUnsupported &&
      sessionHasScope(session, AuthOrchestrationReadScope) &&
      sessionHasScope(session, AuthOrchestrationOperateScope) &&
      registry.get(permission)
    );
  };
}

export function useSwarmRefresh(threadRef: ScopedThreadRef) {
  return useAtomRefresh(
    swarmList({
      environmentId: threadRef.environmentId,
      input: { parentThreadId: threadRef.threadId },
    }),
  );
}

export function useSwarmOperationLock() {
  const operation = useRef(false);
  return {
    acquire() {
      if (operation.current) return false;
      operation.current = true;
      return true;
    },
    release() {
      operation.current = false;
    },
  };
}

export function useFreshSwarmSnapshot(online: boolean, token: object | null) {
  const [stale, setStale] = useState<object | null>(null);
  if (!online && token !== stale) setStale(token);
  return online && token !== null && token !== stale;
}
