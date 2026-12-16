import "~/index.css";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import { RegistryContext } from "@effect/atom-react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
  useParams,
} from "@tanstack/react-router";
import {
  AVAILABLE_CONNECTION_STATE,
  EnvironmentRegistry,
  EnvironmentSupervisor,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import type { RpcSession } from "@t3tools/client-runtime/rpc";
import {
  AssetWorkspaceAssetNotFoundError,
  BOT_AVATAR_DEFAULT,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  BotApprovalId,
  BotId,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type AssetCreateUrlInput,
  type Bot,
  type BotAvatarMimeType,
  type BotAvatarWriteInput,
  type AuthSessionState,
  type BOT_WS_RPCS,
  BotFailure,
  BotRunId,
  type BotRun,
  type BotMemoryDocument,
  type BotStreamEvent,
  type BotThreadBinding,
  type ServerProvider,
} from "@t3tools/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import type { RpcGroup } from "effect/rpc";
import { useState } from "react";
import { expect, it, vi } from "@effect/vitest";
import { page, userEvent } from "vite-plus/test/browser";
import { environmentCatalog } from "~/connection/catalog";
import { connectionAtomRuntime } from "~/connection/runtime";
import { Route as BotsRoute } from "~/routes/_chat.bots";
import { environmentPresentations, environmentSummaries } from "~/state/presentation";
import { environmentThreadShells } from "~/state/threads";
import { environmentProjects } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { environmentSession } from "~/state/session";
import { useUiStateStore } from "~/uiStateStore";
import { act, render } from "../../../test/render";
import Sidebar from "../Sidebar";
import { ToastProvider } from "../ui/toast";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { Sidebar as SidebarFrame, SidebarProvider } from "../ui/sidebar";
import {
  approval,
  binding,
  detail,
  env,
  now,
  projectTask,
  run,
  secretary,
  snapshot,
  specialist,
  threadShell,
} from "./bot.test-fixtures";
import { BotThreadBannerSlot, useBotPaletteAction } from "./entry";
import { BotAvatar } from "./BotAvatar";
import { prepareAvatarImage } from "./avatarImage";
import { BotSidebarSection } from "./BotSidebarSection";
import { BotWorkspaceHeader } from "./BotWorkspaceHeader";
import { BOT_SIDEBAR_FOLDS_KEY, botBusy, botLive, useBotSidebarPartition } from "./state";
import {
  BotOverviewIcon,
  ProjectBotIcon,
  SecretaryBotIcon,
  SpecialistBotIcon,
  roleColors,
} from "./BotIcons";

type BotClient = RpcGroup.HandlersFrom<(typeof BOT_WS_RPCS)[number]>;
const provider = {
  instanceId: specialist.providerInstanceId,
  driver: ProviderDriverKind.make("acpRegistry"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-10-01T12:00:00Z",
  models: [{ slug: specialist.model, name: "Showcase", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
  supportedRuntimeModes: ["approval-required", "full-access"],
} satisfies ServerProvider;
const restrictedProvider = {
  ...provider,
  instanceId: ProviderInstanceId.make("replay-restricted"),
  models: [
    { slug: "restricted-model", name: "Restricted Model", isCustom: false, capabilities: null },
  ],
  supportedRuntimeModes: ["full-access"],
} satisfies ServerProvider;

const peer = EnvironmentId.make("bot-peer");
const generalId = ProjectId.make("general");
const restrictedId = ProjectId.make("restricted");
const ordinaryId = ThreadId.make("ordinary");
const thirdBot = {
  ...specialist,
  id: BotId.make("archive-bot"),
  name: "Archive expert",
  slug: "archive-expert",
};
const secondApproval = {
  ...approval,
  id: BotApprovalId.make("delete-2"),
  targetBotId: thirdBot.id,
};
const secretaryBinding = { ...binding, threadId: secretary.homeThreadId!, botId: secretary.id };
const archivedRun: BotRun = {
  ...run,
  id: BotRunId.make("late-found-run"),
  threadId: ThreadId.make("task-archived"),
  task: "Forensic notebook review",
  status: "failed",
  startedAt: now,
  finishedAt: DateTime.makeUnsafe("2026-10-01T12:02:41Z"),
};
const archivedBinding = {
  ...projectTask,
  threadId: archivedRun.threadId,
  runId: archivedRun.id,
};
const projectFixture = (id: ProjectId, title: string) => ({
  id,
  environmentId: env,
  title,
  workspaceRoot: "/fixtures/" + id,
  defaultModelSelection: null,
  scripts: [],
  createdAt: DateTime.formatIso(now),
  updatedAt: DateTime.formatIso(now),
});
const fixture = Effect.fnUntraced(function* ({
  pending = true,
  writable = true,
  refuseMemory = false,
  delayedSnapshot = false,
  delayedReplacement = false,
  unsupported = false,
  streamDeletion = true,
  empty = false,
  tasks = false,
  secondEnvironment = false,
  controlledClock = false,
  history = false,
  scoped = false,
  severalApprovals = false,
  failFirstOpen = false,
  failAvatarUpload = false,
  oldAvatarServer = false,
  avatarAssets = false,
  existingSecretary = false,
  mintAvatar = undefined as
    | ((
        environmentId: EnvironmentId,
        resource: AssetCreateUrlInput["resource"],
      ) => string | Promise<string>)
    | undefined,
} = {}) {
  const deadline = Promise.withResolvers<() => void>();
  const replacementDeadline = Promise.withResolvers<() => void>();
  let deadlineCount = 0;
  const liveClock = yield* Clock.clockWith(Effect.succeed);
  const clock: Clock.Clock = {
    ...liveClock,
    currentTimeMillisUnsafe: () => liveClock.currentTimeMillisUnsafe(),
    currentTimeNanosUnsafe: () => liveClock.currentTimeNanosUnsafe(),
    monotonicTimeNanosUnsafe: () => liveClock.monotonicTimeNanosUnsafe(),
    sleep: (duration) =>
      Duration.toMillis(duration) === 5_000
        ? Effect.suspend(() => {
            const elapsed = Promise.withResolvers<void>();
            (deadlineCount++ === 0 ? deadline : replacementDeadline).resolve(elapsed.resolve);
            return Effect.promise(() => elapsed.promise);
          })
        : liveClock.sleep(duration),
  };
  const target = new PrimaryConnectionTarget({
    environmentId: env,
    label: "Bot workbench test",
    httpBaseUrl: "http://bot.example.test",
    wsBaseUrl: "ws://bot.example.test",
  });
  const state = yield* SubscriptionRef.make<SupervisorConnectionState>({
    ...AVAILABLE_CONNECTION_STATE,
    desired: true,
    network: "online",
    phase: "connected",
  });
  const events = yield* Queue.unbounded<BotStreamEvent | null>();
  const stopped = Promise.withResolvers<void>();
  const firstFrame = Promise.withResolvers<void>();
  const previousFrame = Promise.withResolvers<void>();
  let preflight: {
    kind: "detail" | "approval";
    started: PromiseWithResolvers<void>;
    resume: PromiseWithResolvers<void>;
  } | null = null;
  let revision = delayedReplacement ? 7 : 1;
  let rows = empty
    ? []
    : severalApprovals
      ? [...snapshot.snapshot.bots, { bot: thirdBot, activeRunCount: 0, pendingApprovalCount: 1 }]
      : snapshot.snapshot.bots;
  let deleteApprovals = pending ? (severalApprovals ? [approval, secondApproval] : [approval]) : [];
  let failHistory = history;
  const repairs = Promise.withResolvers<void>();
  const replacementRetried = Promise.withResolvers<void>();
  const initialSubscription = Promise.withResolvers<void>();
  const taskBindings = [
    projectTask,
    ...[1, 2, 3, 4].map((index): BotThreadBinding => ({
      ...projectTask,
      threadId: ThreadId.make("delegated-" + index),
      bindingKind: "delegated_run",
      runId: null,
    })),
  ];
  let bindings = empty
    ? []
    : [
        ...snapshot.snapshot.bindings,
        ...(tasks ? taskBindings : []),
        ...(history ? [archivedBinding] : []),
        ...(severalApprovals ? [secretaryBinding] : []),
      ];
  const visibleShells = tasks
    ? [
        threadShell(binding.threadId, {
          title: "Notebook Home",
          ...(scoped
            ? {
                projectId: restrictedId,
                pinnedAt: DateTime.formatIso(now),
                group: { id: "shared-group", name: "Fixture shared group" },
                lineage: {
                  parentThreadId: ordinaryId,
                  rootThreadId: ordinaryId,
                  relationshipToParent: "subagent",
                },
              }
            : {}),
        }),
        threadShell(ordinaryId, {
          title: "Regular thread",
          ...(scoped
            ? {
                projectId: generalId,
                pinnedAt: DateTime.formatIso(now),
                group: { id: "shared-group", name: "Fixture shared group" },
              }
            : {}),
        }),
        ...(scoped
          ? [
              threadShell(ThreadId.make("outside-scope"), {
                projectId: restrictedId,
                title: "Outside scope",
              }),
            ]
          : []),
        ...taskBindings.map(({ threadId }, index) =>
          threadShell(threadId, { title: "Notebook task " + (index + 1) }),
        ),
      ]
    : [];
  const opened: string[] = [];
  let ensured = 0;
  let failUpload = failAvatarUpload;
  const ensureRequests: Parameters<BotClient["bot.ensureSecretary"]>[0][] = [];
  const assetRequests: {
    environmentId: EnvironmentId;
    resource: AssetCreateUrlInput["resource"];
  }[] = [];
  const images = new Map<string, string>();

  function createUrl(environmentId: EnvironmentId, { resource }: AssetCreateUrlInput) {
    return Effect.gen(function* () {
      assetRequests.push({ environmentId, resource });
      if (oldAvatarServer) return yield* new AssetWorkspaceAssetNotFoundError({ resource });
      const relativeUrl = mintAvatar
        ? yield* Effect.promise(() => Promise.resolve(mintAvatar(environmentId, resource)))
        : resource._tag === "bot-avatar"
          ? (images.get(resource.revision) ?? "/fixture-avatar")
          : "/fixture-avatar";
      return { relativeUrl, expiresAt: 2_000_000_000_000 };
    });
  }

  function storeAvatar(input: BotAvatarWriteInput): Bot["avatar"] {
    if (input.kind !== "custom") return input;
    const [header, body] = input.dataUrl.split(",");
    const revision = bytesToHex(
      sha256(Uint8Array.from(atob(body!), (character) => character.charCodeAt(0))).subarray(0, 8),
    );
    const mimeType = header!.slice(5, -7) as BotAvatarMimeType;
    images.set(revision, input.dataUrl);
    return { kind: "custom", revision, mimeType };
  }

  function publishBot(bot: Bot) {
    rows = rows.some((row) => row.bot.id === bot.id)
      ? rows.map((row) => (row.bot.id === bot.id ? { ...row, bot } : row))
      : [...rows, { bot, activeRunCount: 0, pendingApprovalCount: 0 }];
    Queue.offerUnsafe(events, { type: "bot.updated", bot, revision: ++revision });
  }
  let approvalReads = 0;

  let reads = 0;
  let peak = 0;
  let subscriptions = 0;
  let attempts = 0;
  let found = 0;
  const resolveRequests: Parameters<BotClient["bot.resolveDeleteApproval"]>[0][] = [];
  const directRequests: Parameters<BotClient["bot.delete"]>[0][] = [];
  const writeRequests: Parameters<BotClient["bot.memoryWrite"]>[0][] = [];
  const runRequests: Parameters<BotClient["bot.listRuns"]>[0][] = [];
  const createRequests: Parameters<BotClient["bot.create"]>[0][] = [];
  const updateRequests: Parameters<BotClient["bot.update"]>[0][] = [];
  const earlier: BotRun = {
    ...run,
    id: BotRunId.make("earlier-run"),
    threadId: ThreadId.make("deleted-execution"),
    task: "Read an older notebook",
    status: "completed",
  };
  let document: BotMemoryDocument = {
    botId: specialist.id,
    file: "core_memory",
    bytes: 12,
    content: "Initial text",
    writable: true,
    updatedAt: null,
    revision: "revision-1",
  };
  function waitPreflight(kind: "detail" | "approval") {
    return Effect.suspend(() => {
      const held = preflight;
      if (held?.kind !== kind) return Effect.void;
      preflight = null;
      held.started.resolve();
      return Effect.promise(() => held.resume.promise);
    });
  }
  const client = {
    "bot.list": () => Effect.sync(() => rows),
    "bot.get": (input) =>
      (input.kind === "bot" ? waitPreflight("detail") : Effect.void).pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (input.kind === "thread") {
              found += 1;
              const exists = input.threadId === binding.threadId;
              return {
                kind: "thread" as const,
                threadId: input.threadId,
                binding: exists ? binding : null,
                bot: exists
                  ? (rows.find(({ bot }) => bot.id === specialist.id)?.bot ?? specialist)
                  : null,
                permissions: null,
              };
            }
            const bot = rows.find(({ bot }) => bot.id === input.botId)?.bot;
            if (!bot) throw new Error("Missing test Bot");
            return detail(
              bot,
              deleteApprovals.some(({ targetBotId }) => targetBotId === bot.id) ? 1 : 0,
            );
          }),
        ),
      ),
    "bot.subscribe": () =>
      Stream.suspend(() => {
        attempts++;
        if (attempts === 1) initialSubscription.resolve();
        if (attempts === 2) repairs.resolve();
        if (attempts === 3) replacementRetried.resolve();
        if (unsupported) return Stream.die("Unknown request tag: bot.subscribe");
        subscriptions++;
        peak = Math.max(peak, subscriptions);
        const replacement = delayedReplacement && attempts > 1;
        const snapshotRevision = replacement ? 1 : revision;
        const updates =
          delayedReplacement && !replacement
            ? Stream.fromEffect(Effect.promise(() => previousFrame.promise)).pipe(
                Stream.map(() => ({ ...snapshot, revision: snapshotRevision + 1 })),
              )
            : Stream.fromQueue(events).pipe(Stream.takeWhile((event) => event !== null));
        return Stream.concat(
          Stream.fromEffect(
            (delayedSnapshot || replacement
              ? Effect.promise(() => firstFrame.promise)
              : Effect.void
            ).pipe(
              Effect.map(
                () =>
                  ({
                    type: "snapshot",
                    revision: snapshotRevision,
                    snapshot: {
                      ...snapshot.snapshot,
                      revision: snapshotRevision,
                      bots: replacement
                        ? [{ bot: thirdBot, activeRunCount: 0, pendingApprovalCount: 0 }]
                        : rows,
                      bindings: replacement ? [] : bindings,
                      deleteApprovals: replacement ? [] : deleteApprovals,
                      runs: history
                        ? [
                            run,
                            ...Array.from({ length: 19 }, (_, index) => ({
                              ...run,
                              botId: secretary.id,
                              id: BotRunId.make("recent-" + index),
                              threadId: ThreadId.make("recent-thread-" + index),
                            })),
                          ]
                        : snapshot.snapshot.runs,
                    },
                  }) satisfies BotStreamEvent,
              ),
            ),
          ),
          updates,
        ).pipe(
          Stream.ensuring(
            Effect.sync(() => {
              subscriptions--;
              if (!subscriptions) stopped.resolve();
            }),
          ),
        );
      }),
    "bot.listRuns": (input) =>
      Effect.gen(function* () {
        runRequests.push(input);
        if (history && failHistory) {
          failHistory = false;
          return yield* new BotFailure({
            code: "not_available",
            message: "Fixture history unavailable",
          });
        }
        return input.before
          ? { runs: history ? [archivedRun] : [earlier, run], nextBefore: null }
          : { runs: [run], nextBefore: "server-cursor" };
      }),
    "bot.listDeleteApprovals": () =>
      Effect.sync(() => {
        approvalReads += 1;
      }).pipe(
        Effect.andThen(waitPreflight("approval")),
        Effect.map(() =>
          deleteApprovals.map((request) => {
            const targetBot = request.targetBotId === thirdBot.id ? thirdBot : specialist;
            return { approval: request, targetBot, impact: detail(targetBot).deleteImpact };
          }),
        ),
      ),
    "bot.ensureSecretary": (input) =>
      Effect.sync(() => {
        ensured += 1;
        ensureRequests.push(input);
        const bot =
          input.initialAvatar && !existingSecretary
            ? { ...secretary, avatar: storeAvatar(input.initialAvatar) }
            : secretary;
        publishBot(bot);
        return bot;
      }),
    "bot.openHomeThread": ({ botId }) =>
      Effect.gen(function* () {
        opened.push(botId);
        if (failFirstOpen && opened.length === 1) {
          return yield* new BotFailure({ code: "launch_failed", message: "Fixture Home failure" });
        }
        const bot = botId === secretary.id ? secretary : specialist;
        const home = { ...binding, botId, threadId: bot.homeThreadId! };
        if (!bindings.some(({ threadId }) => threadId === home.threadId)) {
          bindings = [...bindings, home];
          Queue.offerUnsafe(events, {
            type: "binding.updated",
            binding: home,
            threadId: home.threadId,
            revision: ++revision,
          });
        }
        return { threadId: home.threadId, created: true };
      }),
    "bot.create": (input) =>
      Effect.sync(() => {
        createRequests.push(input);
        const bot = {
          ...specialist,
          id: BotId.make("created-" + input.slug),
          slug: input.slug,
          name: input.name,
          role: input.role,
          avatar: input.avatar ?? BOT_AVATAR_DEFAULT,
        };
        publishBot(bot);
        return bot;
      }),
    "bot.update": (input) =>
      Effect.gen(function* () {
        updateRequests.push(input);
        if (input.avatar?.kind === "custom" && failUpload) {
          failUpload = false;
          return yield* new BotFailure({ code: "not_available", message: "Fixture upload failed" });
        }
        const { botId, avatar, name, description, enabled } = input;
        const current = rows.find(({ bot }) => bot.id === botId)?.bot ?? specialist;
        const bot = {
          ...current,
          name: name ?? current.name,
          description: description ?? current.description,
          enabled: enabled ?? current.enabled,
          avatar: avatar ? storeAvatar(avatar) : current.avatar,
        };
        publishBot(bot);
        return bot;
      }),
    "bot.resolveDeleteApproval": (input) =>
      Effect.sync(() => {
        resolveRequests.push(input);
        const original = deleteApprovals.find(({ id }) => id === input.approvalId) ?? approval;
        deleteApprovals = deleteApprovals.filter(({ id }) => id !== input.approvalId);
        const accepted = input.decision === "approve";
        const result = {
          ...original,
          status: accepted ? ("approved" as const) : ("rejected" as const),
          resolvedAt: now,
        };
        Queue.offerUnsafe(events, {
          type: "deleteApproval.updated",
          approval: result,
          revision: ++revision,
        });
        if (accepted) {
          rows = rows.filter(({ bot }) => bot.id !== original.targetBotId);
          Queue.offerUnsafe(events, {
            type: "bot.deleted",
            botId: original.targetBotId,
            revision: ++revision,
          });
        }
        return {
          approval: result,
          deletedBotId: accepted ? original.targetBotId : null,
          directoryCleaned: accepted ? false : null,
        };
      }),
    "bot.delete": (input) =>
      Effect.sync(() => {
        directRequests.push(input);
        rows = rows.filter(({ bot }) => bot.id !== input.botId);
        if (input.botId === secretary.id) deleteApprovals = [];
        if (streamDeletion) {
          Queue.offerUnsafe(events, {
            type: "bot.deleted",
            botId: input.botId,
            revision: ++revision,
          });
        }
        return { ...input, deleted: true as const, directoryCleaned: true };
      }),
    "bot.memoryRead": ({ botId, file }) =>
      Effect.sync(() => {
        reads += 1;
        return [{ ...document, botId, file: file ?? "core_memory" }];
      }),
    "bot.memoryWrite": (input) =>
      Effect.gen(function* () {
        writeRequests.push(input);
        if (refuseMemory) {
          document = { ...document, content: "Remote edit", revision: "revision-2" };
          return yield* new BotFailure({ code: "memory_conflict", message: "Remote edit" });
        }
        document = { ...document, ...input, revision: "saved" };
        return document;
      }),
  } satisfies Partial<BotClient>;
  const transport = {
    client: {
      ...client,
      "assets.createUrl": (input: AssetCreateUrlInput) => createUrl(env, input),
      "server.mcpGatewayServers": () => Effect.succeed({ enabled: true, servers: [] }),
    },
    initialConfig: Effect.never,
    subscribeServerConfig: () => Stream.never,
  } as unknown as RpcSession;
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target,
    state,
    session: yield* SubscriptionRef.make(Option.some(transport)),
    prepared: yield* SubscriptionRef.make(
      avatarAssets || mintAvatar
        ? Option.some<PreparedConnection>({
            environmentId: env,
            label: "Bot workbench test",
            httpBaseUrl: "http://bot.example.test",
            socketUrl: "ws://bot.example.test",
            httpAuthorization: null,
            target,
          })
        : Option.none<PreparedConnection>(),
    ),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const peerTarget = new PrimaryConnectionTarget({
    environmentId: peer,
    label: "Peer environment",
    httpBaseUrl: "http://peer.example.test",
    wsBaseUrl: "ws://peer.example.test",
  });
  const peerTransport = {
    ...transport,
    client: {
      ...transport.client,
      "assets.createUrl": (input: AssetCreateUrlInput) => createUrl(peer, input),
      "bot.subscribe": () =>
        Stream.concat(
          Stream.succeed({
            ...snapshot,
            snapshot: {
              ...snapshot.snapshot,
              bots: [],
              bindings: [],
              runs: [],
              deleteApprovals: [],
            },
          }),
          Stream.never,
        ),
    },
  } as RpcSession;
  const peerSupervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    ...supervisor,
    target: peerTarget,
    prepared: yield* SubscriptionRef.make(
      avatarAssets || mintAvatar
        ? Option.some<PreparedConnection>({
            environmentId: peer,
            label: "Peer environment",
            httpBaseUrl: "http://peer.example.test",
            socketUrl: "ws://peer.example.test",
            httpAuthorization: null,
            target: peerTarget,
          })
        : Option.none<PreparedConnection>(),
    ),
    session: yield* SubscriptionRef.make(Option.some(peerTransport)),
  });
  const selectSupervisor = (id: EnvironmentId) => (id === peer ? peerSupervisor : supervisor);
  const service = {
    run: (id, effect) =>
      Effect.provideService(
        effect,
        EnvironmentSupervisor.EnvironmentSupervisor,
        selectSupervisor(id),
      ),
    followStream: (id, stream) => {
      const provided = Stream.provideService(
        stream,
        EnvironmentSupervisor.EnvironmentSupervisor,
        selectSupervisor(id),
      );
      return controlledClock && id === env
        ? Stream.provideService(provided, Clock.Clock, clock)
        : provided;
    },
    stateChanges: () => SubscriptionRef.changes(state),
  } satisfies Pick<
    EnvironmentRegistry.EnvironmentRegistry["Service"],
    "run" | "followStream" | "stateChanges"
  >;
  const auth: AuthSessionState = {
    authenticated: true,
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test",
    },
    sessionId: AuthSessionId.make("bot-fixture"),
    permissions: [AuthOrchestrationReadScope, ...(writable ? [AuthOrchestrationOperateScope] : [])],
  };
  const registry = AtomRegistry.make({
    initialValues: [
      [
        connectionAtomRuntime,
        AsyncResult.success(
          Context.make(
            EnvironmentRegistry.EnvironmentRegistry,
            service as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"],
          ),
        ),
        { skipInitialRun: true },
      ],
      [
        environmentCatalog.catalogValueAtom,
        {
          isReady: true,
          entries: new Map([
            [env, { target, enabled: true, profile: Option.none() }],
            ...(secondEnvironment
              ? ([[peer, { target: peerTarget, enabled: true, profile: Option.none() }]] as const)
              : []),
          ]),
        },
        { skipInitialRun: true },
      ],
      ...(secondEnvironment
        ? ([
            [
              environmentSummaries.connectedEnvironmentIdsAtom,
              [env, peer],
              { skipInitialRun: true },
            ],
          ] as const)
        : []),
      [environmentPresentations.connectionPhaseAtom(env), "connected", { skipInitialRun: true }],
      [
        environmentSession.sessionStateAtom(env),
        AsyncResult.success(auth),
        { skipInitialRun: true },
      ],
      [environmentThreadShells.quietThreadShellsAtom, visibleShells, { skipInitialRun: true }],
      [environmentThreadShells.threadShellsAtom, visibleShells, { skipInitialRun: true }],
      [environmentThreadShells.visibleThreadShellsAtom, visibleShells, { skipInitialRun: true }],
      [
        environmentProjects.projectsAtom,
        scoped
          ? [
              projectFixture(generalId, "General project"),
              projectFixture(restrictedId, "Restricted project"),
            ]
          : [],
        { skipInitialRun: true },
      ],
      ...(secondEnvironment
        ? ([
            [
              environmentPresentations.connectionPhaseAtom(peer),
              "connected",
              { skipInitialRun: true },
            ],
            [
              environmentSession.sessionStateAtom(peer),
              AsyncResult.success(auth),
              { skipInitialRun: true },
            ],
          ] as const)
        : []),
      [
        serverEnvironment.settingsValueAtom(env),
        {
          ...DEFAULT_SERVER_SETTINGS,
          threadGroupsEnabled: scoped,
          providerInstances: {
            ...DEFAULT_SERVER_SETTINGS.providerInstances,
            [provider.instanceId]: { driver: provider.driver, enabled: true, config: {} },
            [restrictedProvider.instanceId]: {
              driver: restrictedProvider.driver,
              enabled: true,
              config: {},
            },
          },
        },
        { skipInitialRun: true },
      ],
      [
        environmentPresentations.providersByEnvironmentAtom,
        new Map([[env, [provider, restrictedProvider]]]),
        { skipInitialRun: true },
      ],
    ],
  });
  registry.mount(connectionAtomRuntime);
  registry.mount(environmentCatalog.catalogValueAtom);
  registry.mount(environmentSession.sessionStateAtom(env));
  registry.mount(environmentPresentations.connectionPhaseAtom(env));
  registry.mount(environmentPresentations.providersByEnvironmentAtom);
  registry.mount(serverEnvironment.settingsValueAtom(env));
  if (secondEnvironment) {
    registry.mount(environmentSession.sessionStateAtom(peer));
    registry.mount(environmentPresentations.connectionPhaseAtom(peer));
    registry.mount(environmentSummaries.connectedEnvironmentIdsAtom);
  }
  const previousFolds = localStorage.getItem(BOT_SIDEBAR_FOLDS_KEY);
  localStorage.removeItem(BOT_SIDEBAR_FOLDS_KEY);
  return {
    registry,
    resolveRequests,
    directRequests,
    writeRequests,
    runRequests,
    createRequests,
    updateRequests,
    ensureRequests,
    assetRequests,
    publishBot,
    peer,
    firstFrame: firstFrame.resolve,
    previousFrame: previousFrame.resolve,
    firstDeadline: deadline.promise,
    replacementDeadline: replacementDeadline.promise,
    initialSubscription: initialSubscription.promise,
    repairs: repairs.promise,
    replacementRetried: replacementRetried.promise,
    endFeed: () => Queue.offerUnsafe(events, null),
    setOnline(online: boolean) {
      registry
        .ensureNode(environmentSummaries.connectedEnvironmentIdsAtom)
        .setInitialValue(
          online ? (secondEnvironment ? [env, peer] : [env]) : secondEnvironment ? [peer] : [],
        );
      registry
        .ensureNode(environmentSession.transportSessionAtom(env))
        .setInitialValue(AsyncResult.success(online ? Option.some(transport) : Option.none()));
    },
    setIdentity(identity: string, readable: boolean) {
      registry.ensureNode(environmentSession.sessionStateAtom(env)).setInitialValue(
        AsyncResult.success({
          ...auth,
          sessionId: AuthSessionId.make(identity),
          permissions: readable ? (auth.permissions ?? []) : [],
        }),
      );
    },
    remoteDecision(approvalId: typeof approval.id) {
      const chosen = deleteApprovals.find(({ id }) => id === approvalId);
      if (!chosen) return;
      deleteApprovals = deleteApprovals.filter(({ id }) => id !== approvalId);
      Queue.offerUnsafe(events, {
        type: "deleteApproval.updated",
        approval: { ...chosen, status: "rejected", resolvedAt: now },
        revision: ++revision,
      });
    },
    remoteDeleteSecretary() {
      rows = rows.filter(({ bot }) => bot.id !== secretary.id);
      bindings = bindings.filter(({ botId }) => botId !== secretary.id);
      Queue.offerUnsafe(events, { type: "bot.deleted", botId: secretary.id, revision: ++revision });
    },
    holdDeletePreflight(kind: "detail" | "approval") {
      const started = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      preflight = { kind, started, resume };
      return { started: started.promise, resume: resume.resolve };
    },
    updateRun: (value: BotRun) =>
      Queue.offerUnsafe(events, {
        type: "run.updated",
        run: value,
        revision: ++revision,
      }),
    stopped: stopped.promise,
    stats: () => ({ reads, peak, subscriptions, found, attempts, ensured, approvalReads }),
    opened,
    updateBinding: (value: typeof binding | null) =>
      Queue.offerUnsafe(events, {
        type: "binding.updated",
        threadId: binding.threadId,
        binding: value,
        revision: ++revision,
      }),
    [Symbol.dispose]: () => {
      registry.dispose();
      if (previousFolds === null) localStorage.removeItem(BOT_SIDEBAR_FOLDS_KEY);
      else localStorage.setItem(BOT_SIDEBAR_FOLDS_KEY, previousFolds);
    },
  };
});

