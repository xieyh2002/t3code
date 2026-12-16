import "~/index.css";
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
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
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
import { act, render } from "../../../test/render";
import Sidebar from "../Sidebar";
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
import { BotSidebarUtilityItem, BotThreadBannerSlot, useBotPaletteAction } from "./entry";
import { BotSidebarSection } from "./BotSidebarSection";
import { BotWorkspaceHeader } from "./BotWorkspaceHeader";
import { botBusy, botLive, useBotSidebarPartition } from "./state";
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

const fixture = Effect.fnUntraced(function* ({
  pending = true,
  writable = true,
  refuseMemory = false,
  delayedSnapshot = false,
  unsupported = false,
  streamDeletion = true,
  empty = false,
  tasks = false,
} = {}) {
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
  const events = yield* Queue.unbounded<BotStreamEvent>();
  const stopped = Promise.withResolvers<void>();
  const firstFrame = Promise.withResolvers<void>();
  let preflight: {
    kind: "detail" | "approval";
    started: PromiseWithResolvers<void>;
    resume: PromiseWithResolvers<void>;
  } | null = null;
  let revision = 1;
  let rows = empty ? [] : snapshot.snapshot.bots;
  const taskBindings = [
    projectTask,
    ...[1, 2, 3, 4].map((index): BotThreadBinding => ({
      ...projectTask,
      threadId: ThreadId.make("delegated-" + index),
      bindingKind: "delegated_run",
      runId: null,
    })),
  ];
  let bindings = empty ? [] : tasks ? [binding, ...taskBindings] : snapshot.snapshot.bindings;
  const visibleShells = tasks
    ? [
        threadShell(binding.threadId, { title: "Notebook Home" }),
        threadShell(ThreadId.make("ordinary"), { title: "Regular thread" }),
        ...taskBindings.map(({ threadId }, index) =>
          threadShell(threadId, { title: "Notebook task " + (index + 1) }),
        ),
      ]
    : [];
  const opened: string[] = [];
  let ensured = 0;
  let approvalReads = 0;
  let pendingApproval = pending;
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
                bot: exists ? specialist : null,
                permissions: null,
              };
            }
            const bot = rows.find(({ bot }) => bot.id === input.botId)?.bot;
            if (!bot) throw new Error("Missing test Bot");
            return detail(bot, pendingApproval && bot.id === specialist.id ? 1 : 0);
          }),
        ),
      ),
    "bot.subscribe": () =>
      Stream.suspend(() => {
        attempts++;
        if (unsupported) return Stream.die("Unknown request tag: bot.subscribe");
        subscriptions++;
        peak = Math.max(peak, subscriptions);
        return Stream.concat(
          Stream.fromEffect(
            (delayedSnapshot ? Effect.promise(() => firstFrame.promise) : Effect.void).pipe(
              Effect.map(
                () =>
                  ({
                    type: "snapshot",
                    revision,
                    snapshot: {
                      ...snapshot.snapshot,
                      revision,
                      bots: rows,
                      bindings,
                      deleteApprovals: pendingApproval ? [approval] : [],
                    },
                  }) satisfies BotStreamEvent,
              ),
            ),
          ),
          Stream.fromQueue(events),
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
      Effect.sync(() => {
        runRequests.push(input);
        return input.before
          ? { runs: [earlier, run], nextBefore: null }
          : { runs: [run], nextBefore: "server-cursor" };
      }),
    "bot.listDeleteApprovals": () =>
      Effect.sync(() => {
        approvalReads += 1;
      }).pipe(
        Effect.andThen(waitPreflight("approval")),
        Effect.map(() =>
          pendingApproval
            ? [{ approval, targetBot: specialist, impact: detail(specialist).deleteImpact }]
            : [],
        ),
      ),
    "bot.ensureSecretary": () =>
      Effect.sync(() => {
        ensured += 1;
        rows = snapshot.snapshot.bots.filter(({ bot }) => bot.id === secretary.id);
        Queue.offerUnsafe(events, { type: "bot.updated", bot: secretary, revision: ++revision });
        return secretary;
      }),
    "bot.openHomeThread": ({ botId }) =>
      Effect.sync(() => {
        opened.push(botId);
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
        return specialist;
      }),
    "bot.update": (input) =>
      Effect.sync(() => {
        updateRequests.push(input);
        return specialist;
      }),
    "bot.resolveDeleteApproval": (input) =>
      Effect.sync(() => {
        resolveRequests.push(input);
        pendingApproval = false;
        const accepted = input.decision === "approve";
        const result = {
          ...approval,
          status: accepted ? ("approved" as const) : ("rejected" as const),
          resolvedAt: now,
        };
        Queue.offerUnsafe(events, {
          type: "deleteApproval.updated",
          approval: result,
          revision: ++revision,
        });
        if (accepted) {
          rows = rows.filter(({ bot }) => bot.id !== specialist.id);
          Queue.offerUnsafe(events, {
            type: "bot.deleted",
            botId: specialist.id,
            revision: ++revision,
          });
        }
        return {
          approval: result,
          deletedBotId: accepted ? specialist.id : null,
          directoryCleaned: accepted ? false : null,
        };
      }),
    "bot.delete": (input) =>
      Effect.sync(() => {
        directRequests.push(input);
        rows = rows.filter(({ bot }) => bot.id !== input.botId);
        if (input.botId === secretary.id) pendingApproval = false;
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
      "server.mcpGatewayServers": () => Effect.succeed({ enabled: true, servers: [] }),
    },
    initialConfig: Effect.never,
    subscribeServerConfig: () => Stream.never,
  } as unknown as RpcSession;
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target,
    state,
    session: yield* SubscriptionRef.make(Option.some(transport)),
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const service = {
    run: (_id, effect) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_id, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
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
          entries: new Map([[env, { target, enabled: true, profile: Option.none() }]]),
        },
        { skipInitialRun: true },
      ],
      [environmentPresentations.connectionPhaseAtom(env), "connected", { skipInitialRun: true }],
      [
        environmentSession.sessionStateAtom(env),
        AsyncResult.success(auth),
        { skipInitialRun: true },
      ],
      [environmentThreadShells.quietThreadShellsAtom, visibleShells, { skipInitialRun: true }],
      [environmentThreadShells.threadShellsAtom, visibleShells, { skipInitialRun: true }],
      [environmentThreadShells.visibleThreadShellsAtom, visibleShells, { skipInitialRun: true }],
      [environmentProjects.projectsAtom, [], { skipInitialRun: true }],
      [
        serverEnvironment.settingsValueAtom(env),
        {
          ...DEFAULT_SERVER_SETTINGS,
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
  return {
    registry,
    resolveRequests,
    directRequests,
    writeRequests,
    runRequests,
    createRequests,
    updateRequests,
    firstFrame: firstFrame.resolve,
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
    [Symbol.dispose]: () => registry.dispose(),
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

function PlacedThread() {
  const params = useParams({ strict: false });
  const refKey = { environmentId: env, threadId: ThreadId.make(params.threadId ?? "ordinary") };
  const { threads, botSection, canRevealRoute } = useBotSidebarPartition(false, refKey);
  return (
    <SharedTooltipProvider>
      <div className="flex w-300 shrink-0 gap-2">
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
              rightPanelOpen={false}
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
  workspace: boolean | "sidebar" = false,
) {
  const root = createRootRoute({
    component: () => (
      <SidebarProvider>
        <Outlet />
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
        : workspace
          ? PlacedThread
          : () => (
              <>
                <BotSidebarUtilityItem
                  Item={({ label, onClick, icon }) => (
                    <button type="button" onClick={onClick} aria-label={label}>
                      {icon}
                    </button>
                  )}
                />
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
        .element(screen.getByRole("button", { name: "Bots, 1 deletion request pending" }))
        .toBeVisible();
      await screen.getByRole("button", { name: "Bots, 1 deletion request pending" }).click();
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
