import {
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ScopedThreadRef,
  type Swarm,
  SwarmFailure,
  type SwarmId,
  type SwarmMessage,
  type SwarmSnapshot,
  type SwarmStreamEvent,
  SWARM_WS_METHODS,
  type SWARM_WS_RPCS,
} from "@t3tools/contracts";
import {
  awaitAtomResult,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  isRpcClientError,
  subscribeDynamicWithSession,
  type RpcSession,
} from "@t3tools/client-runtime/rpc";
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { environmentSession } from "~/state/session";
import { environmentCatalog } from "~/connection/catalog";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import * as Ref from "effect/Ref";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import type * as Rpc from "effect/rpc/Rpc";

import { connectionAtomRuntime } from "~/connection/runtime";

const MAX_MESSAGES = 500;
const options = { idleTtlMs: 0, staleTimeMs: 0 };
export const swarmList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "environment-data:swarm:list",
  tag: SWARM_WS_METHODS.list,
  refreshTrigger: ({ environmentId }) => swarmSession(environmentId),
});
export const swarmGet = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "environment-data:swarm:get",
  tag: SWARM_WS_METHODS.get,
});

export const swarmCreate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:create",
  tag: SWARM_WS_METHODS.create,
});
export const swarmOverview = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:overview",
  tag: SWARM_WS_METHODS.overview,
});
export const swarmAdd = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:add",
  tag: SWARM_WS_METHODS.add,
});
export const swarmModel = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:model",
  tag: SWARM_WS_METHODS.model,
});
export const swarmMerge = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:merge",
  tag: SWARM_WS_METHODS.merge,
});
const receipts = Atom.family((_key: string) =>
  Atom.make<readonly SwarmMessage[]>([]).pipe(Atom.setIdleTTL(0)),
);
const receiptKey = (environmentId: EnvironmentId, swarmId: string) =>
  JSON.stringify([environmentId, swarmId]);

function recordMessage(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  message: SwarmMessage,
) {
  return Effect.sync(() => {
    const atom = receipts(receiptKey(environmentId, message.swarmId));
    registry.update(atom, (messages) => [...messages.slice(-49), message]);
  });
}

export const swarmPost = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:post",
  tag: SWARM_WS_METHODS.post,
  onSuccess: ({ environmentId }, registry, { message }) =>
    recordMessage(registry, environmentId, message),
});
export const swarmDispatch = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:dispatch",
  tag: SWARM_WS_METHODS.dispatch,
  onSuccess: ({ environmentId }, registry, { message }) =>
    recordMessage(registry, environmentId, message),
});
export const swarmStop = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:stop",
  tag: SWARM_WS_METHODS.stop,
});
export const swarmKill = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:swarm:kill",
  tag: SWARM_WS_METHODS.kill,
});

interface LiveState {
  readonly snapshot: SwarmSnapshot | null;
  readonly defected: boolean;
  readonly desynced: boolean;
  readonly repairing?: boolean;
  readonly replayThrough: number;
  readonly snapshotToken: object | null;
}

export const awaitingSnapshot: LiveState = {
  snapshot: null,
  defected: false,
  desynced: false,
  replayThrough: 0,
  snapshotToken: null,
};

const isSwarmFailure = Schema.is(SwarmFailure);
export const swarmFailureCode = (error: unknown) =>
  isSwarmFailure(error) ? error.code : undefined;

export function unsupportedSwarm(cause: Cause.Cause<unknown> | undefined, method: string) {
  if (cause === undefined) return false;
  return cause.reasons.some((reason) => {
    const error = Cause.isDieReason(reason)
      ? reason.defect
      : Cause.isFailReason(reason)
        ? reason.error
        : null;
    const matches = (value: unknown) => {
      if (
        (method === SWARM_WS_METHODS.list || method === SWARM_WS_METHODS.subscribe) &&
        Schema.isSchemaError(value)
      )
        return true;
      const detail = value instanceof Error ? value.message : String(value);
      return detail.includes(`Unknown request tag: ${method}`);
    };
    return (
      matches(error) ||
      (isRpcClientError(error) &&
        error.reason._tag === "RpcClientDefect" &&
        matches(error.reason.cause))
    );
  });
}

export function currentSwarm(
  swarms: readonly Swarm[],
  parentThreadId: ScopedThreadRef["threadId"],
) {
  let current: Swarm | undefined;
  for (const swarm of swarms) {
    if (swarm.parentThreadId !== parentThreadId) continue;
    const live = swarm.status === "active" || swarm.status === "paused";
    const currentLive = current?.status === "active" || current?.status === "paused";
    if (
      current === undefined ||
      (live && !currentLive) ||
      (live === currentLive &&
        DateTime.toEpochMillis(swarm.updatedAt) > DateTime.toEpochMillis(current.updatedAt))
    )
      current = swarm;
  }
  return current;
}

