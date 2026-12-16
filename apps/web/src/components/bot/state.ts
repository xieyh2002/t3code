import { RegistryContext, useAtomValue, useAtomSet } from "@effect/atom-react";
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  resolveThreadListStatus,
  resolveThreadRequest,
} from "@t3tools/client-runtime/state/thread-status";
import { subscribeDynamicWithSession, type RpcSession } from "@t3tools/client-runtime/rpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
  executeAtomQuery,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  BOT_WS_METHODS as methods,
  type BOT_WS_RPCS,
  type Bot,
  type BotApprovalId,
  type BotAvatarWriteInput,
  type BotDeleteApproval,
  type BotDeleteImpact,
  BotId,
  type BotMemoryDocument,
  type BotMemoryFile,
  type BotRun,
  type BotRunId,
  type BotStreamEvent,
  type BotThreadBinding,
  type BotThreadPermissions,
  EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type RuntimeMode,
  type ProviderInstanceId,
  type ServerProvider,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import type * as Rpc from "effect/rpc/Rpc";
import { useGT, useMessages } from "gt-react";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { connectionAtomRuntime } from "~/connection/runtime";
import {
  getLocalStorageItem,
  setLocalStorageItem,
  subscribeLocalStorageKey,
} from "~/hooks/useLocalStorage";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { useQuietThreadShells } from "~/state/entities";
import { environmentPresentations, environmentSummaries } from "~/state/presentation";
import { formatEnvironmentQueryError } from "~/state/query";
import { environmentSession, sessionHasScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { resolveCompatibleRuntimeMode } from "../chat/runtimeModeConfig";
import {
  avatarReceipt,
  avatarWrite,
  botAvatarCapability,
  botAvatarOrDefault,
  sameAvatar,
  useBotAvatarCapability,
  type BotAvatarChoice,
} from "./avatarState";
import type { BotAvatarImage } from "./avatarImage";

export const memoryFiles = ["soul", "core_memory", "learnings"] as const;
export const memoryLimits = { soul: 8192, core_memory: 32768, learnings: 32768 };
export const memoryNames = {
  soul: "SOUL.md",
  core_memory: "CORE_MEMORY.md",
  learnings: "LEARNINGS.md",
} satisfies Record<BotMemoryFile, string>;
export const botTabs = ["config", "memory", "runs"] as const;
export type BotTab = (typeof botTabs)[number];
export interface BotSearch {
  env?: string;
  bot?: string;
  tab?: BotTab;
  file?: BotMemoryFile;
  approval?: string;
  list?: boolean;
}

export function botSearchFromUrl(search: Record<string, unknown>): BotSearch {
  const tab = botTabs.find((value) => value === search.tab);
  const file = tab === "memory" ? memoryFiles.find((value) => value === search.file) : undefined;
  return {
    ...("env" in search ? { env: typeof search.env === "string" ? search.env : "" } : {}),
    ...("bot" in search ? { bot: typeof search.bot === "string" ? search.bot : "" } : {}),
    ...(typeof search.approval === "string" ? { approval: search.approval } : {}),
    ...(tab ? { tab } : {}),
    ...(file ? { file } : {}),
    ...(search.list === true ? { list: true } : {}),
  };
}

export const validBotAddressId = (value: string) => value.length > 0 && value.trim() === value;

interface BotSession {
  readable: boolean;
  known: boolean;
  identity: string | null;
  transport: RpcSession | null;
}

export const botSession = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const auth = get(environmentSession.sessionStateAtom(id));
    return {
      readable: sessionHasScope(auth, AuthOrchestrationReadScope),
      known: auth._tag !== "Initial",
      identity: AsyncResult.getOrElse(auth, () => null)?.sessionId ?? null,
      transport: Option.getOrNull(
        AsyncResult.getOrElse(get(environmentSession.transportSessionAtom(id)), Option.none),
      ),
    };
  }).pipe(
    Atom.withEquality<BotSession>(
      (a, b) =>
        a.readable === b.readable &&
        a.known === b.known &&
        a.identity === b.identity &&
        a.transport === b.transport,
    ),
  ),
);

export function useBotSession(id: EnvironmentId) {
  const session = useAtomValue(botSession(id));
  const online = useConnectedEnvironmentIds().includes(id) && session.transport !== null;
  return { ...session, online };
}

interface Feed {
  revision: number;
  snapshotRevision: number;
  bots: ReadonlyMap<BotId, Bot>;
  unobservedActiveRuns: ReadonlyMap<BotId, number>;
  unobservedRunIds: ReadonlySet<BotRunId>;
  bindings: ReadonlyMap<ThreadId, BotThreadBinding>;
  approvals: ReadonlyMap<BotApprovalId, BotDeleteApproval>;
  runs: ReadonlyMap<BotRunId, BotRun>;
  listRevision: number;
  approvalRevision: number;
  detailRevisions: ReadonlyMap<BotId, number>;
  memoryRevisions: ReadonlyMap<string, number>;
}

const isActiveRun = (run: BotRun) => run.status === "queued" || run.status === "running";

function mergeRun(previous: BotRun | undefined, run: BotRun) {
  return previous && !isActiveRun(previous) && isActiveRun(run) ? previous : run;
}

function changed<K, V>(map: ReadonlyMap<K, V>, key: K, value: V | null) {
  const next = new Map(map);
  if (value === null) next.delete(key);
  else next.set(key, value);
  return next;
}
const memoryKey = (id: BotId, file: BotMemoryFile) => JSON.stringify([id, file]);

export function removeDeletedBot(feed: Feed, botId: BotId): Feed {
  return {
    ...feed,
    bots: changed(feed.bots, botId, null),
    unobservedActiveRuns: changed(feed.unobservedActiveRuns, botId, null),
    bindings: new Map([...feed.bindings].filter(([, binding]) => binding.botId !== botId)),
    approvals: new Map(
      [...feed.approvals].filter(
        ([, approval]) => approval.targetBotId !== botId && approval.requestedByBotId !== botId,
      ),
    ),
    runs: new Map([...feed.runs].filter(([, run]) => run.botId !== botId)),
  };
}

export function reduceBotEvent(feed: Feed | null, event: BotStreamEvent): Feed | null {
  if (feed && event.revision <= feed.revision) return feed;
  if (event.type === "snapshot") {
    const runs = new Map(event.snapshot.runs.map((run) => [run.id, run]));
    const observed = new Map<BotId, number>();
    for (const run of runs.values()) {
      if (isActiveRun(run)) observed.set(run.botId, (observed.get(run.botId) ?? 0) + 1);
    }
    const unobservedActiveRuns = new Map<BotId, number>();
    for (const { bot, activeRunCount } of event.snapshot.bots) {
      const remaining = activeRunCount - (observed.get(bot.id) ?? 0);
      if (remaining > 0) unobservedActiveRuns.set(bot.id, remaining);
    }
    const unobservedRunIds = new Set<BotRunId>();
    for (const binding of event.snapshot.bindings) {
      if (binding.runId && !runs.has(binding.runId) && unobservedActiveRuns.has(binding.botId)) {
        unobservedRunIds.add(binding.runId);
      }
    }
    return {
      revision: event.revision,
      snapshotRevision: event.revision,
      bots: new Map(event.snapshot.bots.map(({ bot }) => [bot.id, bot])),
      bindings: new Map(event.snapshot.bindings.map((binding) => [binding.threadId, binding])),
      approvals: new Map(
        event.snapshot.deleteApprovals
          .filter(({ status }) => status === "pending")
          .map((approval) => [approval.id, approval]),
      ),
      runs,
      unobservedActiveRuns,
      unobservedRunIds,
      listRevision: event.revision,
      approvalRevision: event.revision,
      detailRevisions: new Map(),
      memoryRevisions: new Map(),
    };
  }
  if (!feed) return null;
  const { revision } = event;
  const next = { ...feed, revision };
  switch (event.type) {
    case "bot.updated":
      return {
        ...next,
        listRevision: revision,
        approvalRevision: revision,
        bots: changed(feed.bots, event.bot.id, event.bot),
        detailRevisions: changed(feed.detailRevisions, event.bot.id, revision),
      };
    case "bot.deleted":
      return {
        ...removeDeletedBot(next, event.botId),
        listRevision: revision,
        approvalRevision: revision,
        detailRevisions: changed(feed.detailRevisions, event.botId, revision),
      };
    case "binding.updated": {
      const botId = event.binding?.botId ?? feed.bindings.get(event.threadId)?.botId;
      return {
        ...next,
        approvalRevision: feed.approvals.size ? revision : feed.approvalRevision,
        bindings: changed(feed.bindings, event.threadId, event.binding),
        detailRevisions: botId
          ? changed(feed.detailRevisions, botId, revision)
          : feed.detailRevisions,
      };
    }
    case "run.updated": {
      const runs = changed(
        feed.runs,
        event.run.id,
        mergeRun(feed.runs.get(event.run.id), event.run),
      );
      if (runs.size > 100) {
        const oldestSettled = [...runs.values()].find((run) => !isActiveRun(run));
        if (oldestSettled) runs.delete(oldestSettled.id);
      }
      const observed = feed.unobservedRunIds.has(event.run.id);
      const unobservedRunIds = observed
        ? new Set([...feed.unobservedRunIds].filter((id) => id !== event.run.id))
        : feed.unobservedRunIds;
      const remaining = feed.unobservedActiveRuns.get(event.run.botId) ?? 0;
      return {
        ...next,
        runs,
        unobservedRunIds,
        unobservedActiveRuns:
          observed && remaining > 0
            ? changed(feed.unobservedActiveRuns, event.run.botId, remaining - 1)
            : feed.unobservedActiveRuns,
        listRevision: revision,
        approvalRevision: feed.approvals.size ? revision : feed.approvalRevision,
        detailRevisions: changed(feed.detailRevisions, event.run.botId, revision),
      };
    }
    case "deleteApproval.updated":
      return {
        ...next,
        listRevision: revision,
        approvalRevision: revision,
        approvals: changed(
          feed.approvals,
          event.approval.id,
          event.approval.status === "pending" ? event.approval : null,
        ),
        detailRevisions: changed(feed.detailRevisions, event.approval.targetBotId, revision),
      };
    case "memory.updated":
      return {
        ...next,
        approvalRevision: feed.approvals.size ? revision : feed.approvalRevision,
        detailRevisions: changed(feed.detailRevisions, event.botId, revision),
        memoryRevisions: changed(
          feed.memoryRevisions,
          memoryKey(event.botId, event.file),
          revision,
        ),
      };
  }
}

