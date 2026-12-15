import {
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ScopedThreadRef,
  type Crew,
  CrewFailure,
  type CrewId,
  type CrewMessage,
  type CrewSnapshot,
  type CrewStreamEvent,
  CREW_WS_METHODS,
  type CREW_WS_RPCS,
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
export const crewList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "environment-data:crew:list",
  tag: CREW_WS_METHODS.list,
  refreshTrigger: ({ environmentId }) => crewSession(environmentId),
});
export const crewGet = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "environment-data:crew:get",
  tag: CREW_WS_METHODS.get,
});

export const crewCreate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:crew:create",
  tag: CREW_WS_METHODS.create,
});
export const crewOverview = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:crew:overview",
  tag: CREW_WS_METHODS.overview,
});
export const crewAdd = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:crew:add",
  tag: CREW_WS_METHODS.add,
});
export const crewModel = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:crew:model",
  tag: CREW_WS_METHODS.model,
});
export const crewMerge = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:crew:merge",
  tag: CREW_WS_METHODS.merge,
});
const receipts = Atom.family((_key: string) =>
  Atom.make<readonly CrewMessage[]>([]).pipe(Atom.setIdleTTL(0)),
);
const receiptKey = (environmentId: EnvironmentId, crewId: string) =>
  JSON.stringify([environmentId, crewId]);

function recordMessage(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  message: CrewMessage,
) {
  return Effect.sync(() => {
    const atom = receipts(receiptKey(environmentId, message.crewId));
    registry.update(atom, (messages) => [...messages.slice(-49), message]);
  });
}

export const crewPost = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:crew:post",
  tag: CREW_WS_METHODS.post,
  onSuccess: ({ environmentId }, registry, { message }) =>
    recordMessage(registry, environmentId, message),
});
export const crewDispatch = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:crew:dispatch",
  tag: CREW_WS_METHODS.dispatch,
  onSuccess: ({ environmentId }, registry, { message }) =>
    recordMessage(registry, environmentId, message),
});
export const crewStop = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:crew:stop",
  tag: CREW_WS_METHODS.stop,
});
export const crewKill = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:crew:kill",
  tag: CREW_WS_METHODS.kill,
});