export function reduceSwarmEvent(
  state: LiveState,
  event: SwarmStreamEvent,
  threadId: ScopedThreadRef["threadId"],
  swarmId: SwarmId,
): LiveState {
  if (event.type === "snapshot") {
    const { snapshot } = event;
    if (snapshot.swarm.id !== swarmId || snapshot.swarm.parentThreadId !== threadId) return state;
    const messages = snapshot.messages
      .filter((message) => message.swarmId === swarmId)
      .toSorted((left, right) => left.seq - right.seq)
      .slice(-MAX_MESSAGES);
    return {
      snapshot: {
        ...snapshot,
        messages,
        members: snapshot.members.filter((member) => member.swarmId === swarmId),
      },
      defected: false,
      desynced: false,
      replayThrough: snapshot.nextSeq - 1,
      snapshotToken: {},
    };
  }
  const { snapshot } = state;
  if (snapshot === null || state.desynced || state.defected) return state;
  switch (event.type) {
    case "swarm.updated":
      return event.swarm.id === swarmId &&
        event.swarm.parentThreadId === threadId &&
        DateTime.toEpochMillis(event.swarm.updatedAt) >=
          DateTime.toEpochMillis(snapshot.swarm.updatedAt)
        ? { ...state, snapshot: { ...snapshot, swarm: event.swarm } }
        : state;
    case "member.updated": {
      if (event.member.swarmId !== swarmId) return state;
      const index = snapshot.members.findIndex((member) => member.id === event.member.id);
      const members =
        index < 0
          ? [...snapshot.members, event.member]
          : snapshot.members.with(index, event.member);
      return { ...state, snapshot: { ...snapshot, members } };
    }
    case "overview.updated":
      return event.swarmId === swarmId && event.overview.revision > snapshot.overview.revision
        ? { ...state, snapshot: { ...snapshot, overview: event.overview } }
        : state;
    case "message.appended": {
      const { message } = event;
      if (message.swarmId !== swarmId) return state;
      const known = snapshot.messages.find(
        (entry) => entry.id === message.id || entry.seq === message.seq,
      );
      if (known !== undefined) {
        return known.id === message.id && known.seq === message.seq
          ? state
          : { ...state, desynced: true };
      }
      if (message.seq < snapshot.nextSeq) return state;
      if (message.seq > snapshot.nextSeq) return { ...state, desynced: true };
      const messages = [...snapshot.messages.slice(-(MAX_MESSAGES - 1)), message];
      return { ...state, snapshot: { ...snapshot, messages, nextSeq: message.seq + 1 } };
    }
  }
}

type SubscribeRpc = Extract<
  (typeof SWARM_WS_RPCS)[number],
  { _tag: typeof SWARM_WS_METHODS.subscribe }
>;
type SubscriptionEvent = Rpc.SuccessChunk<SubscribeRpc>;
type SubscriptionFailure = Rpc.ErrorExit<SubscribeRpc>;

// M1 registers the stream in WsRpcGroup. The shared factory's tag whitelist still predates M1.
const subscribeSwarm = subscribeDynamicWithSession as unknown as (
  tag: typeof SWARM_WS_METHODS.subscribe,
  makeInput: (session: RpcSession) => Effect.Effect<Rpc.Payload<SubscribeRpc>>,
  options: { onDefect: (cause: Cause.Cause<unknown>) => Effect.Effect<void> },
) => Stream.Stream<
  readonly [RpcSession, SubscriptionEvent],
  SubscriptionFailure,
  EnvironmentSupervisor.EnvironmentSupervisor
>;

export const swarmTransport = { subscribeSwarm };

const supported = {
  subscribeUnsupported: false,
  addUnsupported: false,
  modelUnsupported: false,
  mergeUnsupported: false,
};
export const swarmCapabilities = Atom.family((_id: EnvironmentId) =>
  Atom.make(supported).pipe(Atom.setIdleTTL(0)),
);