type SubscribeRpc = Extract<(typeof BOT_WS_RPCS)[number], { _tag: typeof methods.subscribe }>;
type SubscribeOptions = {
  onDefect: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
  onComplete: (session: RpcSession) => Effect.Effect<void>;
  resubscribe: Stream.Stream<void>;
};
const subscribeBot = subscribeDynamicWithSession as unknown as (
  tag: typeof methods.subscribe,
  input: (session: RpcSession) => Effect.Effect<Rpc.Payload<SubscribeRpc>>,
  options: SubscribeOptions,
) => Stream.Stream<
  readonly [RpcSession, Rpc.SuccessChunk<SubscribeRpc>],
  Rpc.ErrorExit<SubscribeRpc>,
  EnvironmentSupervisor.EnvironmentSupervisor
>;
const botTransport = { subscribeBot };

const feedState = Atom.family((_id: EnvironmentId) =>
  Atom.make<{ session: Atom.Type<ReturnType<typeof botSession>>; feed: Feed } | null>(null).pipe(
    Atom.setIdleTTL(0),
  ),
);
const failedBotSession = Atom.family((_id: EnvironmentId) =>
  Atom.make<BotSession | null>(null).pipe(Atom.setIdleTTL(0)),
);
const unsupportedSession = Atom.family((_id: EnvironmentId) =>
  Atom.make<Atom.Type<ReturnType<typeof botSession>> | null>(null).pipe(Atom.setIdleTTL(0)),
);

function markBotUnsupported(
  registry: AtomRegistry.AtomRegistry,
  id: EnvironmentId,
  session: Atom.Type<ReturnType<typeof botSession>>,
) {
  const atom = unsupportedSession(id);
  if (registry.get(atom) === session) return;
  const release = registry.mount(atom);
  const unsubscribe = registry.subscribe(botSession(id), () => {
    registry.set(atom, null);
    unsubscribe();
    release();
  });
  registry.set(atom, session);
}

const gates = Atom.family(
  (_id: EnvironmentId) => new WeakMap<AtomRegistry.AtomRegistry, Semaphore.Semaphore>(),
);

type BotReadAuthorization = { identity: BotSession["identity"] };

// Authorization may change while the transport stays open. Each readable identity owns its feed.
const botReadAuthorization = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const session = get(botSession(id));
    return session.readable ? { identity: session.identity } : null;
  }).pipe(
    Atom.withEquality<BotReadAuthorization | null>(
      (previous, next) => previous?.identity === next?.identity,
    ),
    Atom.setIdleTTL(0),
  ),
);

const subscription = createEnvironmentSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:bot:subscribe",
  idleTtlMs: 0,
  subscribe: (input: Rpc.Payload<SubscribeRpc>, id) =>
    Stream.unwrap(
      Effect.map(AtomRegistry.AtomRegistry, (registry) =>
        AtomRegistry.toStream(registry, botReadAuthorization(id)).pipe(
          Stream.switchMap((authorization) =>
            authorization ? subscribeBotSession(registry, id, authorization, input) : Stream.empty,
          ),
        ),
      ),
    ),
});

function subscribeBotSession(
  registry: AtomRegistry.AtomRegistry,
  id: EnvironmentId,
  authorization: BotReadAuthorization,
  input: Rpc.Payload<SubscribeRpc>,
) {
  return Stream.unwrap(
    Effect.gen(function* () {
      const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const isCurrent = () => registry.get(botReadAuthorization(id)) === authorization;
      const map = gates(id);
      const gate = map.get(registry) ?? Semaphore.makeUnsafe(1);
      map.set(registry, gate);
      yield* gate.takeScoped(1);
      yield* Effect.acquireRelease(
        Effect.sync(() => registry.mount(feedState(id))),
        (release) => Effect.sync(release),
      );
      yield* Effect.acquireRelease(
        Effect.sync(() => registry.mount(failedBotSession(id))),
        (release) => Effect.sync(release),
      );
      const scope = yield* Effect.scope;
      const repairs = yield* Queue.unbounded<void>();
      const repaired = new WeakSet<RpcSession>();
      let attempt: { transport: RpcSession; snapshot: Deferred.Deferred<void> } | null = null;
      const requestRepair = (transport: RpcSession) => {
        if (repaired.has(transport)) return false;
        repaired.add(transport);
        Queue.offerUnsafe(repairs, undefined);
        return true;
      };
      const clear = () => registry.set(feedState(id), null);
      const broken = (transport: RpcSession, cause?: Cause.Cause<unknown>) =>
        Effect.sync(() => {
          const session = registry.get(botSession(id));
          if (session.transport !== transport || !isCurrent()) return;
          if (attempt?.transport === transport) Deferred.doneUnsafe(attempt.snapshot, Effect.void);
          clear();
          if (cause && Cause.pretty(cause).includes(`Unknown request tag: ${methods.subscribe}`)) {
            markBotUnsupported(registry, id, session);
          } else if (!requestRepair(transport)) {
            registry.set(failedBotSession(id), session);
          }
        });
      return botTransport
        .subscribeBot(
          methods.subscribe,
          (transport) =>
            Effect.gen(function* () {
              if (!isCurrent()) return yield* Effect.interrupt;
              if (attempt) Deferred.doneUnsafe(attempt.snapshot, Effect.void);
              const current = { transport, snapshot: Deferred.makeUnsafe<void>() };
              attempt = current;
              clear();
              yield* Effect.forkIn(
                Deferred.await(current.snapshot).pipe(
                  Effect.timeoutOption("5 seconds"),
                  Effect.flatMap((result) =>
                    Effect.sync(() => {
                      const session = registry.get(botSession(id));
                      if (
                        Option.isSome(result) ||
                        attempt !== current ||
                        session.transport !== transport ||
                        !isCurrent()
                      )
                        return;
                      registry.set(failedBotSession(id), session);
                      requestRepair(transport);
                    }),
                  ),
                ),
                scope,
                { startImmediately: true },
              );
              return input;
            }),
          {
            onDefect: (cause) => (attempt ? broken(attempt.transport, cause) : Effect.void),
            onComplete: (transport) => broken(transport),
            resubscribe: Stream.fromQueue(repairs),
          },
        )
        .pipe(
          Stream.tap(([transport, event]) =>
            Effect.gen(function* () {
              const actual = Option.getOrNull(yield* SubscriptionRef.get(supervisor.session));
              const session = registry.get(botSession(id));
              if (transport !== actual || transport !== session.transport || !isCurrent()) return;
              const frame = registry.get(feedState(id));
              const feed = frame?.session === session ? frame.feed : null;
              const next = reduceBotEvent(feed, event);
              if (next && next !== feed) {
                registry.set(failedBotSession(id), null);
                registry.set(feedState(id), { session, feed: next });
                if (event.type === "snapshot" && attempt?.transport === transport) {
                  Deferred.doneUnsafe(attempt.snapshot, Effect.void);
                }
              }
            }),
          ),
          Stream.drain,
          Stream.ensuring(Queue.shutdown(repairs)),
          Stream.ensuring(
            Effect.sync(() => {
              registry.set(feedState(id), null);
            }),
          ),
        );
    }),
  );
}