function PaletteEntry() {
  const action = useBotPaletteAction(useNavigate(), "size-4");
  return action ? (
    <button type="button" onClick={action.run}>
      {action.title}
    </button>
  ) : null;
}

function PlacedThread({
  compact = false,
  inlinePanel = false,
}: {
  compact?: boolean;
  inlinePanel?: boolean;
}) {
  const params = useParams({ strict: false });
  const refKey = { environmentId: env, threadId: ThreadId.make(params.threadId ?? "ordinary") };
  const { threads, botSection, canRevealRoute } = useBotSidebarPartition(false, refKey);
  return (
    <SharedTooltipProvider>
      <div
        className={
          compact
            ? "flex w-240 shrink-0 gap-2"
            : inlinePanel
              ? "flex w-360 shrink-0 gap-2"
              : "flex w-300 shrink-0 gap-2"
        }
      >
        <div className="flex w-[335px] shrink-0 flex-col">
          <BotSidebarSection data={botSection} providers={new Map()} />
          <ul aria-label="普通线程测试列表">
            {threads.map((thread) => (
              <li key={thread.id}>{thread.title}</li>
            ))}
          </ul>
          <span data-testid="scope-reveal">{String(canRevealRoute)}</span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <header data-chat-header className="flex items-center">
            <BotWorkspaceHeader
              activeThreadEnvironmentId={env}
              activeThreadId={refKey.threadId}
              activeThreadTitle="Fixture thread"
              activeProject={null}
              isServerThread
              parentThreadLink={null}
              rightPanelOpen={inlinePanel}
              onOpenThread={() => undefined}
            />
          </header>
          <BotThreadBannerSlot refKey={refKey} mode="approval" />
        </div>
      </div>
    </SharedTooltipProvider>
  );
}

