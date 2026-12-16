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
  ThreadId,
  type AuthSessionState,
  type BOT_WS_RPCS,
  BotFailure,
  BotRunId,
  type BotRun,
  type BotMemoryDocument,
  type BotStreamEvent,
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
import { expect, it } from "@effect/vitest";
import { page, userEvent } from "vite-plus/test/browser";
import { environmentCatalog } from "~/connection/catalog";
import { connectionAtomRuntime } from "~/connection/runtime";
import { Route as BotsRoute } from "~/routes/_chat.bots";
import { environmentPresentations } from "~/state/presentation";
import { environmentProjects } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { environmentSession } from "~/state/session";
import { act, render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import {
  approval,
  binding,
  detail,
  env,
  now,
  run,
  secretary,
  snapshot,
  specialist,
} from "./bot.test-fixtures";
import { BotSidebarUtilityItem, BotThreadBannerSlot, useBotPaletteAction } from "./entry";
import {
  BotOverviewIcon,
  ProjectBotIcon,
  SecretaryBotIcon,
  SpecialistBotIcon,
  roleColors,
} from "./BotIcons";

type BotClient = RpcGroup.HandlersFrom<(typeof BOT_WS_RPCS)[number]>;

const fixture = Effect.fnUntraced(function* ({
  pending = true,
  writable = true,
  refuseMemory = false,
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
  let revision = 1;
  let rows = snapshot.snapshot.bots;
  let pendingApproval = pending;
  let reads = 0;
  let peak = 0;
  let subscriptions = 0;
  let found = 0;
  const resolveRequests: Parameters<BotClient["bot.resolveDeleteApproval"]>[0][] = [];
  const directRequests: Parameters<BotClient["bot.delete"]>[0][] = [];
  const writeRequests: Parameters<BotClient["bot.memoryWrite"]>[0][] = [];
  const runRequests: Parameters<BotClient["bot.listRuns"]>[0][] = [];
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
  const client = {
    "bot.list": () => Effect.sync(() => rows),
    "bot.get": (input) =>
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
    "bot.subscribe": () =>
      Stream.suspend(() => {
        subscriptions++;
        peak = Math.max(peak, subscriptions);
        return Stream.concat(
          Stream.make({
            type: "snapshot",
            revision,
            snapshot: {
              ...snapshot.snapshot,
              revision,
              bots: rows,
              deleteApprovals: pendingApproval ? [approval] : [],
            },
          } satisfies BotStreamEvent),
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
      Effect.sync(() =>
        pendingApproval
          ? [{ approval, targetBot: specialist, impact: detail(specialist).deleteImpact }]
          : [],
      ),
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
        Queue.offerUnsafe(events, {
          type: "bot.deleted",
          botId: input.botId,
          revision: ++revision,
        });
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
      [environmentProjects.projectsAtom, [], { skipInitialRun: true }],
      [serverEnvironment.settingsValueAtom(env), DEFAULT_SERVER_SETTINGS, { skipInitialRun: true }],
    ],
  });
  registry.mount(connectionAtomRuntime);
  registry.mount(environmentCatalog.catalogValueAtom);
  registry.mount(environmentSession.sessionStateAtom(env));
  registry.mount(environmentPresentations.connectionPhaseAtom(env));
  return {
    registry,
    resolveRequests,
    directRequests,
    writeRequests,
    runRequests,
    updateRun: (value: BotRun) =>
      Queue.offerUnsafe(events, {
        type: "run.updated",
        run: value,
        revision: ++revision,
      }),
    stopped: stopped.promise,
    stats: () => ({ reads, peak, subscriptions, found }),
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

function routed(registry: AtomRegistry.AtomRegistry, path: string) {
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
    component: () => (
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

it.live("绑定撤除立即隐藏识别条，普通聊天没有 DOM 或记忆请求", () =>
  Effect.gen(function* () {
    using h = yield* fixture();
    yield* Effect.promise(async () => {
      const ordinary = { environmentId: env, threadId: ThreadId.make("ordinary") };
      const view = (threadId: ThreadId) => (
        <RegistryContext.Provider value={h.registry}>
          <div data-testid="banner-slot">
            <BotThreadBannerSlot refKey={{ ...ordinary, threadId }} />
          </div>
        </RegistryContext.Provider>
      );
      await using screen = await render(view(binding.threadId));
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
      expect(h.stats().found).toBeLessThanOrEqual(2);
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