export const botLive = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const session = get(botSession(environmentId));
    if (!session.readable || session.transport === null) return null;
    if (get(unsupportedSession(environmentId)) === session) return null;
    return get(subscription({ environmentId, input: {} }));
  }).pipe(Atom.setIdleTTL(0)),
);

export const botFeed = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const frame = get(feedState(id));
    return frame?.session === get(botSession(id)) ? frame.feed : null;
  }).pipe(Atom.setIdleTTL(0)),
);

function feedSignal(id: EnvironmentId, select: (feed: Feed) => number | undefined) {
  return Atom.make((get) => {
    const session = get(botSession(id));
    const feed = get(botFeed(id));
    return [session, feed?.snapshotRevision, feed ? select(feed) : undefined] as const;
  }).pipe(
    Atom.withEquality<readonly [BotSession, number | undefined, number | undefined]>(
      (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2],
    ),
  );
}

const options = { idleTtlMs: 0, staleTimeMs: 0 };
const botList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "environment-data:bot:list",
  tag: methods.list,
  refreshTrigger: ({ environmentId }) => feedSignal(environmentId, (feed) => feed.listRevision),
});
const botGet = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "environment-data:bot:get",
  tag: methods.get,
  refreshTrigger: ({ environmentId, input }) =>
    input.kind === "bot"
      ? feedSignal(environmentId, (feed) => feed.detailRevisions.get(input.botId))
      : botSession(environmentId),
});
const botApprovals = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "environment-data:bot:list-delete-approvals",
  tag: methods.listDeleteApprovals,
  refreshTrigger: ({ environmentId }) => feedSignal(environmentId, (feed) => feed.approvalRevision),
});
export const botMemoryRead = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "environment-data:bot:memory-read",
  tag: methods.memoryRead,
  refreshTrigger: ({ environmentId, input: { botId, file } }) =>
    file
      ? feedSignal(environmentId, (feed) => feed.memoryRevisions.get(memoryKey(botId, file)))
      : undefined,
});
const botListRuns = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "environment-data:bot:list-runs",
  tag: methods.listRuns,
  refreshTrigger: ({ environmentId }) => botSession(environmentId),
});

export const botDirectory = (environmentId: EnvironmentId) =>
  botList({ environmentId, input: { includeDisabled: true } });
export const pendingBotApprovals = (environmentId: EnvironmentId) =>
  botApprovals({ environmentId, input: { status: "pending" } });
export const botDetail = (environmentId: EnvironmentId, botId: BotId) =>
  botGet({ environmentId, input: { kind: "bot", botId } });

const lookup = Atom.family((key: string) => {
  const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
  return Atom.make((get) => {
    get(botLive(environmentId));
    const feed = get(botFeed(environmentId));
    const binding = feed?.bindings.get(threadId);
    return binding ? verifiedBinding(threadId, binding, feed?.bots.get(binding.botId), null) : null;
  }).pipe(
    Atom.withEquality<ReturnType<typeof verifiedBinding>>(
      (a, b) => a?.binding === b?.binding && a?.bot === b?.bot,
    ),
    Atom.setIdleTTL(0),
  );
});
export const botThread = ({ environmentId, threadId }: ScopedThreadRef) =>
  lookup(JSON.stringify([environmentId, threadId]));

export function verifiedBinding(
  threadId: ThreadId,
  binding: BotThreadBinding | null,
  bot: Bot | null | undefined,
  permissions: BotThreadPermissions | null,
) {
  if (!binding || !bot || binding.threadId !== threadId || binding.botId !== bot.id) return null;
  const direct = binding.bindingKind === "home";
  if (direct !== (binding.callerTrust === "owner_direct")) return null;
  if (permissions && permissions.canWriteCoreMemory !== direct) return null;
  return { binding, bot };
}

interface EntryEnvironment {
  id: EnvironmentId;
  supported: boolean;
  pending: readonly BotDeleteApproval[];
}
const noPending: readonly BotDeleteApproval[] = [];
function orderedPending(approvals: Iterable<BotDeleteApproval>) {
  return [...approvals].sort(
    (a, b) =>
      DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}
const entryEnvironment = Atom.family((id: EnvironmentId) =>
  Atom.make((get): EntryEnvironment => {
    const session = get(botSession(id));
    if (!session.readable || !session.transport)
      return { id, supported: !session.known, pending: noPending };
    get(botLive(id));
    const approvals = get(botFeed(id))?.approvals;
    return {
      id,
      supported: get(unsupportedSession(id)) !== session,
      pending: approvals?.size ? orderedPending(approvals.values()) : noPending,
    };
  }).pipe(
    Atom.withEquality<EntryEnvironment>(
      (a, b) =>
        a.supported === b.supported &&
        a.pending.length === b.pending.length &&
        a.pending.every((row, i) => row === b.pending[i]),
    ),
    Atom.setIdleTTL(0),
  ),
);
const entries = Atom.family((key: string) => {
  const ids = JSON.parse(key) as EnvironmentId[];
  return Atom.make((get) => ids.map((id) => get(entryEnvironment(id)))).pipe(Atom.setIdleTTL(0));
});
export function useBotEntries() {
  return useAtomValue(entries(JSON.stringify(useConnectedEnvironmentIds())));
}

export function botEntryTarget(
  environments: readonly EntryEnvironment[],
  current: EnvironmentId | null,
  primary: EnvironmentId | null,
): BotSearch {
  const available = environments.filter(({ supported }) => supported);
  const first = available.find(({ id }) => id === current);
  const oldest = available
    .flatMap(({ id, pending }) => pending.map((approval) => ({ id, approval })))
    .sort(
      (a, b) =>
        DateTime.toEpochMillis(a.approval.createdAt) -
          DateTime.toEpochMillis(b.approval.createdAt) ||
        a.approval.id.localeCompare(b.approval.id) ||
        a.id.localeCompare(b.id),
    )[0];
  if (first?.pending[0]) return { env: first.id, approval: first.pending[0].id };
  if (oldest) return { env: oldest.id, approval: oldest.approval.id };
  const target = first?.id ?? available.find(({ id }) => id === primary)?.id ?? available[0]?.id;
  return target ? { env: target } : {};
}

type WriteTag =
  | typeof methods.ensureSecretary
  | typeof methods.create
  | typeof methods.update
  | typeof methods.openHomeThread
  | typeof methods.delete
  | typeof methods.resolveDeleteApproval
  | typeof methods.memoryWrite;
function command<Tag extends WriteTag>(tag: Tag) {
  return createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: `environment-data:${tag}`,
    tag,
  });
}
export const botCommands = {
  ensure: command(methods.ensureSecretary),
  create: command(methods.create),
  update: command(methods.update),
  open: command(methods.openHomeThread),
  delete: command(methods.delete),
  resolve: command(methods.resolveDeleteApproval),
  memory: command(methods.memoryWrite),
};

function refreshProjection(
  registry: AtomRegistry.AtomRegistry,
  id: EnvironmentId,
  applied: (feed: Feed) => boolean,
) {
  const feed = registry.get(botFeed(id));
  if (feed && !applied(feed)) {
    registry.refresh(subscription({ environmentId: id, input: {} }));
  }
}

function recordBotReceipt(registry: AtomRegistry.AtomRegistry, id: EnvironmentId, bot: Bot | null) {
  registry.refresh(botDirectory(id));
  if (!bot) return;
  const session = registry.get(botSession(id));
  registry.update(feedState(id), (frame) => {
    if (!frame || frame.session !== session || frame.feed.bots.has(bot.id)) return frame;
    return { ...frame, feed: { ...frame.feed, bots: changed(frame.feed.bots, bot.id, bot) } };
  });
}

export function useInitializeBot(id: EnvironmentId) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.ensure, id);
  const ensure = useAtomCommand(botCommands.ensure, { reportFailure: false });
  return {
    ...guard,
    async initialize(initialAvatar?: BotAvatarWriteInput) {
      const result = await guard.run("create", () => {
        if (initialAvatar && !acceptsAvatar(registry, id)) return Promise.resolve(undefined);
        return ensure({ environmentId: id, input: initialAvatar ? { initialAvatar } : {} });
      });
      if (result) recordBotReceipt(registry, id, result._tag === "Success" ? result.value : null);
      return result;
    },
  };
}

export function useOpenBotHome(id: EnvironmentId, botId: BotId | null) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.open, id);
  const open = useAtomCommand(botCommands.open, { reportFailure: false });
  const key = `home:${botId}`;
  return {
    allowed: guard.allowed,
    busy: guard.busy.has(key),
    async open(target = botId) {
      if (!target) return;
      const result = await guard.run(`home:${target}`, () =>
        open({ environmentId: id, input: { botId: target } }),
      );
      if (result?._tag === "Success") {
        refreshProjection(
          registry,
          id,
          (feed) => feed.bindings.get(result.value.threadId)?.botId === target,
        );
      }
      return result;
    },
  };
}

