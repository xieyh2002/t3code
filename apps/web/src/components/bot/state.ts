import { RegistryContext, useAtomValue, useAtomSet } from "@effect/atom-react";
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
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
  type BotDeleteApproval,
  type BotDeleteImpact,
  type BotId,
  type BotMemoryDocument,
  type BotMemoryFile,
  type BotRun,
  type BotRunId,
  type BotStreamEvent,
  type BotThreadBinding,
  type BotThreadPermissions,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type RuntimeMode,
  type ServerProvider,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import type * as Rpc from "effect/rpc/Rpc";
import { useGT, useMessages } from "gt-react";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { connectionAtomRuntime } from "~/connection/runtime";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentPresentations, environmentSummaries } from "~/state/presentation";
import { formatEnvironmentQueryError } from "~/state/query";
import { environmentSession, sessionHasScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { resolveCompatibleRuntimeMode } from "../chat/runtimeModeConfig";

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
      known: auth._tag === "Success",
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
      runs: new Map(event.snapshot.runs.map((run) => [run.id, run])),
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
      if (runs.size > 100) runs.delete(runs.keys().next().value!);
      return {
        ...next,
        runs,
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

const subscription = createEnvironmentSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:bot:subscribe",
  idleTtlMs: 0,
  subscribe: (input: Rpc.Payload<SubscribeRpc>, id) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
        const map = gates(id);
        const gate = map.get(registry) ?? Semaphore.makeUnsafe(1);
        map.set(registry, gate);
        yield* gate.takeScoped(1);
        yield* Effect.acquireRelease(
          Effect.sync(() => registry.mount(feedState(id))),
          (release) => Effect.sync(release),
        );
        const repairs = yield* Queue.unbounded<void>();
        const repaired = new WeakSet<RpcSession>();
        let activeTransport: RpcSession | null = null;
        const clear = () => registry.set(feedState(id), null);
        const broken = (transport: RpcSession, cause?: Cause.Cause<unknown>) =>
          Effect.sync(() => {
            const session = registry.get(botSession(id));
            if (session.transport !== transport || !session.readable) return;
            clear();
            if (
              cause &&
              Cause.pretty(cause).includes(`Unknown request tag: ${methods.subscribe}`)
            ) {
              markBotUnsupported(registry, id, session);
            } else if (!repaired.has(transport)) {
              repaired.add(transport);
              Queue.offerUnsafe(repairs, undefined);
            }
          });
        return botTransport
          .subscribeBot(
            methods.subscribe,
            (transport) =>
              Effect.sync(() => {
                activeTransport = transport;
                clear();
                return input;
              }),
            {
              onDefect: (cause) => (activeTransport ? broken(activeTransport, cause) : Effect.void),
              onComplete: (transport) => broken(transport),
              resubscribe: Stream.fromQueue(repairs),
            },
          )
          .pipe(
            Stream.tap(([transport, event]) =>
              Effect.gen(function* () {
                const actual = Option.getOrNull(yield* SubscriptionRef.get(supervisor.session));
                const session = registry.get(botSession(id));
                if (transport !== actual || transport !== session.transport || !session.readable)
                  return;
                const frame = registry.get(feedState(id));
                const feed = frame?.session === session ? frame.feed : null;
                const next = reduceBotEvent(feed, event);
                if (next && next !== feed) registry.set(feedState(id), { session, feed: next });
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
    ),
});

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

export function useInitializeBot(id: EnvironmentId) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.ensure, id);
  const ensure = useAtomCommand(botCommands.ensure, { reportFailure: false });
  return {
    ...guard,
    async initialize() {
      const result = await guard.run("create", () => ensure({ environmentId: id, input: {} }));
      if (!result) return;
      registry.refresh(botDirectory(id));
      if (result._tag === "Success")
        refreshProjection(registry, id, (feed) => feed.bots.has(result.value.id));
      return result;
    },
  };
}

export function useOpenBotHome(id: EnvironmentId, botId: BotId) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.open, id);
  const open = useAtomCommand(botCommands.open, { reportFailure: false });
  const key = `home:${botId}`;
  return {
    allowed: guard.allowed,
    busy: guard.busy.has(key),
    async open() {
      const result = await guard.run(key, () => open({ environmentId: id, input: { botId } }));
      if (result?._tag === "Success") {
        refreshProjection(
          registry,
          id,
          (feed) => feed.bindings.get(result.value.threadId)?.botId === botId,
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
      const result = await guard.run("create", () => create({ environmentId: id, input }));
      if (!result) return;
      registry.refresh(botDirectory(id));
      if (result._tag === "Success")
        refreshProjection(registry, id, (feed) => feed.bots.has(result.value.id));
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

interface WorkbenchState {
  config: Partial<BotForm>;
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

export function configChanges(bot: Bot, patch: Partial<BotForm>) {
  const draft = { ...botForm(bot), ...patch };
  const { name, description, enabled, model, runtimeMode, mcpServers, exclusiveMcpServers } = draft;
  return {
    botId: bot.id,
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
  edits: Partial<BotForm>,
): WorkbenchState {
  const base = botForm(bot);
  const config = Object.fromEntries(
    Object.entries({ ...state.config, ...edits }).filter(
      ([key, value]) => JSON.stringify(base[key as keyof BotForm]) !== JSON.stringify(value),
    ),
  );
  return { ...state, config };
}

export function useSaveBotConfig(id: EnvironmentId, bot: Bot, workbench: BotWorkbench) {
  const registry = useContext(RegistryContext);
  const guard = useBotCommand(botCommands.update, id);
  const execute = useAtomCommand(botCommands.update, { reportFailure: false });
  const patch = useAtomValue(workbench, (state) => state.config);
  const base = botForm(bot);
  const runtimeMode = useBotRuntimeMode(id, { ...base, ...patch });
  return {
    ...guard,
    runtimeModeSupported: runtimeMode.supported,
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
      if (Object.keys(input).length === 1) return true as const;
      const result = await guard.run(bot.id, () => execute({ environmentId: id, input }));
      if (result?._tag === "Success") {
        registry.update(workbench, (current) =>
          current.config === patch ? { ...current, config: {} } : current,
        );
        registry.refresh(botDirectory(id));
        registry.refresh(botDetail(id, bot.id));
        refreshProjection(
          registry,
          id,
          (feed) =>
            feed.bots.get(bot.id)?.updatedAt.toString() === result.value.updatedAt.toString(),
        );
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
          registry.update(feedState(environmentId), (frame) =>
            frame ? { ...frame, feed: removeDeletedBot(frame.feed, bot.id) } : frame,
          );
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