function FullSidebar() {
  const [reveal] = useState(() => ({ observedKey: null, pendingKey: null }));
  return (
    <SharedTooltipProvider>
      <SidebarFrame collapsible="none">
        <Sidebar routeReveal={reveal} />
      </SidebarFrame>
    </SharedTooltipProvider>
  );
}

function routed(
  registry: AtomRegistry.AtomRegistry,
  path: string,
  workspace: boolean | "sidebar" | "compact" | "inline-panel" = false,
) {
  const root = createRootRoute({
    component: () => (
      <SidebarProvider>
        <ToastProvider>
          <Outlet />
        </ToastProvider>
      </SidebarProvider>
    ),
  });
  const shell = createRoute({ id: "_chat", getParentRoute: () => root, component: Outlet });
  const bots = BotsRoute.update({
    id: "/bots",
    path: "/bots",
    getParentRoute: () => shell,
  } as never);
  const thread = createRoute({
    path: "/$environmentId/$threadId",
    getParentRoute: () => shell,
    component:
      workspace === "sidebar"
        ? FullSidebar
        : workspace === "compact"
          ? () => <PlacedThread compact />
          : workspace === "inline-panel"
            ? () => <PlacedThread inlinePanel />
            : workspace
              ? PlacedThread
              : () => (
                  <>
                    <FullSidebar />
                    <PaletteEntry />
                  </>
                ),
  });
  const router = createRouter({
    routeTree: root.addChildren([shell.addChildren([bots, thread])]),
    history: createMemoryHistory({ initialEntries: [path] }),
    disableGlobalCatchBoundary: true,
  });
  return {
    router,
    ui: (
      <RegistryContext.Provider value={registry}>
        <RouterProvider router={router} />
      </RegistryContext.Provider>
    ),
  };
}

it.live("侧栏和命令面板使用相同审批深链，审批只发裁决并显示清理结果", () =>
  Effect.gen(function* () {
    using h = yield* fixture();
    yield* Effect.promise(async () => {
      const initial = `/${env}/ordinary`;
      const { router, ui } = routed(h.registry, initial);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await expect
        .element(screen.getByRole("button", { name: "Manage Bots, 1 deletion request pending" }))
        .toBeVisible();
      const manage = screen.getByRole("button", {
        name: "Manage Bots, 1 deletion request pending",
      });
      expect(manage.element().parentElement?.querySelector(".bg-destructive")).not.toBeNull();
      const sidebar = screen.getByRole("region", { name: "Bots" });
      const search = screen.getByRole("combobox", { name: "Search threads" });
      const collapse = sidebar.getByRole("button", { name: /^Bots/ });
      await expect.element(collapse).toHaveAttribute("aria-expanded", "true");
      expect(getComputedStyle(sidebar.element()).borderBottomWidth).toBe("0px");
      await expect.element(search).toBeVisible();
      await collapse.click();
      await expect.element(collapse).toHaveAttribute("aria-expanded", "false");
      expect(getComputedStyle(sidebar.element()).borderBottomWidth).toBe("0px");
      await expect.element(search).toBeVisible();
      await collapse.click();
      await expect
        .element(screen.getByRole("button", { name: "Bots, 1 deletion request pending" }))
        .not.toBeInTheDocument();
      await screen.getByRole("button", { name: "Manage Bots, 1 deletion request pending" }).click();
      await expect
        .element(screen.getByRole("region", { name: "Pending Bot deletions" }))
        .toBeVisible();
      expect(router.state.location.search).toMatchObject({ env, approval: approval.id });
      router.history.back();
      await screen.getByRole("button", { name: "Open Bots workbench" }).click();
      await expect
        .element(screen.getByRole("region", { name: "Pending Bot deletions" }))
        .toBeVisible();
      const confirm = screen.getByRole("button", { name: "Confirm deletion (including memory)" });
      await confirm.click();
      await expect.element(page.getByRole("alertdialog")).toBeVisible();
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
      expect(h.resolveRequests).toEqual([]);
      await confirm.click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Confirm deletion (including memory)" })
        .click();
      await expect
        .element(
          screen.getByText("Memory directory cleanup could not be confirmed.", { exact: false }),
        )
        .toBeVisible();
      expect(h.resolveRequests).toEqual([{ approvalId: approval.id, decision: "approve" }]);
      expect(h.directRequests).toEqual([]);
      expect(h.stats().peak).toBe(1);
      await screen.unmount();
      await h.stopped;
      expect(h.stats().subscriptions).toBe(0);
    });
  }),
);