export function useToggleBot(id: EnvironmentId, botId: BotId) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.update, id);
  const update = useAtomCommand(botCommands.update, { reportFailure: false });
  return {
    allowed: guard.allowed,
    busy: guard.busy.has(botId),
    async update(enabled: boolean) {
      const result = await guard.run(botId, () =>
        update({ environmentId: id, input: { botId, enabled } }),
      );
      if (result?._tag === "Success") {
        registry.refresh(botDirectory(id));
        registry.refresh(botDetail(id, botId));
        refreshProjection(registry, id, (feed) => feed.bots.get(botId)?.enabled === enabled);
      }
      return result;
    },
  };
}

export function useCreateBot(id: EnvironmentId) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.create, id);
  const create = useAtomCommand(botCommands.create, { reportFailure: false });
  return {
    allowed: guard.allowed,
    busy: guard.busy.has("create"),
    async create(input: Parameters<typeof create>[0]["input"]) {
      if (
        input.runtimeMode !== undefined &&
        !botRuntimeMode(
          input.runtimeMode,
          input.providerInstanceId,
          registry.get(environmentPresentations.providersByEnvironmentAtom).get(id),
        ).supported
      )
        return;
      const result = await guard.run("create", () => {
        if (input.avatar && !acceptsAvatar(registry, id)) return Promise.resolve(undefined);
        return create({ environmentId: id, input });
      });
      if (result) recordBotReceipt(registry, id, result._tag === "Success" ? result.value : null);
      return result;
    },
  };
}

export const botBusy = Atom.family((_id: EnvironmentId) =>
  Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(Atom.setIdleTTL(0)),
);
type BotCommand = (typeof botCommands)[keyof typeof botCommands];

async function runBotCommandLocked<A>(
  registry: AtomRegistry.AtomRegistry,
  id: EnvironmentId,
  session: {
    readonly transport: unknown;
    readonly readable: boolean;
    readonly identity: string | null;
  },
  permission: ReturnType<BotCommand["permissionAtom"]>,
  key: string,
  write: (canWrite: () => boolean) => Promise<A>,
) {
  const actual = registry.get(botSession(id));
  const canWrite = () =>
    registry.get(environmentSummaries.connectedEnvironmentIdsAtom).includes(id) &&
    registry.get(botSession(id)) === actual &&
    actual.transport !== null &&
    actual.readable &&
    actual.transport === session.transport &&
    actual.identity === session.identity &&
    registry.get(permission) &&
    registry.get(botFeed(id)) !== null;
  if (!canWrite() || registry.get(botBusy(id)).has(key)) return undefined;
  const atom = botBusy(id);
  const release = registry.mount(atom);
  registry.update(atom, (items) => new Set([...items, key]));
  try {
    const result = await write(canWrite);
    return registry.get(botSession(id)) === actual ? result : undefined;
  } finally {
    registry.update(atom, (items) => new Set([...items].filter((item) => item !== key)));
    release();
  }
}

export function useBotCommand<C extends BotCommand>(command: C, id: EnvironmentId) {
  const registry = useContext(RegistryContext);
  const permission = command.permissionAtom(id);
  const allowed = useAtomValue(permission);
  const session = useBotSession(id);
  const busy = useAtomValue(botBusy(id));
  const fresh = useAtomValue(botFeed(id), (feed) => feed !== null);
  return {
    allowed: allowed && session.online && session.readable && fresh,
    busy,
    run<A>(key: string, write: (canWrite: () => boolean) => Promise<A>) {
      return runBotCommandLocked(registry, id, session, permission, key, write);
    },
  };
}

export function useBotAvatarAccess(id: EnvironmentId, allowed: boolean, check = true) {
  const gt = useGT();
  const session = useBotSession(id);
  const capability = useBotAvatarCapability(
    id,
    check && session.readable && allowed ? session.identity : null,
  );
  return {
    enabled: allowed && capability === "supported",
    unavailable: !session.online
      ? null
      : !allowed
        ? gt`You cannot change the avatar in this session.`
        : capability === "unsupported"
          ? gt`This server does not support Bot avatars.`
          : capability === "checking"
            ? gt`Checking avatar support…`
            : null,
  };
}

function acceptsAvatar(registry: AtomRegistry.AtomRegistry, id: EnvironmentId) {
  const { identity } = registry.get(botSession(id));
  return identity !== null && registry.get(botAvatarCapability(id, identity))._tag === "Success";
}

export function useUploadCreatedBotAvatar(id: EnvironmentId) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.update, id);
  const execute = useAtomCommand(botCommands.update, { reportFailure: false });
  return {
    allowed: guard.allowed,
    async upload(botId: BotId, image: BotAvatarImage) {
      const result = await guard.run(botId, () => {
        if (!acceptsAvatar(registry, id)) return Promise.resolve(undefined);
        return execute({
          environmentId: id,
          input: { botId, avatar: { kind: "custom", dataUrl: image.dataUrl } },
        });
      });
      if (
        result?._tag !== "Success" ||
        !sameAvatar(botAvatarOrDefault(result.value), avatarReceipt(image))
      )
        return;
      refreshBotConfig(registry, id, result.value);
      return result.value;
    },
  };
}

export interface BotForm {
  name: string;
  slug: string;
  description: string;
  enabled: boolean;
  projectId: ProjectId | null;
  model: ModelSelection | null;
  runtimeMode: RuntimeMode;
  mcpServers: readonly string[];
  exclusiveMcpServers: readonly string[];
}

export const emptyBotForm: BotForm = {
  name: "",
  slug: "",
  description: "",
  enabled: true,
  projectId: null,
  model: null,
  runtimeMode: "full-access",
  mcpServers: [],
  exclusiveMcpServers: [],
};

export function botForm(bot: Bot): BotForm {
  return {
    name: bot.name,
    slug: bot.slug,
    description: bot.description,
    enabled: bot.enabled,
    projectId: bot.boundProjectId,
    model: { instanceId: bot.providerInstanceId, model: bot.model, options: bot.options },
    runtimeMode: bot.runtimeMode,
    mcpServers: bot.mcpServers,
    exclusiveMcpServers: bot.exclusiveMcpServers,
  };
}

export function botRuntimeMode(
  mode: RuntimeMode,
  instanceId: ModelSelection["instanceId"] | undefined,
  providers: readonly Pick<ServerProvider, "instanceId" | "supportedRuntimeModes">[] | undefined,
) {
  const provider = providers?.find((candidate) => candidate.instanceId === instanceId);
  const { modes } = resolveCompatibleRuntimeMode(mode, provider?.supportedRuntimeModes);
  return { modes, supported: modes.includes(mode) };
}

export function useBotRuntimeMode(id: EnvironmentId, form: BotForm) {
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  return botRuntimeMode(form.runtimeMode, form.model?.instanceId, providers.get(id));
}
export function mountedMcp(form: BotForm, servers: readonly string[]): BotForm {
  return {
    ...form,
    mcpServers: servers,
    exclusiveMcpServers: form.exclusiveMcpServers.filter((name) => servers.includes(name)),
  };
}

export interface MemoryDraft {
  base: BotMemoryDocument;
  text: string;
  conflict?: boolean;
}
export function memoryReceipt(
  current: MemoryDraft | undefined,
  submitted: string,
  result: BotMemoryDocument,
) {
  return current && current.text !== submitted ? { base: result, text: current.text } : undefined;
}
export const memoryBytes = (text: string) => new TextEncoder().encode(text).byteLength;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const memoryCharacters = (text: string) => Array.from(graphemes.segment(text)).length;

type BotConfig = BotForm & { avatar: BotAvatarChoice };

interface WorkbenchState {
  config: Partial<BotConfig>;
  memory: Partial<Record<BotMemoryFile, MemoryDraft>>;
  filter: string;
  collapse: boolean;
  sheet: boolean;
  split: BotMemoryFile | null;
  runCursors: readonly string[];
  acceptedRuns: ReadonlySet<BotRunId> | null;
}
const emptyWorkbench: WorkbenchState = {
  config: {},
  memory: {},
  filter: "",
  collapse: false,
  sheet: false,
  split: null,
  runCursors: [],
  acceptedRuns: null,
};
export function createBotWorkbench() {
  return Atom.make(emptyWorkbench).pipe(Atom.setIdleTTL(0));
}
export type BotWorkbench = ReturnType<typeof createBotWorkbench>;
export function useBotWorkbench(workbench: BotWorkbench) {
  return [useAtomValue(workbench), useAtomSet(workbench)] as const;
}