export const swarmSession = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const catalog = get(environmentCatalog.catalogValueAtom);
    const auth = get(environmentSession.sessionStateAtom(id));
    const session = AsyncResult.getOrElse(auth, () => null);
    const transport = AsyncResult.getOrElse(get(environmentSession.transportSessionAtom(id)), () =>
      Option.none(),
    );
    return {
      denied: sessionDeniesScope(auth, AuthOrchestrationReadScope),
      removed: catalog.isReady && !catalog.entries.has(id),
      sessionId: session?.sessionId,
      transport: Option.getOrNull(transport),
    };
  }).pipe(
    Atom.withEquality<{
      denied: boolean;
      removed: boolean;
      sessionId: string | undefined;
      transport: object | null;
    }>(
      (a, b) =>
        a.denied === b.denied &&
        a.removed === b.removed &&
        a.sessionId === b.sessionId &&
        a.transport === b.transport,
    ),
  ),
);

export function markUnsupported(
  registry: AtomRegistry.AtomRegistry,
  id: EnvironmentId,
  session: Atom.Type<ReturnType<typeof swarmSession>>,
  field: keyof typeof supported,
) {
  const key = swarmSession(id);
  if (session.denied || session.removed || registry.get(key) !== session) return;
  const atom = swarmCapabilities(id);
  const flags = registry.get(atom);
  if (flags[field]) return;
  if (flags === supported) {
    const release = registry.mount(atom);
    const unsubscribe = registry.subscribe(key, () => {
      registry.set(atom, supported);
      unsubscribe();
      release();
    });
  }
  registry.set(atom, { ...flags, [field]: true });
}

// React can mount the next group before the previous atom finishes unsubscribing.
const threadStreams = Atom.family(
  (_thread: string) => new WeakMap<AtomRegistry.AtomRegistry, Semaphore.Semaphore>(),
);
const snapshotTransports = new WeakMap<object, RpcSession>();

const liveFamily = Atom.family((key: string) => {
  const [environmentId, threadId, swarmId] = JSON.parse(key) as [
    EnvironmentId,
    ScopedThreadRef["threadId"],
    SwarmId,
  ];
  const target = { environmentId, input: { swarmId } };
  const streams = threadStreams(JSON.stringify([environmentId, threadId]));
  const subscription = createEnvironmentSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:swarm:subscribe",
    idleTtlMs: 0,
    subscribe: (input: Rpc.Payload<SubscribeRpc>) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const registry = yield* AtomRegistry.AtomRegistry;
          const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
          let gate = streams.get(registry);
          if (!gate) {
            gate = Semaphore.makeUnsafe(1);
            streams.set(registry, gate);
          }
          yield* gate.takeScoped(1);
          const defectQueue = yield* Queue.unbounded<void>();
          const onDefect = (cause: Cause.Cause<unknown>) =>
            Effect.sync(() => {
              if (unsupportedSwarm(cause, SWARM_WS_METHODS.subscribe)) {
                markUnsupported(
                  registry,
                  environmentId,
                  registry.get(swarmSession(environmentId)),
                  "subscribeUnsupported",
                );
              } else {
                Queue.offerUnsafe(defectQueue, undefined);
              }
            });
          const stream = swarmTransport
            .subscribeSwarm(SWARM_WS_METHODS.subscribe, () => Effect.succeed(input), {
              onDefect,
            })
            .pipe(Stream.tapCause(onDefect));
          const currentSession = SubscriptionRef.get(supervisor.session).pipe(
            Effect.map(Option.getOrNull),
          );
          const stateRef = yield* Ref.make(awaitingSnapshot);
          const reduced = stream.pipe(
            Stream.merge(
              Stream.fromQueue(defectQueue).pipe(Stream.map(() => ({ _tag: "defect" }) as const)),
            ),
            Stream.flatMap((frame) =>
              Stream.unwrap(
                Effect.gen(function* () {
                  const state = yield* Ref.get(stateRef);
                  if ("_tag" in frame) {
                    return Stream.make({ ...state, defected: true, snapshotToken: null });
                  }
                  const [eventSession, event] = frame;
                  if (eventSession !== (yield* currentSession)) return Stream.empty;
                  const next = reduceSwarmEvent(state, event, threadId, swarmId);
                  if (next === state) return Stream.empty;
                  if (!next.desynced) {
                    if (next.snapshotToken && next.snapshotToken !== state.snapshotToken) {
                      snapshotTransports.set(next.snapshotToken, eventSession);
                    }
                    return Stream.make(next);
                  }

                  const repairSession = eventSession;
                  const failed = { ...next, repairing: false, snapshotToken: null };
                  // Publish the gap before blocking this serial consumer on the bounded repair.
                  return Stream.concat(
                    Stream.make({ ...failed, repairing: true }),
                    Stream.fromEffect(
                      Effect.gen(function* () {
                        if ((yield* currentSession) !== repairSession) return failed;
                        const refreshed = yield* awaitAtomResult(registry, swarmGet(target)).pipe(
                          Effect.timeoutOption("8 seconds"),
                          Effect.catchCause(() => Effect.succeedNone),
                        );
                        if (Option.isNone(refreshed) || (yield* currentSession) !== repairSession)
                          return failed;
                        const repaired = reduceSwarmEvent(
                          failed,
                          { type: "snapshot", snapshot: refreshed.value },
                          threadId,
                          swarmId,
                        );
                        const replayed = reduceSwarmEvent(repaired, event, threadId, swarmId);
                        if (replayed.desynced || !replayed.snapshotToken) return failed;
                        snapshotTransports.set(replayed.snapshotToken, repairSession);
                        return { ...replayed, repairing: false };
                      }),
                    ),
                  );
                }),
              ),
            ),
            Stream.tap((state) => Ref.set(stateRef, state)),
          );
          // A failed repair gets a fresh subscription snapshot. A second failure waits for refresh.
          return Stream.concat(
            reduced.pipe(Stream.takeUntil((state) => state.desynced && !state.repairing)),
            reduced,
          ).pipe(Stream.ensuring(Queue.shutdown(defectQueue)));
        }),
      ),
  });
  return subscription(target);
});