it.live("人工直删走独立命令，未授予写权限时审批可见且不可裁决", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false });
    using readonly = yield* fixture({ writable: false });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/bots?env=${env}&bot=${specialist.id}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await screen.getByRole("button", { name: "Delete this Bot" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Confirm deletion (including memory)" })
        .click();
      await expect
        .element(screen.getByText("Deleted “Notebook expert” and its memory."))
        .toBeVisible();
      expect(h.resolveRequests).toEqual([]);
      expect(h.directRequests).toEqual([{ botId: specialist.id }]);
      await screen.unmount();

      const read = routed(readonly.registry, `/bots?env=${env}&bot=${secretary.id}`);
      // 使用真实 Bot 文件路由及只读会话。
      await using second = await render(read.ui, { router: false });
      await expect.element(second.getByRole("button", { name: "Reject" })).toBeDisabled();
      await expect
        .element(second.getByRole("button", { name: "Confirm deletion (including memory)" }))
        .toBeDisabled();
    });
  }),
);

it.live.each([
  { kind: "detail", dismiss: "取消" },
  { kind: "approval", dismiss: "Esc" },
] as const)("删除预检期间通过 $dismiss 关闭后不会提交 $kind 删除", ({ kind, dismiss }) =>
  Effect.gen(function* () {
    const pending = kind === "approval";
    using h = yield* fixture({ pending });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/bots?env=${env}&bot=${specialist.id}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const confirm = "Confirm deletion (including memory)";
      await screen.getByRole("button", { name: pending ? confirm : "Delete this Bot" }).click();
      const dialog = page.getByRole("alertdialog");
      const preflight = h.holdDeletePreflight(kind);
      await dialog.getByRole("button", { name: confirm }).click();
      await preflight.started;
      expect(h.registry.get(botBusy(env)).has(specialist.id)).toBe(true);
      if (dismiss === "Esc") await userEvent.keyboard("{Escape}");
      else await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect.element(dialog).not.toBeInTheDocument();
      preflight.resume();
      await vi.waitFor(() => expect(h.registry.get(botBusy(env)).has(specialist.id)).toBe(false));
      expect(h.directRequests).toEqual([]);
      expect(h.resolveRequests).toEqual([]);
    });
  }),
);

it.live("直删秘书的回执会在删除推送到达前清掉其审批角标", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ streamDeletion: false });
    yield* Effect.promise(async () => {
      const { router, ui } = routed(h.registry, `/bots?env=${env}&bot=${secretary.id}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await expect
        .element(screen.getByRole("region", { name: "Pending Bot deletions" }))
        .toBeVisible();
      await screen.getByRole("button", { name: "Delete this Bot" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Confirm deletion (including memory)" })
        .click();
      await expect
        .element(screen.getByText("Deleted “Office secretary” and its memory."))
        .toBeVisible();
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: env, threadId: "ordinary" },
      });
      await expect.element(screen.getByRole("button", { name: "Bots", exact: true })).toBeVisible();
      expect(h.stats().attempts).toBe(1);
    });
  }),
);

async function pickModel(trigger: ReturnType<typeof page.getByRole>, name: string) {
  await trigger.click();
  await page.getByPlaceholder("Search models...").fill(name);
  await page.getByRole("option", { name, exact: false }).click();
}

it.live("切换到不兼容的模型实例后拦截创建、保存及保存后离开", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false });
    yield* Effect.promise(async () => {
      const { router, ui } = routed(h.registry, `/bots?env=${env}&bot=${specialist.id}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const message = "The selected provider does not support this runtime mode.";
      await screen.getByRole("button", { name: "New Bot" }).first().click();
      const create = page.getByRole("dialog", { name: "New Bot" });
      await create.getByRole("textbox", { name: "Name", exact: true }).fill("Example");
      await create.getByRole("textbox", { name: /^Slug/ }).fill("example");
      const picker = create.getByRole("button", { name: "Model and options" });
      const runtime = create.getByRole("combobox", { name: "Runtime mode" });
      const createButton = create.getByRole("button", { name: "Create Bot" });
      await pickModel(picker, "Showcase");
      await expect.element(createButton).toBeEnabled();
      await pickModel(picker, "Restricted Model");
      await expect.element(runtime).toHaveAttribute("aria-invalid", "true");
      await expect.element(runtime).toHaveTextContent("Supervised");
      await expect.element(create.getByRole("alert").getByText(message)).toBeVisible();
      await expect.element(createButton).toBeDisabled();
      createButton.element().closest("form")?.requestSubmit();
      expect(h.createRequests).toEqual([]);
      await create.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();

      await pickModel(
        screen.getByRole("button", { name: "Model and options" }),
        "Restricted Model",
      );
      await expect.element(screen.getByText(message)).toBeVisible();
      const save = screen.getByRole("button", { name: "Save configuration" });
      await expect.element(save).toBeDisabled();
      save.element().closest("form")?.requestSubmit();
      await act(() => {
        void router.navigate({ to: "/bots", search: { env, bot: secretary.id } });
      });
      const leave = page.getByRole("alertdialog", { name: "Unsaved Bot changes" });
      await expect.element(leave.getByText(message)).toBeVisible();
      await expect.element(leave.getByRole("button", { name: "Save and leave" })).toBeDisabled();
      expect(h.updateRequests).toEqual([]);
      expect(router.state.location.search).toMatchObject({ bot: specialist.id });
    });
  }),
);