export function configChanges(bot: Bot, patch: Partial<BotConfig>) {
  const draft = { ...botForm(bot), ...patch };
  const { name, description, enabled, model, runtimeMode, mcpServers, exclusiveMcpServers } = draft;
  const avatar =
    patch.avatar && !sameAvatar(patch.avatar, botAvatarOrDefault(bot))
      ? avatarWrite(patch.avatar)
      : undefined;
  return {
    botId: bot.id,
    ...(avatar ? { avatar } : {}),
    ...(name.trim() !== bot.name ? { name: name.trim() } : {}),
    ...(description !== bot.description ? { description } : {}),
    ...(enabled !== bot.enabled ? { enabled } : {}),
    ...(model &&
    (model.instanceId !== bot.providerInstanceId ||
      model.model !== bot.model ||
      JSON.stringify(model.options ?? []) !== JSON.stringify(bot.options))
      ? {
          providerInstanceId: model.instanceId,
          model: model.model,
          options: model.options ?? [],
        }
      : {}),
    ...(runtimeMode !== bot.runtimeMode ? { runtimeMode } : {}),
    ...(JSON.stringify(mcpServers) !== JSON.stringify(bot.mcpServers) ? { mcpServers } : {}),
    ...(JSON.stringify(exclusiveMcpServers) !== JSON.stringify(bot.exclusiveMcpServers)
      ? { exclusiveMcpServers }
      : {}),
  };
}

export function editBotConfig(
  state: WorkbenchState,
  bot: Bot,
  edits: Partial<BotConfig>,
): WorkbenchState {
  const base = botForm(bot);
  const { avatar, ...fields } = { ...state.config, ...edits };
  const config: Partial<BotConfig> = Object.fromEntries(
    Object.entries(fields).filter(
      ([key, value]) => JSON.stringify(base[key as keyof BotForm]) !== JSON.stringify(value),
    ),
  );
  if (avatar && !sameAvatar(botAvatarOrDefault(bot), avatar)) config.avatar = avatar;
  return { ...state, config };
}

export function reconcileBotConfig(
  current: WorkbenchState,
  bot: Bot,
  submitted: Partial<BotConfig>,
  avatarConfirmed = true,
) {
  const config = { ...current.config };
  for (const key of Object.keys(submitted) as (keyof BotConfig)[]) {
    if (key === "avatar" && !avatarConfirmed) continue;
    if (current.config[key] === submitted[key]) delete config[key];
  }
  return editBotConfig({ ...current, config }, bot, {});
}

function refreshBotConfig(registry: AtomRegistry.AtomRegistry, id: EnvironmentId, bot: Bot) {
  registry.refresh(botDirectory(id));
  registry.refresh(botDetail(id, bot.id));
  refreshProjection(registry, id, (feed) => {
    const shown = feed.bots.get(bot.id);
    return (
      shown?.updatedAt.toString() === bot.updatedAt.toString() &&
      sameAvatar(botAvatarOrDefault(shown), botAvatarOrDefault(bot))
    );
  });
}

export function useSaveBotConfig(id: EnvironmentId, bot: Bot, workbench: BotWorkbench) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.update, id);
  const execute = useAtomCommand(botCommands.update, { reportFailure: false });
  const patch = useAtomValue(workbench, (state) => state.config);
  const avatar = useBotAvatarAccess(id, guard.allowed);
  const base = botForm(bot);
  const runtimeMode = useBotRuntimeMode(id, { ...base, ...patch });
  return {
    ...guard,
    runtimeModeSupported: runtimeMode.supported,
    avatar,
    async save() {
      const patch = registry.get(workbench).config;
      if (patch.name !== undefined && !patch.name.trim()) return undefined;
      const value = { ...base, ...patch };
      if (
        !botRuntimeMode(
          value.runtimeMode,
          value.model?.instanceId,
          registry.get(environmentPresentations.providersByEnvironmentAtom).get(id),
        ).supported
      )
        return undefined;
      const input = configChanges(bot, patch);
      if (Object.keys(input).length === 1) {
        registry.update(workbench, (current) => reconcileBotConfig(current, bot, patch));
        return true as const;
      }
      const result = await guard.run(bot.id, () => {
        if (input.avatar && !acceptsAvatar(registry, id)) return Promise.resolve(undefined);
        return execute({ environmentId: id, input });
      });
      if (result?._tag === "Success") {
        const confirmed =
          !input.avatar ||
          !patch.avatar ||
          sameAvatar(botAvatarOrDefault(result.value), avatarReceipt(patch.avatar));
        registry.update(workbench, (current) =>
          reconcileBotConfig(current, result.value, patch, confirmed),
        );
        refreshBotConfig(registry, id, result.value);
        if (!confirmed) return false as const;
      }
      return result;
    },
  };
}

export function useSaveBotMemory(id: EnvironmentId, botId: BotId, workbench: BotWorkbench) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.memory, id);
  const execute = useAtomCommand(botCommands.memory, { reportFailure: false });
  return {
    ...guard,
    async save(file: BotMemoryFile) {
      const draft = registry.get(workbench).memory[file];
      if (
        !draft ||
        draft.conflict ||
        !draft.base.writable ||
        memoryBytes(draft.text) > memoryLimits[file]
      )
        return;
      const query = botMemoryRead({ environmentId: id, input: { botId, file } });
      const current = AsyncResult.getOrElse(registry.get(query), () => null)?.find(
        (document) => document.file === file,
      );
      if (current && current.revision !== draft.base.revision) return;
      const result = await guard.run(memoryKey(botId, file), () =>
        execute({
          environmentId: id,
          input: { botId, file, content: draft.text, baseRevision: draft.base.revision },
        }),
      );
      if (result?._tag === "Success") {
        registry.update(workbench, (state) => ({
          ...state,
          memory: {
            ...state.memory,
            [file]: memoryReceipt(state.memory[file], draft.text, result.value),
          },
        }));
        registry.refresh(query);
      } else if (result?._tag === "Failure") {
        const error = Option.getOrNull(Cause.findErrorOption(result.cause));
        if (error && "code" in error && error.code === "memory_conflict") {
          registry.update(workbench, (state) => {
            const latest = state.memory[file];
            return latest
              ? { ...state, memory: { ...state.memory, [file]: { ...latest, conflict: true } } }
              : state;
          });
          registry.refresh(query);
        }
      }
      return result;
    },
  };
}

export function setMemoryDraft(
  state: WorkbenchState,
  file: BotMemoryFile,
  document: BotMemoryDocument,
  text: string,
) {
  const draft = state.memory[file] ?? { base: document, text };
  return {
    ...state,
    memory: {
      ...state.memory,
      [file]: text === draft.base.content ? undefined : { ...draft, text },
    },
  };
}

export function useBotDrafts(workbench: BotWorkbench) {
  const registry = useContext(RegistryContext);
  const [state, set] = useBotWorkbench(workbench);
  return {
    state,
    set,
    dirty:
      Object.keys(state.config).length > 0 ||
      memoryFiles.some((file) => state.memory[file] !== undefined),
    clear() {
      registry.update(workbench, (current) => ({ ...current, config: {}, memory: {} }));
    },
  };
}

export function botErrorCode(cause: Cause.Cause<unknown>) {
  const error = Option.getOrNull(Cause.findErrorOption(cause));
  return typeof error === "object" && error && "code" in error ? error.code : null;
}

export const templateIds = ["colab", "drive", "manager", "blank"] as const;
export type BotTemplate = (typeof templateIds)[number];
export const templateRole = {
  colab: "specialist",
  drive: "specialist",
  manager: "project",
  blank: null,
} as const;

export function mergeTemplate(
  form: BotForm,
  template: Partial<BotForm>,
  edited: ReadonlySet<keyof BotForm>,
) {
  return {
    ...form,
    ...(!edited.has("name") ? { name: template.name ?? "" } : {}),
    ...(!edited.has("slug") ? { slug: template.slug ?? "" } : {}),
    ...(!edited.has("description") ? { description: template.description ?? "" } : {}),
  };
}

const firstRunCursor = "";
export function botRunPage(id: EnvironmentId, botId: BotId, before: string) {
  return botListRuns({
    environmentId: id,
    input: { botId, limit: 20, ...(before ? { before } : {}) },
  });
}
const runPages = Atom.family((key: string) => {
  const [id, botId, ...cursors] = JSON.parse(key) as [EnvironmentId, BotId, ...string[]];
  return Atom.make((get) =>
    [firstRunCursor, ...cursors].map((cursor) => get(botRunPage(id, botId, cursor))),
  ).pipe(Atom.setIdleTTL(0));
});
export const botRunPages = (id: EnvironmentId, botId: BotId, cursors: readonly string[]) =>
  runPages(JSON.stringify([id, botId, ...cursors]));