interface LiveState {
  readonly snapshot: CrewSnapshot | null;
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

const isCrewFailure = Schema.is(CrewFailure);
export const crewFailureCode = (error: unknown) => (isCrewFailure(error) ? error.code : undefined);

export function unsupportedCrew(cause: Cause.Cause<unknown> | undefined, method: string) {
  if (cause === undefined) return false;
  return cause.reasons.some((reason) => {
    const error = Cause.isDieReason(reason)
      ? reason.defect
      : Cause.isFailReason(reason)
        ? reason.error
        : null;
    const matches = (value: unknown) => {
      if (
        (method === CREW_WS_METHODS.list || method === CREW_WS_METHODS.subscribe) &&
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

export function currentCrew(crews: readonly Crew[], parentThreadId: ScopedThreadRef["threadId"]) {
  let current: Crew | undefined;
  for (const crew of crews) {
    if (crew.parentThreadId !== parentThreadId) continue;
    const live = crew.status === "active" || crew.status === "paused";
    const currentLive = current?.status === "active" || current?.status === "paused";
    if (
      current === undefined ||
      (live && !currentLive) ||
      (live === currentLive &&
        DateTime.toEpochMillis(crew.updatedAt) > DateTime.toEpochMillis(current.updatedAt))
    )
      current = crew;
  }
  return current;
}

export function reduceCrewEvent(
  state: LiveState,
  event: CrewStreamEvent,
  threadId: ScopedThreadRef["threadId"],
  crewId: CrewId,
): LiveState {
  if (event.type === "snapshot") {
    const { snapshot } = event;
    if (snapshot.crew.id !== crewId || snapshot.crew.parentThreadId !== threadId) return state;
    const messages = snapshot.messages
      .filter((message) => message.crewId === crewId)
      .toSorted((left, right) => left.seq - right.seq)
      .slice(-MAX_MESSAGES);
    return {
      snapshot: {
        ...snapshot,
        messages,
        members: snapshot.members.filter((member) => member.crewId === crewId),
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
    case "crew.updated":
      return event.crew.id === crewId &&
        event.crew.parentThreadId === threadId &&
        DateTime.toEpochMillis(event.crew.updatedAt) >=
          DateTime.toEpochMillis(snapshot.crew.updatedAt)
        ? { ...state, snapshot: { ...snapshot, crew: event.crew } }
        : state;
    case "member.updated": {
      if (event.member.crewId !== crewId) return state;
      const index = snapshot.members.findIndex((member) => member.id === event.member.id);
      const members =
        index < 0
          ? [...snapshot.members, event.member]
          : snapshot.members.with(index, event.member);
      return { ...state, snapshot: { ...snapshot, members } };
    }
    case "overview.updated":
      return event.crewId === crewId && event.overview.revision > snapshot.overview.revision
        ? { ...state, snapshot: { ...snapshot, overview: event.overview } }
        : state;
    case "message.appended": {
      const { message } = event;
      if (message.crewId !== crewId) return state;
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
  (typeof CREW_WS_RPCS)[number],
  { _tag: typeof CREW_WS_METHODS.subscribe }
>;
type SubscriptionEvent = Rpc.SuccessChunk<SubscribeRpc>;
type SubscriptionFailure = Rpc.ErrorExit<SubscribeRpc>;

// M1 registers the stream in WsRpcGroup. The shared factory's tag whitelist still predates M1.
const subscribeCrew = subscribeDynamicWithSession as unknown as (
  tag: typeof CREW_WS_METHODS.subscribe,
  makeInput: (session: RpcSession) => Effect.Effect<Rpc.Payload<SubscribeRpc>>,
  options: { onDefect: (cause: Cause.Cause<unknown>) => Effect.Effect<void> },
) => Stream.Stream<
  readonly [RpcSession, SubscriptionEvent],
  SubscriptionFailure,
  EnvironmentSupervisor.EnvironmentSupervisor
>;

export const crewTransport = { subscribeCrew };

const supported = {
  subscribeUnsupported: false,
  addUnsupported: false,
  modelUnsupported: false,
  mergeUnsupported: false,
};
export const crewCapabilities = Atom.family((_id: EnvironmentId) =>
  Atom.make(supported).pipe(Atom.setIdleTTL(0)),
);

export const crewSession = Atom.family((id: EnvironmentId) =>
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
  session: Atom.Type<ReturnType<typeof crewSession>>,
  field: keyof typeof supported,
) {
  const key = crewSession(id);
  if (session.denied || session.removed || registry.get(key) !== session) return;
  const atom = crewCapabilities(id);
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
  const [environmentId, threadId, crewId] = JSON.parse(key) as [
    EnvironmentId,
    ScopedThreadRef["threadId"],
    CrewId,
  ];
  const target = { environmentId, input: { crewId } };
  const streams = threadStreams(JSON.stringify([environmentId, threadId]));
  const subscription = createEnvironmentSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:crew:subscribe",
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
              if (unsupportedCrew(cause, CREW_WS_METHODS.subscribe)) {
                markUnsupported(
                  registry,
                  environmentId,
                  registry.get(crewSession(environmentId)),
                  "subscribeUnsupported",
                );
              } else {
                Queue.offerUnsafe(defectQueue, undefined);
              }
            });
          const stream = crewTransport
            .subscribeCrew(CREW_WS_METHODS.subscribe, () => Effect.succeed(input), {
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
                  const next = reduceCrewEvent(state, event, threadId, crewId);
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
                        const refreshed = yield* awaitAtomResult(registry, crewGet(target)).pipe(
                          Effect.timeoutOption("8 seconds"),
                          Effect.catchCause(() => Effect.succeedNone),
                        );
                        if (Option.isNone(refreshed) || (yield* currentSession) !== repairSession)
                          return failed;
                        const repaired = reduceCrewEvent(
                          failed,
                          { type: "snapshot", snapshot: refreshed.value },
                          threadId,
                          crewId,
                        );
                        const replayed = reduceCrewEvent(repaired, event, threadId, crewId);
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

export function crewLive(threadRef: ScopedThreadRef, crewId: CrewId) {
  return liveFamily(JSON.stringify([threadRef.environmentId, threadRef.threadId, crewId]));
}

const messagesFamily = Atom.family((key: string) => {
  const [environmentId, threadId, crewId] = JSON.parse(key) as [
    EnvironmentId,
    ScopedThreadRef["threadId"],
    CrewId,
  ];
  const live = crewLive({ environmentId, threadId }, crewId);
  return Atom.make((get) => {
    const state = AsyncResult.getOrElse(get(live), () => awaitingSnapshot);
    const writes = get(receipts(receiptKey(environmentId, crewId)));
    if (state.snapshot === null || state.desynced) return state.snapshot?.messages ?? [];
    const pending = writes
      .filter((message) => message.seq >= state.snapshot!.nextSeq)
      .toSorted((left, right) => left.seq - right.seq);
    let result = state;
    for (const message of pending) {
      if (message.seq > result.snapshot!.nextSeq) break;
      result = reduceCrewEvent(result, { type: "message.appended", message }, threadId, crewId);
    }
    return result.snapshot!.messages;
  }).pipe(Atom.setIdleTTL(0));
});

export function crewMessages(threadRef: ScopedThreadRef, crewId: CrewId) {
  return messagesFamily(JSON.stringify([threadRef.environmentId, threadRef.threadId, crewId]));
}

interface EntrySummary {
  readonly title: string;
  readonly status: Crew["status"];
  readonly total: number;
  readonly working: number;
}

const entrySummaries = Atom.family((key: string) => {
  const [environmentId, threadId, crewId] = JSON.parse(key) as [
    EnvironmentId,
    ScopedThreadRef["threadId"],
    CrewId,
  ];
  const live = liveFamily(key);
  const session = crewSession(environmentId);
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
      snapshot.crew.parentThreadId !== threadId ||
      snapshot.crew.id !== crewId ||
      transport === null ||
      snapshotTransports.get(snapshotToken) !== transport
    )
      return null;
    return {
      title: snapshot.crew.title,
      status: snapshot.crew.status,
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

export function crewEntrySummary(threadRef: ScopedThreadRef, crewId: CrewId) {
  return entrySummaries(JSON.stringify([threadRef.environmentId, threadRef.threadId, crewId]));
}

export function snapshotToken(result: AsyncResult.AsyncResult<LiveState, unknown>) {
  return AsyncResult.getOrElse(result, () => awaitingSnapshot).snapshotToken;
}