it.live("中宽页面默认选择秘书时目录可收起恢复，离线时秘书状态随连接变化", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false });
    yield* Effect.promise(async () => {
      const { router, ui } = routed(h.registry, `/bots?env=${env}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      await page.viewport(900, 800);
      await using _viewport = {
        [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
      };
      const directory = screen.getByRole("navigation", { name: "Bot list" });
      await expect.element(directory.getByText("Online", { exact: true })).toBeVisible();
      expect(router.state.location.search).not.toHaveProperty("bot");
      await screen.getByRole("button", { name: "Hide Bot list" }).click();
      await expect.element(directory).not.toBeInTheDocument();
      await expect.element(screen.getByRole("heading", { name: secretary.name })).toBeVisible();
      await screen.getByRole("button", { name: "Show Bot list" }).click();
      await expect.element(directory).toBeVisible();
      await act(() => {
        h.registry.ensureNode(environmentSummaries.connectedEnvironmentIdsAtom).setInitialValue([]);
      });
      await expect.element(directory.getByText("Offline", { exact: true })).toBeVisible();
      await expect.element(directory.getByText("Online", { exact: true })).not.toBeInTheDocument();
    });
  }),
);

it.live("记忆冲突保留原稿，离开拦截可继续编辑", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false, refuseMemory: true });
    yield* Effect.promise(async () => {
      const { router, ui } = routed(
        h.registry,
        `/bots?env=${env}&bot=${specialist.id}&tab=memory&file=core_memory`,
      );
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const editor = screen.getByRole("textbox", { name: "CORE_MEMORY.md" });
      await editor.fill("Local draft");
      await screen.getByRole("button", { name: "Save", exact: true }).click();
      await expect.element(screen.getByText("The server has a newer version.")).toBeVisible();
      await expect.element(editor).toHaveValue("Local draft");
      await expect
        .element(screen.getByRole("textbox", { name: "Latest server version" }))
        .toHaveValue("Remote edit");
      expect(h.writeRequests).toEqual([
        {
          botId: specialist.id,
          file: "core_memory",
          content: "Local draft",
          baseRevision: "revision-1",
        },
      ]);
      await act(() => {
        void router.navigate({ to: "/bots", search: { env, bot: secretary.id } });
      });
      await expect.element(page.getByRole("alertdialog")).toBeVisible();
      await page.getByRole("button", { name: "Continue editing" }).click();
      await expect.element(editor).toHaveValue("Local draft");
    });
  }),
);

it.live("普通聊天冷启动零查询，首帧附上身份，撤除绑定后不回查", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ delayedSnapshot: true });
    yield* Effect.promise(async () => {
      const ordinary = { environmentId: env, threadId: ThreadId.make("ordinary") };
      const view = (threadId: ThreadId) => (
        <RegistryContext.Provider value={h.registry}>
          <div data-testid="banner-slot">
            <BotThreadBannerSlot refKey={{ ...ordinary, threadId }} />
          </div>
        </RegistryContext.Provider>
      );
      await using screen = await render(view(ordinary.threadId));
      await vi.waitFor(() => expect(h.stats().attempts).toBe(1));
      await screen.rerender(view(binding.threadId));
      await expect
        .element(screen.getByRole("region", { name: "Bot thread identity" }))
        .not.toBeInTheDocument();
      expect(h.stats().found).toBe(0);
      h.firstFrame();
      await expect
        .element(screen.getByRole("region", { name: "Bot thread identity" }))
        .toBeVisible();
      await act(() => {
        h.updateBinding(null);
      });
      await expect
        .element(screen.getByRole("region", { name: "Bot thread identity" }))
        .not.toBeInTheDocument();
      await screen.rerender(view(ordinary.threadId));
      await screen.rerender(view(ordinary.threadId));
      expect(screen.container.querySelector("[data-testid=banner-slot]")?.childNodes.length).toBe(
        0,
      );
      expect(h.stats().reads).toBe(0);
      expect(h.stats().found).toBe(0);
    });
  }),
);

it.live("旧宿主只尝试一次订阅，换普通线程后仍不发送 Bot 查询", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ unsupported: true });
    yield* Effect.promise(async () => {
      const view = (thread: string) => (
        <RegistryContext.Provider value={h.registry}>
          <BotThreadBannerSlot refKey={{ environmentId: env, threadId: ThreadId.make(thread) }} />
        </RegistryContext.Provider>
      );
      await using first = await render(view("ordinary-1"));
      await vi.waitFor(() => expect(h.stats().attempts).toBe(1));
      await vi.waitFor(() => expect(h.registry.get(botLive(env))).toBeNull());
      expect(h.stats().attempts).toBe(1);
      await first.unmount();
      await using _second = await render(view("ordinary-2"));
      expect(h.registry.get(botLive(env))).toBeNull();
      expect(h.stats()).toMatchObject({ attempts: 1, found: 0, reads: 0 });
    });
  }),
);

it.live("审计使用服务端游标，去重并阻止执行线程回退到 Home Chat", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false });
    yield* Effect.promise(async () => {
      const { router, ui } = routed(h.registry, `/bots?env=${env}&bot=${specialist.id}&tab=runs`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const audit = screen.getByRole("tabpanel", { name: "Run and invocation audit" });
      await expect.element(audit.getByText("Queued", { exact: true })).toBeVisible();
      await act(() => {
        h.updateRun({ ...run, status: "completed", resultPreview: "Finished the notebook" });
      });
      await expect
        .element(audit.getByText("Finished the notebook", { exact: true }).first())
        .toBeVisible();
      await audit.getByRole("button", { name: "Load earlier runs" }).click();
      await expect
        .element(audit.getByText("Read an older notebook", { exact: true }).first())
        .toBeVisible();
      expect(h.runRequests.at(-1)).toMatchObject({ botId: specialist.id, before: "server-cursor" });
      expect(audit.getByRole("listitem").all()).toHaveLength(2);
      await expect
        .element(audit.getByRole("button", { name: "Open execution thread" }).first())
        .toBeDisabled();
      expect(router.state.location.pathname).toBe("/bots");
    });
  }),
);

it("完整图标在浏览器序列化后低于字节预算", async () => {
  await using screen = await render(
    <>
      <BotOverviewIcon label="Bots" className="size-8" />
      <SecretaryBotIcon label="Secretary" className={"size-8 " + roleColors.secretary} />
      <ProjectBotIcon label="Project" className={"size-8 " + roleColors.project} />
      <SpecialistBotIcon label="Specialist" className={"size-8 " + roleColors.specialist} />
    </>,
  );
  const sizes = [...screen.container.querySelectorAll("svg")].map(
    (svg) => new TextEncoder().encode(svg.outerHTML).length,
  );
  expect(sizes).toHaveLength(4);
  for (const size of sizes) expect(size).toBeLessThan(1024);
  expect(sizes).toMatchInlineSnapshot(`
    [
      369,
      434,
      415,
      454,
    ]
  `);
});

it.live("真实 Bots 分区从零项目初始化秘书一次并进入 Home Chat", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ empty: true, pending: false, delayedSnapshot: true });
    yield* Effect.promise(async () => {
      const { ui, router } = routed(h.registry, `/${env}/ordinary`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await expect.element(screen.getByText("Synchronizing Bots…")).toBeVisible();
      await expect.element(screen.getByText("No Bots yet")).not.toBeInTheDocument();
      h.firstFrame();
      await expect.element(screen.getByText("No Bots yet")).toBeVisible();
      await screen.getByRole("button", { name: "New Bot", exact: true }).first().click();
      const create = page.getByRole("dialog");
      await create.getByRole("combobox", { name: "Bot role" }).click();
      await expect
        .element(page.getByRole("option", { name: "Project Bot" }))
        .toHaveAttribute("aria-disabled", "true");
      await expect.element(page.getByRole("option", { name: "Secretary Bot" })).toBeEnabled();
      await userEvent.keyboard("{Escape}");
      await create.getByRole("button", { name: "Cancel", exact: true }).click();
      await screen.getByRole("button", { name: "Initialize secretary" }).click();
      await expect.element(screen.getByRole("heading", { name: secretary.name })).toBeVisible();
      expect(router.state.location.pathname).toBe(`/${env}/${secretary.homeThreadId}`);
      expect(h.stats().ensured).toBe(1);
      expect(h.opened).toEqual([secretary.id]);
      expect(h.stats().peak).toBe(1);
    });
  }),
);

it.live("任务深链、搜索和收放使用 Bot 分区，撤绑后恢复普通标题和项目范围揭示", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, pending: false, delayedSnapshot: true });
    yield* Effect.promise(async () => {
      const initial = `/${env}/delegated-4`;
      const { router, ui } = routed(h.registry, initial, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const sidebar = screen.getByRole("region", { name: "Bots" });
      const ordinary = screen.getByRole("list", { name: "普通线程测试列表" });
      const scope = screen.getByTestId("scope-reveal");
      await expect.element(screen.getByText("Synchronizing Bots…")).toBeVisible();
      await expect.element(scope).toHaveTextContent("false");
      expect(h.stats().found).toBe(0);
      expect(h.stats().reads).toBe(0);
      h.firstFrame();
      await expect.element(screen.getByRole("heading", { name: specialist.name })).toBeVisible();
      await expect.element(ordinary.getByText("Regular thread")).toBeVisible();
      await expect.element(ordinary.getByText("Notebook task 5")).not.toBeInTheDocument();
      await expect.element(scope).toHaveTextContent("false");
      await expect
        .element(sidebar.getByRole("button", { name: /Notebook task 5/ }))
        .toHaveAttribute("aria-current", "page");
      await sidebar.getByRole("button", { name: "Show more (1)" }).click();
      await expect.element(sidebar.getByRole("button", { name: /Notebook task 4/ })).toBeVisible();
      await sidebar.getByRole("button", { name: "Show less" }).click();
      await expect.element(sidebar.getByRole("button", { name: /Notebook task 5/ })).toBeVisible();
      await sidebar.getByRole("button", { name: `Collapse ${specialist.name}` }).click();
      await expect
        .element(sidebar.getByRole("button", { name: /Notebook task 5/ }))
        .not.toBeInTheDocument();
      expect(router.state.location.pathname).toBe(initial);
      await sidebar.getByRole("button", { name: "Search Bots", exact: true }).click();
      const search = sidebar.getByRole("searchbox");
      await search.fill("Notebook task 5");
      await expect.element(sidebar.getByRole("button", { name: /Notebook task 5/ })).toBeVisible();
      await userEvent.keyboard("{Escape}{Escape}");
      await expect
        .element(sidebar.getByRole("button", { name: "Search Bots", exact: true }))
        .toHaveFocus();
      await expect
        .element(screen.getByText("Delegated task · Core memory is read-only"))
        .toBeInTheDocument();
      await act(() => {
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: env, threadId: projectTask.threadId },
        });
      });
      await expect
        .element(screen.getByText("Project task · Core memory is read-only"))
        .toBeInTheDocument();
      await screen.getByRole("button", { name: "Back to Home Chat" }).click();
      await expect
        .element(screen.getByText("Direct chat · Core memory is writable"))
        .toBeInTheDocument();
      expect(router.state.location.pathname).toBe(`/${env}/${binding.threadId}`);
      await act(() => {
        h.updateBinding(null);
      });
      await expect.element(ordinary.getByText("Notebook Home")).toBeVisible();
      await expect
        .element(screen.getByRole("heading", { name: specialist.name }))
        .not.toBeInTheDocument();
      await expect.element(scope).toHaveTextContent("true");
      expect(h.stats().approvalReads).toBe(0);
      expect(h.stats().found).toBe(0);
      expect(h.stats().reads).toBe(0);
    });
  }),
);

it.live("重挂载及重连保留分区和卡片偏好，即使启动时直接打开 Bot 任务", () =>
  Effect.gen(function* () {
    using initial = yield* fixture({ tasks: true, pending: false });
    using cold = yield* fixture({ tasks: true, pending: false, delayedSnapshot: true });
    yield* Effect.promise(async () => {
      const route = `/${env}/delegated-4`;
      {
        const { ui } = routed(initial.registry, route, "sidebar");
        await using screen = await render(ui, { router: false });
        const sidebar = screen.getByRole("region", { name: "Bots" });
        await sidebar.getByRole("button", { name: `Collapse ${specialist.name}` }).click();
        await sidebar.getByRole("button", { name: `Expand ${secretary.name}` }).click();
        await sidebar.getByRole("button", { name: /^Bots/ }).click();
        await expect
          .element(sidebar.getByRole("button", { name: /^Bots/ }))
          .toHaveAttribute("aria-expanded", "false");
      }

      const { ui } = routed(cold.registry, route, "sidebar");
      await using screen = await render(ui, { router: false });
      const sidebar = screen.getByRole("region", { name: "Bots" });
      const heading = sidebar.getByRole("button", { name: /^Bots/ });
      const specialistCard = sidebar.getByRole("button", { name: `Expand ${specialist.name}` });
      const secretaryTree = sidebar.getByRole("list", { name: `Chats for ${secretary.name}` });
      await expect.element(heading).toHaveAttribute("aria-expanded", "false");
      cold.firstFrame();
      await expect.element(sidebar.getByText(specialist.name, { exact: true })).toBeInTheDocument();
      await expect.element(heading).toHaveAttribute("aria-expanded", "false");
      await expect.element(specialistCard).not.toBeInTheDocument();

      await act(() => cold.setOnline(false));
      await expect.element(sidebar.getByText("Bots are offline")).toBeInTheDocument();
      await act(() => cold.setOnline(true));
      await expect.element(sidebar.getByText("Bots are offline")).not.toBeInTheDocument();
      await expect.element(heading).toHaveAttribute("aria-expanded", "false");

      await heading.click();
      await expect.element(specialistCard).toHaveAttribute("aria-expanded", "false");
      await expect.element(secretaryTree).toBeVisible();
    });
  }),
);

it.live("损坏的侧栏存储回落为默认折叠状态，仍可重新保存", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, pending: false });
    yield* Effect.promise(async () => {
      localStorage.setItem(BOT_SIDEBAR_FOLDS_KEY, "{");
      const { ui } = routed(h.registry, `/${env}/delegated-4`, true);
      await using screen = await render(ui, { router: false });
      const sidebar = screen.getByRole("region", { name: "Bots" });
      const heading = sidebar.getByRole("button", { name: /^Bots/ });
      await expect.element(heading).toHaveAttribute("aria-expanded", "true");
      await expect
        .element(sidebar.getByRole("button", { name: `Collapse ${specialist.name}` }))
        .toHaveAttribute("aria-expanded", "true");
      await expect
        .element(sidebar.getByRole("button", { name: `Expand ${secretary.name}` }))
        .toHaveAttribute("aria-expanded", "false");
      await heading.click();
      expect(localStorage.getItem(BOT_SIDEBAR_FOLDS_KEY)).toBe(
        JSON.stringify({ collapsed: true, cards: [] }),
      );
    });
  }),
);

it.live("另一个窗口保存折叠偏好后，已打开的侧栏同步分区和卡片状态", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, pending: false });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/delegated-4`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const sidebar = screen.getByRole("region", { name: "Bots" });
      const heading = sidebar.getByRole("button", { name: /^Bots/ });
      await expect.element(heading).toHaveAttribute("aria-expanded", "true");
      await expect
        .element(sidebar.getByRole("button", { name: `Collapse ${specialist.name}` }))
        .toBeVisible();

      const peer = document.createElement("iframe");
      peer.hidden = true;
      document.body.append(peer);
      using _peer = { [Symbol.dispose]: () => peer.remove() };
      const peerStorage = peer.contentWindow!.localStorage;
      const cards = [[env, specialist.id, false]];
      const expand = sidebar.getByRole("button", { name: `Expand ${specialist.name}` });
      peerStorage.setItem(BOT_SIDEBAR_FOLDS_KEY, JSON.stringify({ collapsed: false, cards }));
      await expect.element(expand).toBeVisible();
      peerStorage.setItem(BOT_SIDEBAR_FOLDS_KEY, JSON.stringify({ collapsed: true, cards }));
      await expect.element(heading).toHaveAttribute("aria-expanded", "false");
      await heading.click();
      await expect.element(expand).toBeVisible();
      expect(JSON.parse(localStorage.getItem(BOT_SIDEBAR_FOLDS_KEY)!)).toEqual({
        collapsed: false,
        cards,
      });
    });
  }),
);

it.live("存储容量用尽时仍能连续更改卡片和分区的折叠状态", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, pending: false });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/delegated-4`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const sidebar = screen.getByRole("region", { name: "Bots" });
      const heading = sidebar.getByRole("button", { name: /^Bots/ });
      const stored = localStorage.getItem(BOT_SIDEBAR_FOLDS_KEY);
      using _quota = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Storage quota exceeded", "QuotaExceededError");
      });

      await sidebar.getByRole("button", { name: `Collapse ${specialist.name}` }).click();
      await sidebar.getByRole("button", { name: `Expand ${secretary.name}` }).click();
      await heading.click();
      await expect.element(heading).toHaveAttribute("aria-expanded", "false");
      await heading.click();
      await expect
        .element(sidebar.getByRole("button", { name: `Expand ${specialist.name}` }))
        .toBeVisible();
      await expect
        .element(sidebar.getByRole("list", { name: `Chats for ${secretary.name}` }))
        .toBeVisible();
      expect(localStorage.getItem(BOT_SIDEBAR_FOLDS_KEY)).toBe(stored);
    });
  }),
);

it.live("内联抽屉保留冲突原稿，Esc 和打开全页均接受未保存离开保护", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false, refuseMemory: true });
    yield* Effect.promise(async () => {
      const initial = `/${env}/${binding.threadId}`;
      const { router, ui } = routed(h.registry, initial, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await screen.getByRole("button", { name: "Memory", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: specialist.name });
      const editor = sheet.getByRole("textbox", { name: "CORE_MEMORY.md" });
      await editor.fill("Inline draft");
      await sheet.getByRole("button", { name: "Save", exact: true }).click();
      await expect
        .element(sheet.getByRole("textbox", { name: "Latest server version" }))
        .toHaveValue("Remote edit");
      expect(h.writeRequests[0]?.baseRevision).toBe("revision-1");
      await sheet.getByRole("tab", { name: "Run and invocation audit" }).click();
      await expect
        .element(sheet.getByText("Read the notebook", { exact: false }).first())
        .toBeVisible();
      await sheet.getByRole("tab", { name: "Configuration and chat" }).click();
      await expect.element(sheet.getByRole("button", { name: "Delete this Bot" })).toBeVisible();
      await sheet.getByRole("tab", { name: "Memory and personality" }).click();
      await expect.element(editor).toHaveValue("Inline draft");
      await userEvent.keyboard("{Escape}");
      await expect
        .element(page.getByRole("alertdialog", { name: "Unsaved Bot changes" }))
        .toBeVisible();
      await page.getByRole("button", { name: "Continue editing" }).click();
      await expect.element(editor).toHaveValue("Inline draft");
      expect(router.state.location.pathname).toBe(initial);
      await sheet.getByRole("button", { name: "Open full workbench" }).click();
      await page.getByRole("button", { name: "Discard changes" }).click();
      await expect
        .element(page.getByRole("dialog", { name: specialist.name }))
        .not.toBeInTheDocument();
      expect(router.state.location.search).toMatchObject({
        env,
        bot: specialist.id,
        tab: "memory",
        file: "core_memory",
      });
      expect(h.stats().peak).toBe(1);
    });
  }),
);

it.live("内联审批确认持有目标锁，取消慢预检后可重新裁决且不重复提交", () =>
  Effect.gen(function* () {
    using h = yield* fixture();
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/${binding.threadId}`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const banner = screen.getByRole("region", { name: "Pending Bot deletions" });
      const confirm = "Confirm deletion (including memory)";
      await banner.getByRole("button", { name: confirm }).click();
      const hold = h.holdDeletePreflight("approval");
      const dialog = page.getByRole("alertdialog");
      await dialog.getByRole("button", { name: confirm }).click();
      await hold.started;
      expect(h.registry.get(botBusy(env)).has(specialist.id)).toBe(true);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      hold.resume();
      await expect.element(banner.getByRole("button", { name: "Reject" })).toBeEnabled();
      await banner.getByRole("button", { name: "Reject" }).click();
      await expect.element(banner).not.toBeInTheDocument();
      expect(h.resolveRequests).toEqual([{ approvalId: approval.id, decision: "reject" }]);
      expect(h.directRequests).toEqual([]);
      expect(h.stats().peak).toBe(1);
    });
  }),
);