type SidebarRunRequest = { environmentId: EnvironmentId; botId: BotId; cursors: readonly string[] };
const sidebarRunPages = Atom.family((key: string) => {
  const requests = JSON.parse(key) as SidebarRunRequest[];
  return Atom.make((get) =>
    requests.map(({ environmentId, botId, cursors }) =>
      get(botRunPages(environmentId, botId, cursors)),
    ),
  ).pipe(Atom.setIdleTTL(0));
});

export function mergeRunPages(pages: readonly (readonly BotRun[])[], events: Iterable<BotRun>) {
  const byId = new Map<BotRunId, BotRun>();
  for (const page of pages)
    for (const run of page) byId.set(run.id, mergeRun(byId.get(run.id), run));
  for (const run of events) byId.set(run.id, mergeRun(byId.get(run.id), run));
  return [...byId.values()].sort(
    (a, b) =>
      DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt) ||
      b.id.localeCompare(a.id),
  );
}

export type DeleteTarget = { bot: Bot; impact: BotDeleteImpact; approvalId?: BotApprovalId };
export type DeleteNotice = { name: string; result: "rejected" | "deleted" | "cleanup-unknown" };

export function useBotDeleteDecision(
  environmentId: EnvironmentId,
  target: DeleteTarget,
  confirmed = true,
) {
  const registry = useContext(RegistryContext);
  const m = useMessages();
  const gt = useGT();
  const resolve = useAtomCommand(botCommands.resolve, { reportFailure: false });
  const direct = useAtomCommand(botCommands.delete, { reportFailure: false });
  const approvalGuard = useBotCommand(botCommands.resolve, environmentId);
  const directGuard = useBotCommand(botCommands.delete, environmentId);
  const { bot, approvalId, impact } = target;
  const guard = approvalId ? approvalGuard : directGuard;
  const operation = useRef<{ controller: AbortController; submitted: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 确认状态失效或卸载时，中止仍在等待 RPC 预检的操作。
  useLayoutEffect(() => {
    if (!confirmed) return;
    return () => operation.current?.controller.abort();
  }, [confirmed]);
  return {
    allowed: guard.allowed,
    busy: guard.busy.has(bot.id),
    submitting,
    cancel() {
      if (operation.current?.submitted) return false;
      operation.current?.controller.abort();
      return true;
    },
    async decide(
      decision: "approve" | "reject",
    ): Promise<{ error?: string; notice?: DeleteNotice }> {
      if (!confirmed) return {};
      const pending = { controller: new AbortController(), submitted: false };
      const result = await guard.run(bot.id, async (canWrite) => {
        operation.current = pending;
        const session = registry.get(botSession(environmentId));
        const approvals = pendingBotApprovals(environmentId);
        const detail = botDetail(environmentId, bot.id);
        const refresh = () => {
          registry.refresh(approvals);
          registry.refresh(detail);
          registry.refresh(botDirectory(environmentId));
        };
        const queryOptions = { refresh: true, reportFailure: false };
        const request = approvalId
          ? await executeAtomQuery(registry, approvals, queryOptions)
          : null;
        const shown =
          request?._tag === "Success"
            ? request.value.find(({ approval }) => approval.id === approvalId)
            : null;
        const current = approvalId ? null : await executeAtomQuery(registry, detail, queryOptions);
        if (operation.current !== pending || pending.controller.signal.aborted || !canWrite())
          return {};
        const record =
          current?._tag === "Success" && current.value.kind === "bot" ? current.value : null;
        const feed = registry.get(botFeed(environmentId));
        const sameImpact = (value: BotDeleteImpact) =>
          value.botId === bot.id &&
          value.memoryBytes === impact.memoryBytes &&
          value.memoryFiles === impact.memoryFiles &&
          value.threadCount === impact.threadCount &&
          value.runCount === impact.runCount &&
          value.homeThreadId === impact.homeThreadId;
        const valid = approvalId
          ? shown &&
            shown.approval.status === "pending" &&
            shown.targetBot.id === bot.id &&
            shown.targetBot.updatedAt.toString() === bot.updatedAt.toString() &&
            feed?.approvals.has(approvalId) &&
            (decision === "reject" || sameImpact(shown.impact))
          : decision === "approve" &&
            record &&
            record.bot.id === bot.id &&
            record.bot.updatedAt.toString() === bot.updatedAt.toString() &&
            sameImpact(record.deleteImpact) &&
            record.pendingApprovalCount === 0 &&
            ![...(feed?.approvals.values() ?? [])].some(
              (approval) => approval.targetBotId === bot.id,
            );
        if (!valid) {
          refresh();
          return {
            error: gt`The target or approval changed. Review the latest details and try again.`,
          };
        }
        pending.submitted = true;
        setSubmitting(true);
        function applyDeletion() {
          registry.update(feedState(environmentId), (frame) => {
            if (!frame) return frame;
            const feed = removeDeletedBot(frame.feed, bot.id);
            return { ...frame, feed };
          });
        }
        if (approvalId) {
          const result = await resolve({ environmentId, input: { approvalId, decision } });
          if (registry.get(botSession(environmentId)) !== session) return {};
          refresh();
          if (result._tag === "Failure")
            return { error: formatEnvironmentQueryError(result.cause, m) };
          const { approval, deletedBotId, directoryCleaned } = result.value;
          if (approval.id === approvalId && approval.targetBotId === bot.id) {
            if (decision === "reject" && approval.status === "rejected" && deletedBotId === null) {
              refreshProjection(registry, environmentId, (feed) => !feed.approvals.has(approvalId));
              return { notice: { name: bot.name, result: "rejected" } satisfies DeleteNotice };
            }
            if (
              decision === "approve" &&
              approval.status === "approved" &&
              deletedBotId === bot.id
            ) {
              applyDeletion();
              return {
                notice: {
                  name: bot.name,
                  result: directoryCleaned === true ? "deleted" : "cleanup-unknown",
                } satisfies DeleteNotice,
              };
            }
          }
        } else {
          const result = await direct({ environmentId, input: { botId: bot.id } });
          if (registry.get(botSession(environmentId)) !== session) return {};
          refresh();
          if (result._tag === "Failure")
            return { error: formatEnvironmentQueryError(result.cause, m) };
          if (result.value.deleted && result.value.botId === bot.id) {
            applyDeletion();
            return {
              notice: {
                name: bot.name,
                result: result.value.directoryCleaned ? "deleted" : "cleanup-unknown",
              } satisfies DeleteNotice,
            };
          }
        }
        return {
          error: gt`The server did not confirm the deletion decision. Review the latest state.`,
        };
      });
      if (operation.current === pending) {
        operation.current = null;
        if (pending.submitted) setSubmitting(false);
      }
      return result ?? {};
    },
  };
}

type SidebarFeedStatus = "unknown" | "syncing" | "ready" | "failed" | "offline" | "hidden";

const sidebarFeedStatus = Atom.family((id: EnvironmentId) =>
  Atom.make((get): SidebarFeedStatus => {
    const session = get(botSession(id));
    if (!session.known) return "unknown";
    if (!session.readable || get(unsupportedSession(id)) === session) return "hidden";
    if (!get(environmentSummaries.connectedEnvironmentIdsAtom).includes(id) || !session.transport)
      return "offline";
    get(botLive(id));
    if (get(botFeed(id))) return "ready";
    return get(failedBotSession(id)) === session ? "failed" : "syncing";
  }).pipe(Atom.setIdleTTL(0)),
);

const botBindings = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => get(botFeed(id))?.bindings).pipe(Atom.setIdleTTL(0)),
);
const botBindingKeys = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const bindings = get(botBindings(id));
    return bindings && new Set(bindings.keys());
  }).pipe(Atom.setIdleTTL(0)),
);
const retainedBindings = Atom.family((id: EnvironmentId) =>
  Atom.make((get): { identity: string; keys: ReadonlySet<ThreadId> } | null => {
    const session = get(botSession(id));
    const bindings = get(botBindingKeys(id));
    const previous = Option.getOrNull(
      get.self<{
        identity: string;
        keys: ReadonlySet<ThreadId>;
      } | null>(),
    );
    if (!session.readable || !session.identity) return null;
    const sameIdentity = previous?.identity === session.identity ? previous : null;
    return bindings ? { identity: session.identity, keys: bindings } : sameIdentity;
  }).pipe(Atom.setIdleTTL(0)),
);

interface SidebarBindingIndex {
  status: SidebarFeedStatus;
  bindings: Pick<ReadonlySet<ThreadId>, "has"> | undefined;
}