export function swarmLive(threadRef: ScopedThreadRef, swarmId: SwarmId) {
  return liveFamily(JSON.stringify([threadRef.environmentId, threadRef.threadId, swarmId]));
}

const messagesFamily = Atom.family((key: string) => {
  const [environmentId, threadId, swarmId] = JSON.parse(key) as [
    EnvironmentId,
    ScopedThreadRef["threadId"],
    SwarmId,
  ];
  const live = swarmLive({ environmentId, threadId }, swarmId);
  return Atom.make((get) => {
    const state = AsyncResult.getOrElse(get(live), () => awaitingSnapshot);
    const writes = get(receipts(receiptKey(environmentId, swarmId)));
    if (state.snapshot === null || state.desynced) return state.snapshot?.messages ?? [];
    const pending = writes
      .filter((message) => message.seq >= state.snapshot!.nextSeq)
      .toSorted((left, right) => left.seq - right.seq);
    let result = state;
    for (const message of pending) {
      if (message.seq > result.snapshot!.nextSeq) break;
      result = reduceSwarmEvent(result, { type: "message.appended", message }, threadId, swarmId);
    }
    return result.snapshot!.messages;
  }).pipe(Atom.setIdleTTL(0));
});

export function swarmMessages(threadRef: ScopedThreadRef, swarmId: SwarmId) {
  return messagesFamily(JSON.stringify([threadRef.environmentId, threadRef.threadId, swarmId]));
}

interface EntrySummary {
  readonly title: string;
  readonly status: Swarm["status"];
  readonly total: number;
  readonly working: number;
}

const entrySummaries = Atom.family((key: string) => {
  const [environmentId, threadId, swarmId] = JSON.parse(key) as [
    EnvironmentId,
    ScopedThreadRef["threadId"],
    SwarmId,
  ];
  const live = liveFamily(key);
  const session = swarmSession(environmentId);
  return Atom.make((get): EntrySummary | null => {
    const result = get(live);
    const { transport } = get(session);
    if (result._tag !== "Success") return null;
    const { snapshot, snapshotToken, defected, desynced } = result.value;
    if (
      !snapshot ||
      !snapshotToken ||
      defected ||
      desynced ||
      snapshot.swarm.parentThreadId !== threadId ||
      snapshot.swarm.id !== swarmId ||
      transport === null ||
      snapshotTransports.get(snapshotToken) !== transport
    )
      return null;
    return {
      title: snapshot.swarm.title,
      status: snapshot.swarm.status,
      total: snapshot.members.length,
      working: snapshot.members.filter((member) => member.status === "working").length,
    };
  }).pipe(
    Atom.withEquality<EntrySummary | null>(
      (left, right) =>
        left === right ||
        (left !== null &&
          right !== null &&
          left.title === right.title &&
          left.status === right.status &&
          left.total === right.total &&
          left.working === right.working),
    ),
    Atom.setIdleTTL(0),
  );
});

export function swarmEntrySummary(threadRef: ScopedThreadRef, swarmId: SwarmId) {
  return entrySummaries(JSON.stringify([threadRef.environmentId, threadRef.threadId, swarmId]));
}

export function snapshotToken(result: AsyncResult.AsyncResult<LiveState, unknown>) {
  return AsyncResult.getOrElse(result, () => awaitingSnapshot).snapshotToken;
}