it.live("宿主侧栏的普通搜索排除 Bot 绑定，撤绑后可再次找到原线程", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, pending: false });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/ordinary`, "sidebar");
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await expect.element(screen.getByRole("region", { name: "Bots" })).toBeVisible();
      const search = screen.getByRole("combobox", { name: "Search threads" });
      await search.fill("Regular thread");
      await expect.element(screen.getByRole("option", { name: /Regular thread/ })).toBeVisible();
      await search.fill("Notebook Home");
      await expect
        .element(screen.getByRole("option", { name: /Notebook Home/ }))
        .not.toBeInTheDocument();
      await act(() => {
        h.updateBinding(null);
      });
      await expect.element(screen.getByRole("option", { name: /Notebook Home/ })).toBeVisible();
    });
  }),
);

it.live("首帧超时只降级当前环境，重试后的迟到快照恢复去重和范围保护", () =>
  Effect.gen(function* () {
    using h = yield* fixture({
      tasks: true,
      pending: false,
      delayedSnapshot: true,
      secondEnvironment: true,
      controlledClock: true,
    });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/${binding.threadId}`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const sidebar = screen.getByRole("region", { name: "Bots" });
      const ordinary = screen.getByRole("list", { name: "普通线程测试列表" });
      await h.initialSubscription;
      await expect.element(sidebar.getByText("No Bots yet")).toBeVisible();
      await expect.element(ordinary.getByText("Regular thread")).not.toBeInTheDocument();
      const expire = await h.firstDeadline;
      await act(() => {
        expire();
      });
      await h.repairs;
      await expect.element(sidebar.getByText("Bot status is unavailable.")).toBeVisible();
      await expect
        .element(sidebar.getByRole("button", { name: "Retry", exact: true }))
        .toBeVisible();
      await expect.element(ordinary.getByText("Regular thread")).toBeVisible();
      await expect.element(screen.getByTestId("scope-reveal")).toHaveTextContent("false");
      await expect.element(sidebar.getByText("No Bots yet")).toBeVisible();
      h.firstFrame();
      await expect.element(sidebar.getByText("Bot status is unavailable.")).not.toBeInTheDocument();
      await expect.element(screen.getByRole("heading", { name: specialist.name })).toBeVisible();
      await expect.element(ordinary.getByText("Notebook Home")).not.toBeInTheDocument();
      expect(h.stats().attempts).toBe(2);
      expect(h.stats().peak).toBe(1);
    });
  }),
);

it.live.each([
  { timeout: false, outcome: "读取新首帧" },
  { timeout: true, outcome: "无首帧先降级再恢复" },
])("同一传输在线切换可读身份后$outcome，丢弃旧帧", ({ timeout }) =>
  Effect.gen(function* () {
    using h = yield* fixture({
      tasks: true,
      pending: false,
      delayedReplacement: true,
      controlledClock: true,
    });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/${binding.threadId}`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const oldHeader = screen.getByRole("heading", { name: specialist.name });
      const sidebar = screen.getByRole("region", { name: "Bots" });
      const ordinary = screen.getByRole("list", { name: "普通线程测试列表" });
      const ordinaryThread = ordinary.getByText("Regular thread");
      const scope = screen.getByTestId("scope-reveal");
      await expect.element(oldHeader).toBeVisible();
      await expect.element(ordinaryThread).toBeVisible();
      await expect.element(scope).toHaveTextContent("false");

      await act(() => {
        h.setIdentity("bot-fixture-replacement", true);
      });
      await h.repairs;
      await act(() => {
        h.previousFrame();
      });
      await expect.element(oldHeader).not.toBeInTheDocument();
      await expect.element(sidebar.getByText("Synchronizing Bots…")).toBeVisible();
      await expect.element(ordinaryThread).not.toBeInTheDocument();
      await expect.element(scope).toHaveTextContent("false");

      if (timeout) {
        const expire = await h.replacementDeadline;
        await act(() => {
          expire();
        });
        await expect.element(sidebar.getByText("Bot status is unavailable.")).toBeVisible();
        await expect.element(ordinaryThread).toBeVisible();
        await expect.element(scope).toHaveTextContent("false");
        await h.replacementRetried;
      }

      h.firstFrame();
      await expect
        .element(sidebar.getByRole("button", { name: `Open Home Chat for ${thirdBot.name}` }))
        .toBeVisible();
      await expect.element(oldHeader).not.toBeInTheDocument();
      await expect.element(ordinary.getByText("Notebook Home")).toBeVisible();
      await expect.element(scope).toHaveTextContent("true");
      expect(h.stats().attempts).toBe(timeout ? 3 : 2);
      expect(h.stats().peak).toBe(1);
    });
  }),
);

it.live("短时离线保留绑定键，撤销读权限或切换身份后立即丢弃旧索引", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, pending: false, secondEnvironment: true });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/ordinary`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const ordinary = screen.getByRole("list", { name: "普通线程测试列表" });
      await expect
        .element(screen.getByRole("button", { name: `Open Home Chat for ${specialist.name}` }))
        .toBeVisible();
      await act(() => {
        h.endFeed();
      });
      await h.repairs;
      await act(() => {
        h.endFeed();
      });
      await expect.element(screen.getByText("Bot status is unavailable.")).toBeVisible();
      await expect.element(ordinary.getByText("Regular thread")).toBeVisible();
      await expect.element(ordinary.getByText("Notebook Home")).not.toBeInTheDocument();
      await screen.getByRole("button", { name: "Retry", exact: true }).click();
      await expect
        .element(screen.getByRole("button", { name: `Open Home Chat for ${specialist.name}` }))
        .toBeVisible();
      await act(() => h.setOnline(false));
      await expect.element(screen.getByText("Bots are offline")).toBeVisible();
      await expect.element(ordinary.getByText("Regular thread")).toBeVisible();
      await expect.element(ordinary.getByText("Notebook Home")).not.toBeInTheDocument();
      await act(() => h.setOnline(true));
      await expect
        .element(screen.getByRole("button", { name: `Open Home Chat for ${specialist.name}` }))
        .toBeVisible();
      await act(() => h.setOnline(false));
      await act(() => {
        h.setIdentity("bot-fixture", false);
      });
      await expect.element(ordinary.getByText("Notebook Home")).toBeVisible();
      await act(() => {
        h.setIdentity("bot-fixture-new", true);
      });
      await expect.element(ordinary.getByText("Notebook Home")).toBeVisible();
      await act(() => h.setOnline(true));
      await expect.element(ordinary.getByText("Notebook Home")).not.toBeInTheDocument();
    });
  }),
);

it.live("补页失败可重试，首帧 20 条之外的任务按历史状态、时间和标题排序及搜索", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, history: true, pending: false });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/ordinary`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const sidebar = screen.getByRole("region", { name: "Bots" });
      const tree = sidebar.getByRole("list", { name: `Chats for ${specialist.name}` });
      await sidebar.getByRole("button", { name: `Expand ${specialist.name}` }).click();
      await tree.getByRole("button", { name: /Show more/ }).click();
      await expect.element(tree.getByText("Task details unavailable")).toBeVisible();
      await tree.getByRole("button", { name: "Retry", exact: true }).click();
      await tree.getByRole("button", { name: "Load earlier runs" }).click();
      const historical = tree.getByRole("button", { name: /Forensic notebook review.*Failed/ });
      await expect.element(historical).toBeVisible();
      await expect.element(historical.getByText("2m 41s")).toBeVisible();
      await expect
        .element(tree.getByRole("button", { name: /task:/ }).nth(1))
        .toHaveAccessibleName(/Forensic notebook review.*Failed/);
      expect(h.runRequests.at(-1)?.before).toBe("server-cursor");
      await tree.getByRole("button", { name: "Show less" }).click();
      await sidebar.getByRole("button", { name: `Collapse ${specialist.name}` }).click();
      const heading = sidebar.getByRole("button", { name: /^Bots/ });
      await heading.click();
      const preferences = localStorage.getItem(BOT_SIDEBAR_FOLDS_KEY);
      const searchButton = sidebar.getByRole("button", { name: "Search Bots" });
      const expand = sidebar.getByRole("button", { name: `Expand ${specialist.name}` });
      const collapse = sidebar.getByRole("button", { name: `Collapse ${specialist.name}` });
      await searchButton.click();
      const search = sidebar.getByRole("searchbox");
      await expand.click();
      await expect.element(collapse).toBeVisible();
      expect(localStorage.getItem(BOT_SIDEBAR_FOLDS_KEY)).toBe(preferences);
      await search.fill("Forensic notebook review");
      await expect.element(historical).toBeVisible();
      await collapse.click();
      await expect.element(historical).not.toBeInTheDocument();
      await expand.click();
      await expect.element(historical).toBeVisible();
      expect(localStorage.getItem(BOT_SIDEBAR_FOLDS_KEY)).toBe(preferences);
      await search.fill("Forensic notebook");
      await expect.element(historical).toBeVisible();
      await search.fill("");
      await expect.element(historical).not.toBeInTheDocument();
      await search.fill("   ");
      await expect.element(search).toHaveValue("   ");
      await expand.click();
      await expect.element(collapse).toBeVisible();
      await searchButton.click();
      await expect.element(heading).toHaveAttribute("aria-expanded", "false");
      expect(localStorage.getItem(BOT_SIDEBAR_FOLDS_KEY)).toBe(preferences);
      await heading.click();
      await expect.element(expand).toBeVisible();
    });
  }),
);

it.live("双环境创建草稿仅在同身份断线时保留，撤权后重新进入得到空表单", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ secondEnvironment: true, pending: false });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/ordinary`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await expect.element(screen.getByText("Peer environment")).toBeVisible();
      const sidebar = screen.getByRole("region", { name: "Bots" });
      async function createInMain() {
        await sidebar.getByRole("button", { name: "New Bot", exact: true }).first().click();
        await page.getByRole("menuitem", { name: /Create in Bot workbench test/ }).click();
      }
      await expect.element(sidebar.getByText("No Bots yet")).toBeVisible();
      await createInMain();
      const dialog = page.getByRole("dialog");
      const name = dialog.getByRole("textbox", { name: "Name" });
      await name.fill("Previous identity draft");
      await act(() => h.setOnline(false));
      await expect.element(name).toHaveValue("Previous identity draft");
      await expect
        .element(dialog.getByRole("button", { name: "Create Bot", exact: true }))
        .toBeDisabled();
      await act(() => {
        h.setIdentity("bot-fixture", false);
      });
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(sidebar.getByText("No Bots yet")).toBeVisible();
      await act(() => {
        h.setIdentity("bot-fixture-new", true);
      });
      await act(() => h.setOnline(true));
      await expect.element(dialog).not.toBeInTheDocument();
      await expect
        .element(sidebar.getByRole("button", { name: `Open Home Chat for ${specialist.name}` }))
        .toBeVisible();
      await createInMain();
      await expect.element(name).toHaveValue("");
      expect(h.createRequests).toEqual([]);
    });
  }),
);