const sidebarBindingIndex = Atom.family((id: EnvironmentId) =>
  Atom.make((get): SidebarBindingIndex => {
    const status = get(sidebarFeedStatus(id));
    const cached = get(retainedBindings(id));
    return { status, bindings: status === "hidden" ? undefined : cached?.keys };
  }).pipe(
    Atom.withEquality<SidebarBindingIndex>(
      (a, b) => a.status === b.status && a.bindings === b.bindings,
    ),
    Atom.setIdleTTL(0),
  ),
);
const sidebarBindingIndexes = Atom.family((key: string) => {
  const ids = JSON.parse(key) as EnvironmentId[];
  return Atom.make((get) => new Map(ids.map((id) => [id, get(sidebarBindingIndex(id))]))).pipe(
    Atom.setIdleTTL(0),
  );
});

export function partitionBotThreads(
  shells: readonly EnvironmentThreadShell[],
  index: ReadonlyMap<EnvironmentId, SidebarBindingIndex>,
  route: ScopedThreadRef | null,
) {
  const routeState = route && index.get(route.environmentId);
  const canRevealRoute =
    !routeState ||
    routeState.status === "hidden" ||
    (routeState.status === "ready" && route !== null && !routeState.bindings?.has(route.threadId));
  return {
    threads: shells.filter((shell) => {
      const source = index.get(shell.environmentId);
      return (
        (source?.status !== "syncing" || source.bindings !== undefined) &&
        !source?.bindings?.has(shell.id)
      );
    }),
    canRevealRoute,
  };
}

export function useBotSidebarPartition(isSearchingThreads: boolean, route: ScopedThreadRef | null) {
  const shells = useQuietThreadShells(isSearchingThreads);
  const connected = useConnectedEnvironmentIds();
  const identities = useEnvironmentIdentities();
  const primary = usePrimaryEnvironmentId();
  const ids = [
    ...new Set([
      ...(route ? [route.environmentId] : []),
      ...(primary ? [primary] : []),
      ...connected,
      ...identities.map(({ environmentId }) => environmentId),
    ]),
  ];
  const index = useAtomValue(sidebarBindingIndexes(JSON.stringify(ids)));
  const { threads, canRevealRoute } = partitionBotThreads(shells, index, route);
  return { threads, canRevealRoute, botSection: { shells, ids, route } };
}

export const BOT_SIDEBAR_FOLDS_KEY = "t3code:sidebar:bot-folds:v1";
const BotSidebarFolds = Schema.Struct({
  collapsed: Schema.Boolean,
  cards: Schema.Array(Schema.Tuple([EnvironmentId, BotId, Schema.Boolean])),
});
type BotSidebarFolds = typeof BotSidebarFolds.Type;
const defaultBotSidebarFolds: BotSidebarFolds = { collapsed: false, cards: [] };
const maxBotSidebarCards = 200;

type BotSidebarFoldUpdate = (previous: BotSidebarFolds) => BotSidebarFolds;
interface BotSidebarFoldSnapshot {
  folds: BotSidebarFolds;
  failedWriteBase?: BotSidebarFolds;
}

export function readBotSidebarFolds(fallback = defaultBotSidebarFolds): BotSidebarFolds {
  try {
    const stored = getLocalStorageItem(BOT_SIDEBAR_FOLDS_KEY, BotSidebarFolds);
    return stored
      ? { ...stored, cards: stored.cards.slice(-maxBotSidebarCards) }
      : defaultBotSidebarFolds;
  } catch {
    return fallback;
  }
}

function refreshBotSidebarFolds(snapshot: BotSidebarFoldSnapshot): BotSidebarFoldSnapshot {
  const { folds, failedWriteBase } = snapshot;
  const stored = readBotSidebarFolds(failedWriteBase ?? folds);
  // 存储内容未变时，保留上次写入失败后仍在使用的内存偏好。
  if (failedWriteBase && JSON.stringify(stored) === JSON.stringify(failedWriteBase)) {
    return snapshot;
  }
  return { folds: stored };
}

export function updateBotSidebarFolds(
  snapshot: BotSidebarFoldSnapshot,
  update: BotSidebarFoldUpdate,
): BotSidebarFoldSnapshot {
  const current = refreshBotSidebarFolds(snapshot);
  const folds = update(current.folds);
  try {
    setLocalStorageItem(BOT_SIDEBAR_FOLDS_KEY, folds, BotSidebarFolds);
    return { folds };
  } catch {
    return { folds, failedWriteBase: current.failedWriteBase ?? current.folds };
  }
}