it.live("秘书 Home 打开失败保留重试，远端删除后改为重新初始化", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ empty: true, pending: false, failFirstOpen: true });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/ordinary`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const initialize = screen.getByRole("button", { name: "Initialize secretary" });
      await initialize.click();
      await expect
        .element(screen.getByRole("button", { name: "Retry opening Home Chat" }))
        .toBeEnabled();
      await act(() => {
        h.remoteDeleteSecretary();
      });
      await expect.element(initialize).toBeEnabled();
      expect(h.stats().ensured).toBe(1);
      expect(h.opened).toEqual([secretary.id]);
      await initialize.click();
      await expect.element(screen.getByRole("heading", { name: secretary.name })).toBeVisible();
      expect(h.stats().ensured).toBe(2);
      expect(h.opened).toEqual([secretary.id, secretary.id]);
    });
  }),
);

it.live("真实侧栏保留持久项目范围，Bot 父链和置顶组成员不回流普通列表", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, scoped: true, delayedSnapshot: true, pending: false });
    yield* Effect.promise(async () => {
      const { router, ui } = routed(h.registry, `/${env}/${binding.threadId}`, "sidebar");
      const store = useUiStateStore.getState();
      const old = store.sidebarProjectScopeKeys;
      using _scope = { [Symbol.dispose]: () => store.setSidebarProjectScopeKeys(old) };
      store.setSidebarProjectScopeKeys([`${env}:/fixtures/general`]);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await expect.element(screen.getByText("Synchronizing Bots…")).toBeVisible();
      const scopeBefore = useUiStateStore.getState().sidebarProjectScopeKeys;
      expect(scopeBefore).toEqual([`${env}:/fixtures/general`]);
      h.firstFrame();
      await expect.element(screen.getByRole("button", { name: /^Home Chat/ })).toBeVisible();
      await expect
        .element(screen.getByText("Notebook Home", { exact: true }))
        .not.toBeInTheDocument();
      const parent = screen.getByText("Regular thread", { exact: true });
      await expect.element(parent).toBeVisible();
      const pinnedParent = parent.element().closest("[data-thread-item]");
      expect(pinnedParent).not.toBeNull();
      expect(pinnedParent?.querySelector('[aria-current="page"]')).toBeNull();
      expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual(scopeBefore);
      await act(() => {
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: env, threadId: "outside-scope" },
        });
      });
      await expect.element(screen.getByText("Outside scope", { exact: true })).toBeVisible();
      expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([]);
      await expect
        .element(screen.getByText("Notebook Home", { exact: true }))
        .not.toBeInTheDocument();
    });
  }),
);

it.live("秘书仅查看所属环境审批，远端先裁决时作废确认并提示另一条清理失败", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ severalApprovals: true });
    yield* Effect.promise(async () => {
      const { router, ui } = routed(h.registry, `/${env}/ordinary`, true);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await expect
        .element(screen.getByRole("navigation", { name: "Thread breadcrumb" }))
        .toBeVisible();
      expect(h.stats().found).toBe(0);
      expect(h.stats().approvalReads).toBe(0);
      await act(() => {
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: env, threadId: secretaryBinding.threadId },
        });
      });
      const banner = screen.getByRole("region", { name: "Pending Bot deletions" });
      const confirm = "Confirm deletion (including memory)";
      await expect.element(banner.getByText("Request 1 of 2")).toBeVisible();
      await banner.getByRole("button", { name: confirm }).click();
      const dialog = page.getByRole("alertdialog");
      const held = h.holdDeletePreflight("approval");
      await dialog.getByRole("button", { name: confirm }).click();
      await held.started;
      await act(() => {
        h.remoteDecision(approval.id);
      });
      await expect
        .element(dialog.getByText("This confirmation has expired.", { exact: false }))
        .toBeVisible();
      held.resume();
      await dialog.getByRole("button", { name: "Cancel" }).click();
      expect(h.resolveRequests).toEqual([]);
      await expect.element(banner.getByText("Request 1 of 1")).toBeVisible();
      await banner.getByRole("button", { name: confirm }).click();
      await dialog.getByRole("button", { name: confirm }).click();
      await expect
        .element(
          page.getByText("Memory directory cleanup could not be confirmed.", { exact: false }),
        )
        .toBeVisible();
      expect(h.resolveRequests).toEqual([{ approvalId: secondApproval.id, decision: "approve" }]);
      expect(h.stats().found).toBe(0);
    });
  }),
);

it.live("窄顶栏用键盘展开子任务身份，返回 Home 失败时显示通知", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, pending: false, failFirstOpen: true });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/${projectTask.threadId}`, "compact");
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const identity = screen.getByRole("button", {
        name: "Project task · Core memory is read-only",
      });
      await identity.click();
      await expect
        .element(page.getByRole("heading", { name: "Project task · Core memory is read-only" }))
        .toBeVisible();
      await userEvent.keyboard("{Escape}");
      await expect.element(identity).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await expect
        .element(page.getByRole("heading", { name: "Project task · Core memory is read-only" }))
        .toBeVisible();
      await userEvent.keyboard("{Escape}");
      await screen.getByRole("button", { name: "Back to Home Chat" }).click();
      await expect
        .element(page.getByText("Could not open Home Chat. Try again.", { exact: true }))
        .toBeVisible();
      expect(h.opened).toEqual([specialist.id]);
    });
  }),
);

it.live("宽顶栏显示完整英文信任提示，键盘可查看全文且操作留在面板预留区外", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ tasks: true, pending: false });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/delegated-1`, "inline-panel");
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const header = screen.getByRole("banner");
      const text = "Delegated task · Core memory is read-only";
      const label = header.getByText(text, { exact: true });
      const memory = header.getByRole("button", { name: "Memory", exact: true });
      const configure = header.getByRole("button", { name: "Configuration", exact: true });
      await expect.element(label).toBeVisible();
      await expect.element(memory).toBeVisible();
      await expect.element(configure).toBeVisible();

      const content = label.element();
      expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth);
      expect(content.getBoundingClientRect().right).toBeLessThan(
        memory.element().getBoundingClientRect().left,
      );
      const workspace = header.element().querySelector("[data-bot-workspace-header]")!;
      const reserve = Number.parseFloat(getComputedStyle(workspace).paddingRight);
      expect(reserve).toBe(40);
      expect(configure.element().getBoundingClientRect().right).toBeLessThanOrEqual(
        workspace.getBoundingClientRect().right - reserve,
      );

      memory.element().focus();
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      const trigger = content.parentElement!;
      expect(trigger).toBe(document.activeElement);
      const tooltip = page.getByText(text, { exact: true }).last();
      await expect.element(tooltip).toBeVisible();
      const popup = tooltip.element().closest('[data-slot="tooltip-popup"]');
      expect(popup).not.toBeNull();
      expect(trigger.getAttribute("aria-describedby")).toBe(popup?.id);
    });
  }),
);

it.live("简体中文 Bot 顶栏用记忆打开人格和文件页签", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/${binding.threadId}`, true);
      // 使用真实 Bot 文件路由及简体中文翻译目录。
      await using screen = await render(ui, { router: false, locale: "zh" });
      const header = screen.getByRole("banner");
      await header.getByRole("button", { name: "记忆", exact: true }).click();
      await expect
        .element(
          page
            .getByRole("dialog", { name: specialist.name })
            .getByRole("tab", { name: "记忆与人格" }),
        )
        .toBeVisible();
    });
  }),
);

async function avatarFile() {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 320;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#00ff00";
  context.fillRect(0, 0, 70, 320);
  context.fillRect(410, 0, 70, 320);
  context.fillStyle = "#ff0000";
  context.fillRect(80, 0, 160, 320);
  const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  return new File([png], "avatar.png", { type: "image/png" });
}

it("图片处理从中心裁切为 256 像素并保留透明区，拒绝伪装、损坏和超限图片", async () => {
  const file = await avatarFile();
  const prepared = await prepareAvatarImage(file, document);
  expect(prepared).toHaveProperty("image");
  if (!("image" in prepared)) throw new Error("Fixture image could not be processed");
  const bitmap = await createImageBitmap(prepared.image.blob);
  expect([bitmap.width, bitmap.height]).toEqual([256, 256]);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  expect(context.getImageData(5, 128, 1, 1).data[0]).toBeGreaterThan(240);
  expect(context.getImageData(250, 128, 1, 1).data[3]).toBe(0);
  expect(prepared.image.dataUrl.startsWith("data:" + prepared.image.blob.type + ";base64,")).toBe(
    true,
  );
  const invalid = [
    [new File(["<svg/>"], "avatar.png", { type: "image/png" }), "format"],
    [new File(["GIF89a"], "avatar.gif", { type: "image/gif" }), "format"],
    [new File([], "empty.png", { type: "image/png" }), "format"],
    [new File([file], "fake.jpg", { type: "image/jpeg" }), "format"],
    [new File([file.slice(0, 16)], "broken.png", { type: "image/png" }), "read"],
    [new File([new Uint8Array(512 * 1024 + 1)], "large.png", { type: "image/png" }), "size"],
  ] as const;
  for (const [image, error] of invalid) {
    await expect(prepareAvatarImage(image, document)).resolves.toEqual({ error });
  }
});

it.live("只改头像可保存，混改随离开提交，恢复默认与撤销各自保留正确的字段", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false });
    yield* Effect.promise(async () => {
      const { router, ui } = routed(h.registry, `/bots?env=${env}&bot=${specialist.id}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const change = screen.getByRole("button", { name: "Change avatar" });
      const save = screen.getByRole("button", { name: "Save configuration" });
      const reopen = () => change.click();
      const choose = (label: string) => screen.getByRole("radio", { name: label }).click();
      await reopen();
      await choose("Penguin");
      await choose("Amber");
      await userEvent.keyboard("{ArrowRight}");
      await expect.element(screen.getByRole("radio", { name: "Magenta" })).toBeChecked();
      await userEvent.keyboard("{Escape}");
      await expect.element(change).toHaveFocus();
      await save.click();
      await expect.element(screen.getByText("Configuration saved.")).toBeVisible();
      expect(h.updateRequests[0]).toEqual({
        botId: specialist.id,
        avatar: { kind: "preset", mascot: "penguin", accent: "guest" },
      });
      await reopen();
      await choose("Blue");
      await screen.getByRole("button", { name: "Revert changes" }).click();
      await expect.element(save).toBeDisabled();
      await reopen();
      await expect.element(screen.getByRole("radio", { name: "Magenta" })).toBeChecked();

      await screen.getByRole("button", { name: "Restore default" }).click();
      await screen.getByRole("textbox", { name: "Name", exact: true }).fill("Renamed notebook");
      await screen.getByRole("tab", { name: "Memory and personality" }).click();
      await act(() => {
        void router.navigate({ to: "/bots", search: { env, bot: secretary.id } });
      });
      await page.getByRole("alertdialog").getByRole("button", { name: "Save and leave" }).click();
      await expect.element(screen.getByRole("heading", { name: secretary.name })).toBeVisible();
      expect(h.updateRequests[1]).toEqual({
        botId: specialist.id,
        name: "Renamed notebook",
        avatar: BOT_AVATAR_DEFAULT,
      });
    });
  }),
);

it.live("远端已保存相同配置时，保存并离开会清除草稿且不重复写入", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false });
    yield* Effect.promise(async () => {
      const { router, ui } = routed(h.registry, `/bots?env=${env}&bot=${specialist.id}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      const name = "Renamed remotely";
      const save = screen.getByRole("button", { name: "Save configuration" });
      await screen.getByRole("textbox", { name: "Name", exact: true }).fill(` ${name} `);
      await expect.element(save).toBeEnabled();
      await act(() => h.publishBot({ ...specialist, name }));
      await expect.element(screen.getByRole("heading", { name })).toBeVisible();
      await expect.element(save).toBeDisabled();

      await act(() => {
        void router.navigate({ to: "/bots", search: { env, bot: secretary.id } });
      });
      const guard = page.getByRole("alertdialog", { name: "Unsaved Bot changes" });
      await guard.getByRole("button", { name: "Save and leave" }).click();
      await vi.waitFor(() =>
        expect(router.state.location.search).toMatchObject({ bot: secretary.id }),
      );
      await expect.element(screen.getByRole("heading", { name: secretary.name })).toBeVisible();
      await expect.element(guard).not.toBeInTheDocument();
      expect(h.updateRequests).toEqual([]);
    });
  }),
);