export function useBotSidebarFolds() {
  const [snapshot, setSnapshot] = useState<BotSidebarFoldSnapshot>(() => ({
    folds: readBotSidebarFolds(),
  }));
  const latest = useRef(snapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 订阅其他窗口对折叠偏好的存储变更。
  useLayoutEffect(
    () =>
      subscribeLocalStorageKey(BOT_SIDEBAR_FOLDS_KEY, () => {
        latest.current = refreshBotSidebarFolds(latest.current);
        setSnapshot(latest.current);
      }),
    [],
  );

  function update(change: BotSidebarFoldUpdate) {
    latest.current = updateBotSidebarFolds(latest.current, change);
    setSnapshot(latest.current);
  }

  return [snapshot.folds, update] as const;
}

export function withBotSidebarCardExpanded(
  folds: BotSidebarFolds,
  environmentId: EnvironmentId,
  botId: BotId,
  expanded: boolean,
): BotSidebarFolds {
  const others = folds.cards.filter(([env, bot]) => env !== environmentId || bot !== botId);
  const cards = [...others, [environmentId, botId, expanded] as const];
  return {
    ...folds,
    cards: cards.slice(-maxBotSidebarCards),
  };
}

interface SidebarEnvironmentFeed {
  id: EnvironmentId;
  status: SidebarFeedStatus;
  feed: Feed | null;
  canCreate: boolean;
  identity: string | null;
}

const sidebarEnvironmentFeed = Atom.family((id: EnvironmentId) =>
  Atom.make((get): SidebarEnvironmentFeed => {
    const status = get(sidebarFeedStatus(id));
    const feed = status === "ready" || status === "offline" ? get(botFeed(id)) : null;
    return {
      id,
      status,
      feed,
      canCreate: status === "ready" && get(botCommands.create.permissionAtom(id)),
      identity: get(botSession(id)).identity,
    };
  }).pipe(
    Atom.withEquality<SidebarEnvironmentFeed>(
      (a, b) =>
        a.status === b.status &&
        a.canCreate === b.canCreate &&
        a.identity === b.identity &&
        a.feed?.bots === b.feed?.bots &&
        a.feed?.bindings === b.feed?.bindings &&
        a.feed?.approvals === b.feed?.approvals &&
        a.feed?.runs === b.feed?.runs &&
        a.feed?.unobservedActiveRuns === b.feed?.unobservedActiveRuns,
    ),
    Atom.setIdleTTL(0),
  ),
);
const sidebarEnvironmentFeeds = Atom.family((key: string) => {
  const ids = JSON.parse(key) as EnvironmentId[];
  return Atom.make((get) => ids.map((id) => get(sidebarEnvironmentFeed(id)))).pipe(
    Atom.setIdleTTL(0),
  );
});

export function useBotSidebarFeeds(ids: readonly EnvironmentId[]) {
  const registry = useContext(RegistryContext);
  return {
    environments: useAtomValue(sidebarEnvironmentFeeds(JSON.stringify(ids))),
    retry(id: EnvironmentId) {
      registry.set(failedBotSession(id), null);
      registry.refresh(subscription({ environmentId: id, input: {} }));
    },
  };
}

type SidebarHistoryRequest = SidebarRunRequest & { identity: string };
type SidebarHistoryPages = Atom.Type<ReturnType<typeof botRunPages>>;

export function useBotSidebarHistory(environments: readonly SidebarEnvironmentFeed[]) {
  const registry = useContext(RegistryContext);
  const [requested, setRequested] = useState<readonly SidebarHistoryRequest[]>([]);
  const byId = new Map(environments.map((environment) => [environment.id, environment]));
  const retained = requested.filter(({ environmentId, identity, botId }) => {
    const environment = byId.get(environmentId);
    return (
      environment?.identity === identity &&
      environment.status !== "hidden" &&
      environment.status !== "unknown" &&
      (!environment.feed || environment.feed.bots.has(botId))
    );
  });
  if (retained.length !== requested.length) setRequested(retained);
  const live = retained.filter(({ environmentId }) => byId.get(environmentId)?.status === "ready");
  const results = useAtomValue(
    sidebarRunPages(
      JSON.stringify(
        live.map(({ environmentId, botId, cursors }) => ({ environmentId, botId, cursors })),
      ),
    ),
  );
  const byEnvironment = new Map<
    EnvironmentId,
    Map<BotId, { request: SidebarHistoryRequest; pages: SidebarHistoryPages }>
  >();
  for (const [index, request] of live.entries()) {
    const pages = results[index];
    if (!pages) continue;
    const entries = byEnvironment.get(request.environmentId) ?? new Map();
    entries.set(request.botId, { request, pages });
    byEnvironment.set(request.environmentId, entries);
  }

  return {
    records(id: EnvironmentId) {
      return new Map(
        [...(byEnvironment.get(id) ?? [])].map(([botId, { pages }]) => [
          botId,
          pages.map((page) => AsyncResult.getOrElse(page, () => null)?.runs ?? []),
        ]),
      );
    },
    controls(environmentId: EnvironmentId, botId: BotId) {
      const environment = byId.get(environmentId);
      const { request, pages } = byEnvironment.get(environmentId)?.get(botId) ?? {};
      const last = pages?.at(-1);
      const next = last?._tag === "Success" ? last.value.nextBefore : null;
      const failed = pages?.findIndex((page) => page._tag === "Failure") ?? -1;
      const identity = environment?.status === "ready" ? environment.identity : null;
      return {
        loading: pages?.some(({ waiting }) => waiting) ?? false,
        retry:
          failed >= 0
            ? () =>
                registry.refresh(
                  botRunPage(environmentId, botId, request?.cursors[failed - 1] ?? ""),
                )
            : undefined,
        load:
          identity && (!request || (next && !request.cursors.includes(next)))
            ? () => {
                setRequested((current) => [
                  ...current.filter(
                    (row) => row.environmentId !== environmentId || row.botId !== botId,
                  ),
                  {
                    environmentId,
                    identity,
                    botId,
                    cursors: request && next ? [...request.cursors, next] : [],
                  },
                ]);
              }
            : undefined,
      };
    },
  };
}

const sidebarStatusRank = {
  needs_you: 0,
  working: 1,
  failed: 2,
  limited: 2,
  completed: 3,
  cancelled: 3,
  idle: 3,
  unknown: 4,
} as const;

type BotSidebarThreadStatus = keyof typeof sidebarStatusRank;

function lastActivity(...values: (number | undefined)[]) {
  const known = values.filter(
    (value): value is number => value !== undefined && Number.isFinite(value),
  );
  return known.length > 0 ? Math.max(...known) : null;
}

function timestamp(value: string | null | undefined) {
  return value ? Date.parse(value) : undefined;
}

function runTime(value: BotRun["startedAt"] | undefined) {
  return value ? DateTime.toEpochMillis(value) : undefined;
}

function activeShell(shell: EnvironmentThreadShell) {
  const status = resolveThreadListStatus(shell);
  return (
    status === "preparing" ||
    status === "working" ||
    (status === "waiting" && shell.runtime?.status !== "idle") ||
    (resolveThreadRequest(shell) !== null &&
      (shell.remoteWorking ||
        (shell.runtime !== null &&
          ["queued", "preparing", "starting", "running", "waiting"].includes(
            shell.runtime.status,
          ))))
  );
}

function sidebarThread(
  binding: BotThreadBinding,
  bot: Bot,
  shell: EnvironmentThreadShell | undefined,
  run: BotRun | undefined,
  online: boolean,
) {
  const working =
    online && (Boolean(run && isActiveRun(run)) || Boolean(shell && activeShell(shell)));
  const needsYou = Boolean(shell && resolveThreadRequest(shell));
  const status = shell ? resolveThreadListStatus(shell) : null;
  const settled = shell?.latestRun?.status;
  const state: BotSidebarThreadStatus = needsYou
    ? "needs_you"
    : working
      ? "working"
      : status === "limited"
        ? "limited"
        : status === "failed" || settled === "failed" || run?.status === "failed"
          ? "failed"
          : settled === "cancelled" || settled === "interrupted" || run?.status === "cancelled"
            ? "cancelled"
            : settled === "completed" || run?.status === "completed"
              ? "completed"
              : shell
                ? "idle"
                : "unknown";
  return {
    binding,
    title: shell?.title || run?.task.trim().split("\n", 1)[0] || null,
    run,
    state,
    working,
    needsYou,
    instanceId: (shell
      ? (shell.runtime?.providerInstanceId ?? shell.modelSelection.instanceId)
      : bot.providerInstanceId) satisfies ProviderInstanceId,
    activity: lastActivity(
      timestamp(shell?.updatedAt),
      runTime(run?.finishedAt ?? run?.startedAt ?? run?.createdAt),
      runTime(binding.createdAt),
    ),
    started: working
      ? (timestamp(shell ? resolveThreadWorkingStartedAt(shell) : undefined) ??
        runTime(run?.startedAt))
      : (runTime(run?.startedAt) ?? timestamp(shell?.latestRun?.startedAt)),
    finished: runTime(run?.finishedAt) ?? timestamp(shell?.latestRun?.completedAt),
  };
}

export type BotSidebarThread = ReturnType<typeof sidebarThread>;

export function projectBotSidebar(
  id: EnvironmentId,
  feed: Feed,
  shells: readonly EnvironmentThreadShell[],
  online: boolean,
  history?: ReadonlyMap<BotId, readonly (readonly BotRun[])[]>,
) {
  const shellById = new Map(
    shells
      .filter((shell) => shell.environmentId === id && !shell.deletedAt)
      .map((shell) => [shell.id, shell]),
  );
  const byBot = new Map<BotId, BotSidebarThread[]>();
  const pending = new Map<BotId, BotDeleteApproval[]>();
  const allPending = orderedPending(feed.approvals.values());
  for (const request of allPending) {
    const own = pending.get(request.targetBotId) ?? [];
    own.push(request);
    pending.set(request.targetBotId, own);
  }
  const historical = new Map<BotId, ReadonlyMap<BotRunId, BotRun>>();
  for (const [botId, pages] of history ?? []) {
    const matchesBinding = (run: BotRun) => {
      const binding = feed.bindings.get(run.threadId);
      return run.botId === botId && binding?.botId === botId && binding.runId === run.id;
    };
    const rows = mergeRunPages(
      pages.map((page) => page.filter(matchesBinding)),
      [...feed.runs.values()].filter(matchesBinding),
    );
    historical.set(botId, new Map(rows.map((run) => [run.id, run])));
  }

  for (const binding of feed.bindings.values()) {
    const bot = feed.bots.get(binding.botId);
    if (!bot || !verifiedBinding(binding.threadId, binding, bot, null)) continue;
    const run = binding.runId
      ? (historical.get(bot.id)?.get(binding.runId) ?? feed.runs.get(binding.runId))
      : undefined;
    const thread = sidebarThread(
      binding,
      bot,
      shellById.get(binding.threadId),
      run?.botId === bot.id && run.threadId === binding.threadId ? run : undefined,
      online,
    );
    const items = byBot.get(bot.id) ?? [];
    items.push(thread);
    byBot.set(bot.id, items);
  }

  return [...feed.bots.values()].map((bot) => {
    const threads = byBot.get(bot.id) ?? [];
    const home =
      threads.find(
        ({ binding }) => binding.bindingKind === "home" && binding.threadId === bot.homeThreadId,
      ) ?? threads.find(({ binding }) => binding.bindingKind === "home");
    const tasks = threads
      .filter(({ binding }) => binding.bindingKind !== "home")
      .sort(
        (a, b) =>
          sidebarStatusRank[a.state] - sidebarStatusRank[b.state] ||
          (b.activity ?? 0) - (a.activity ?? 0) ||
          a.binding.threadId.localeCompare(b.binding.threadId),
      );
    const knownWorking = tasks.filter((task) => task.working).length;
    const knownActiveRuns = tasks.filter(
      ({ run }) => run && isActiveRun(run) && feed.runs.has(run.id),
    ).length;
    const knownHistoricalRuns = tasks.filter(
      ({ run }) => run && isActiveRun(run) && feed.unobservedRunIds.has(run.id),
    ).length;
    const tasksWorking = online
      ? Math.max(
          knownWorking,
          knownActiveRuns +
            Math.max(knownHistoricalRuns, feed.unobservedActiveRuns.get(bot.id) ?? 0),
        )
      : 0;
    const latest = [...tasks]
      .sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0))
      .find(({ run }) => run?.resultPreview?.trim() || run?.task.trim())?.run;
    return {
      bot,
      home,
      tasks,
      activity:
        lastActivity(
          home?.activity ?? undefined,
          tasks.reduce((latest, task) => Math.max(latest, task.activity ?? 0), 0) || undefined,
        ) ?? DateTime.toEpochMillis(bot.updatedAt),
      latest,
      needsYouCount: Number(home?.needsYou ?? false) + tasks.filter((task) => task.needsYou).length,
      workingCount: Number(home?.working ?? false) + tasksWorking,
      approvals: bot.role === "secretary" ? allPending : (pending.get(bot.id) ?? noPending),
    };
  });
}

export type BotSidebarCardData = ReturnType<typeof projectBotSidebar>[number];