it.live("抽屉保留头像草稿，非法文件不覆盖已选图片，保存后共用已签名头像", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false, tasks: true, avatarAssets: true });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/${env}/${binding.threadId}`, true);
      // 使用真实聊天标题与抽屉。
      await using screen = await render(ui, { router: false });
      await screen.getByRole("button", { name: "Configuration", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: specialist.name });
      const change = sheet.getByRole("button", { name: "Change avatar" });
      await change.click();
      const picker = sheet.getByLabelText("Upload image", { exact: true });
      const upload = sheet.getByRole("button", { name: "Upload image" });
      await expect.element(upload).toBeEnabled();
      const picture = await avatarFile();
      await userEvent.upload(picker, picture);
      await expect.element(sheet.getByText("Custom image selected")).toBeVisible();
      await userEvent.upload(picker, new File(["<svg/>"], "fake.png", { type: "image/png" }));
      await expect.element(sheet.getByText("Choose a PNG, JPG, or WebP image.")).toBeVisible();
      await expect.element(sheet.getByText("Custom image selected")).toBeVisible();
      await userEvent.upload(picker, picture);
      await expect
        .element(sheet.getByText("Choose a PNG, JPG, or WebP image."))
        .not.toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
      await expect.element(change).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      await page.getByRole("alertdialog").getByRole("button", { name: "Continue editing" }).click();
      await sheet.getByRole("button", { name: "Save configuration" }).click();
      await expect.element(sheet.getByText("Configuration saved.")).toBeVisible();
      await vi.waitFor(() => {
        expect(sheet.element().querySelectorAll('img[src^="data:image/"]')).toHaveLength(2);
        expect(screen.container.querySelector('header img[src^="data:image/"]')).not.toBeNull();
      });
      expect(h.updateRequests[0]).toMatchObject({
        botId: specialist.id,
        avatar: {
          kind: "custom",
          dataUrl: expect.stringMatching(/^data:image\/(?:png|webp);base64,/),
        },
      });
      expect(
        h.assetRequests.filter(
          ({ resource }) => resource._tag === "bot-avatar" && resource.botId === specialist.id,
        ),
      ).toHaveLength(1);
    });
  }),
);

it.live("新建预设直接提交，上传失败后锁定已创建的 Bot 并只重试上传", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false, failAvatarUpload: true });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/bots?env=${env}&bot=${specialist.id}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      async function start(name: string, slug: string) {
        await screen.getByRole("button", { name: "New Bot", exact: true }).first().click();
        const dialog = page.getByRole("dialog", { name: "New Bot" });
        await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(name);
        await dialog.getByRole("textbox", { name: /^Slug/ }).fill(slug);
        await pickModel(dialog.getByRole("button", { name: "Model and options" }), "Showcase");
        await dialog.getByRole("button", { name: "Set avatar (optional)" }).click();
        return dialog;
      }
      const preset = await start("Preset notebook", "preset-notebook");
      await preset.getByRole("radio", { name: "Penguin" }).click();
      await preset.getByRole("radio", { name: "Amber" }).click();
      await preset.getByRole("button", { name: "Create Bot" }).click();
      await expect.element(preset).not.toBeInTheDocument();
      expect(h.createRequests[0]?.avatar).toEqual({
        kind: "preset",
        mascot: "penguin",
        accent: "warning",
      });
      expect(h.updateRequests).toHaveLength(0);

      const custom = await start("Custom notebook", "custom-notebook");
      await expect.element(custom.getByRole("button", { name: "Upload image" })).toBeEnabled();
      await userEvent.upload(
        custom.getByLabelText("Upload image", { exact: true }),
        await avatarFile(),
      );
      await expect.element(custom.getByText("Custom image selected")).toBeVisible();
      expect(h.updateRequests).toHaveLength(0);
      await custom.getByRole("button", { name: "Create Bot" }).click();
      await expect
        .element(custom.getByText("The Bot was created, but the avatar upload failed."))
        .toBeVisible();
      expect(h.createRequests).toHaveLength(2);
      expect(h.createRequests[1]).not.toHaveProperty("avatar");
      custom.element().querySelector("form")?.requestSubmit();
      await custom.getByRole("button", { name: "Retry upload" }).click();
      await expect.element(custom).not.toBeInTheDocument();
      expect(h.createRequests).toHaveLength(2);
      expect(h.updateRequests).toHaveLength(2);
      expect(h.updateRequests[0]).toEqual(h.updateRequests[1]);
    });
  }),
);

it.live("初始化返回已有秘书时保留原头像并提示用户前往配置", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false, empty: true, existingSecretary: true });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/bots?env=${env}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await screen.getByRole("button", { name: "New Bot", exact: true }).first().click();
      const dialog = page.getByRole("dialog", { name: "New Bot" });
      await dialog.getByRole("combobox", { name: "Bot role" }).click();
      await page.getByRole("option", { name: "Secretary Bot" }).click();
      await dialog.getByRole("button", { name: "Set avatar (optional)" }).click();
      await dialog.getByRole("radio", { name: "Owl" }).click();
      await dialog.getByRole("radio", { name: "Green" }).click();
      await dialog.getByRole("button", { name: "Initialize secretary" }).click();
      await expect
        .element(
          page.getByText("The secretary already exists. Change its avatar in configuration."),
        )
        .toBeVisible();
      expect(h.ensureRequests).toEqual([
        { initialAvatar: { kind: "preset", mascot: "owl", accent: "success" } },
      ]);
      expect(h.updateRequests).toHaveLength(0);
      await expect.element(screen.getByRole("heading", { name: secretary.name })).toBeVisible();
    });
  }),
);

it.live("旧服务禁用头像编辑，其他配置仍可保存", () =>
  Effect.gen(function* () {
    using h = yield* fixture({ pending: false, oldAvatarServer: true });
    yield* Effect.promise(async () => {
      const { ui } = routed(h.registry, `/bots?env=${env}&bot=${specialist.id}`);
      // 使用真实 Bot 文件路由及内存历史。
      await using screen = await render(ui, { router: false });
      await expect
        .element(screen.getByText("This server does not support Bot avatars."))
        .toBeVisible();
      await expect.element(screen.getByRole("button", { name: "Change avatar" })).toBeDisabled();
      await screen.getByRole("textbox", { name: "Name", exact: true }).fill("Renamed only");
      await screen.getByRole("button", { name: "Save configuration" }).click();
      await expect.element(screen.getByText("Configuration saved.")).toBeVisible();
      expect(h.updateRequests).toEqual([{ botId: specialist.id, name: "Renamed only" }]);
    });
  }),
);

it.live("签名头像按身份、环境和版本缓存，慢图保留已解码帧，失败可重试", () =>
  Effect.gen(function* () {
    const initial = "1111111111111111";
    const next = "2222222222222222";
    const old = Promise.withResolvers<string>();
    const decoded = Promise.withResolvers<void>();
    const late = Promise.withResolvers<string>();
    let refused = true;
    let nextRequests = 0;
    using h = yield* fixture({
      pending: false,
      secondEnvironment: true,
      mintAvatar: (id: EnvironmentId, resource: AssetCreateUrlInput["resource"]) => {
        if (resource._tag !== "bot-avatar") return "/unexpected";
        if (id === env && resource.revision === next) {
          nextRequests += 1;
          if (nextRequests === 1) return old.promise;
          if (nextRequests === 3) return late.promise;
        }
        return `/avatars/${resource.revision}`;
      },
    });
    yield* Effect.promise(async () => {
      const view = (environmentId: EnvironmentId, revision: string | null, names = "Notebook") => (
        <RegistryContext.Provider value={h.registry}>
          <div data-testid="avatar-fixture">
            {(["sidebar", "header", "preview"] as const).map((size) => (
              <BotAvatar
                key={size}
                bot={{ ...specialist, name: names } as Bot}
                avatar={
                  revision
                    ? { kind: "custom", revision, mimeType: "image/png" }
                    : BOT_AVATAR_DEFAULT
                }
                environmentId={environmentId}
                size={size}
                editable={size === "preview"}
              />
            ))}
          </div>
        </RegistryContext.Provider>
      );
      using _decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (
        this: HTMLImageElement,
      ) {
        if (this.src === `http://bot.example.test/avatars/${next}`) {
          return refused ? Promise.reject(new Error("Fixture image unavailable")) : decoded.promise;
        }
        return Promise.resolve();
      });
      await using screen = await render(view(env, initial));
      const picture = screen.getByTestId("avatar-fixture");
      const images = () =>
        Array.from(picture.element().querySelectorAll("img"), (image) => image.src);
      const allShowing = (url: string) => [url, url, url];
      await vi.waitFor(() =>
        expect(images()).toEqual(allShowing(`http://bot.example.test/avatars/${initial}`)),
      );
      await screen.rerender(view(env, initial, "Renamed"));
      expect(h.assetRequests).toHaveLength(1);

      await screen.rerender(view(env, next));
      await vi.waitFor(() => expect(h.assetRequests).toHaveLength(2));
      expect(images()).toEqual(allShowing(`http://bot.example.test/avatars/${initial}`));
      old.resolve(`/avatars/${next}`);
      await expect
        .element(screen.getByText("Could not load the avatar. Showing the default avatar."))
        .toBeVisible();
      expect(images()).toEqual([]);
      expect(h.assetRequests).toHaveLength(2);
      refused = false;
      await screen.getByRole("button", { name: "Retry", exact: true }).click();
      expect(images()).toEqual([]);
      decoded.resolve();
      await vi.waitFor(() =>
        expect(images()).toEqual(allShowing(`http://bot.example.test/avatars/${next}`)),
      );
      expect(h.assetRequests).toHaveLength(3);

      await act(() => h.setIdentity("other-session", true));
      await vi.waitFor(() => expect(h.assetRequests).toHaveLength(4));
      expect(images()).toEqual([]);
      await screen.rerender(view(h.peer, next));
      await vi.waitFor(() =>
        expect(images()).toEqual(allShowing(`http://peer.example.test/avatars/${next}`)),
      );
      await screen.rerender(view(h.peer, null));
      await act(() => late.resolve("/avatars/late"));
      expect(images()).toEqual([]);
    });
  }),
);

it("头像在侧栏与标题的容器断点切换尺寸，编辑预览保持固定大小", async () => {
  await using screen = await render(
    <>
      <div data-testid="sidebar-avatar" className="@container/bot-sidebar">
        <BotAvatar bot={specialist} state="needs_you" surface="selected" />
      </div>
      <div data-testid="header-avatar" className="@container/bot-header">
        <BotAvatar bot={secretary} size="header" />
      </div>
      <div data-testid="editor-avatar">
        <BotAvatar bot={{ ...specialist, role: "project", enabled: false }} size="preview" />
        <BotAvatar bot={specialist} size="compact" />
        <BotAvatar bot={specialist} size="title" />
      </div>
    </>,
  );
  function assertWidths(node: HTMLElement, widths: readonly (readonly [number, number])[]) {
    for (const [container, size] of widths) {
      node.style.width = `${container}px`;
      expect(node.firstElementChild?.getBoundingClientRect().width).toBe(size);
    }
  }
  const sidebar = screen.getByTestId("sidebar-avatar").element() as HTMLElement;
  assertWidths(sidebar, [
    [239, 32],
    [240, 36],
    [299, 36],
    [300, 44],
  ]);
  const header = screen.getByTestId("header-avatar").element() as HTMLElement;
  assertWidths(header, [
    [679, 24],
    [680, 32],
  ]);
  const editor = screen.getByTestId("editor-avatar").element();
  expect([...editor.children].map((node) => node.getBoundingClientRect().width)).toEqual([
    56, 32, 24,
  ]);
  expect(
    sidebar.querySelector(".bg-sidebar-row-selected svg circle.text-warning-foreground"),
  ).not.toBeNull();
  expect(editor.firstElementChild?.querySelector(".opacity-60.grayscale")).not.toBeNull();
});
