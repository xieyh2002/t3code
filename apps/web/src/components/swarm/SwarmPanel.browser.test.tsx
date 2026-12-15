import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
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
  type AuthSessionState,
  SwarmFailure,
  SwarmMemberId,
  SwarmStreamEvent,
  SwarmId,
  ThreadId,
  EnvironmentId,
  type SwarmSnapshot,
  type SWARM_WS_RPCS,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { RpcGroup } from "effect/rpc";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { page, userEvent } from "vite-plus/test/browser";

import { environmentCatalog } from "~/connection/catalog";
import {
  useSwarmViewState,
  useViewActions,
  readBoardPosition,
  saveBoardPosition,
  swarmViewKey,
} from "./viewState";
import { markUnsupported, swarmSession, swarmCapabilities, swarmLive } from "./state";
import { connectionAtomRuntime } from "~/connection/runtime";
import { useRightPanelStore } from "~/rightPanelStore";
import { environmentPresentations } from "~/state/presentation";
import { environmentSession } from "~/state/session";
import { render } from "../../../test/render";
import { member, message, snapshot, threadRef } from "./swarm.test-fixtures";
import SwarmPanel, { SwarmTabBadge } from "./SwarmPanel";

const otherRef = { ...threadRef, environmentId: EnvironmentId.make("other") };
const decodeEvent = Schema.decodeUnknownSync(SwarmStreamEvent);
type SwarmClient = RpcGroup.HandlersFrom<(typeof SWARM_WS_RPCS)[number]>;

const harness = Effect.fn("SwarmTest.harness")(function* (
  input: {
    uncertain?: boolean;
    earlyDefect?: boolean;
    legacyList?: boolean;
    legacyAdd?: boolean;
    terminal?: boolean;
    longList?: boolean;
    listFails?: boolean;
    empty?: boolean;
    readOnly?: boolean;
  } = {},
) {
  const auth: AuthSessionState = {
    authenticated: true,
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test",
    },
    scopes: input.readOnly
      ? [AuthOrchestrationReadScope]
      : [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
  };
  const state = yield* SubscriptionRef.make<SupervisorConnectionState>({
    ...AVAILABLE_CONNECTION_STATE,
    desired: true,
    network: "online" as const,
    phase: "connected" as const,
  });
  const target = new PrimaryConnectionTarget({
    environmentId: threadRef.environmentId,
    label: "Swarm test",
    httpBaseUrl: "http://swarm.example.test",
    wsBaseUrl: "ws://swarm.example.test",
  });
  const frames = yield* Queue.unbounded<SwarmStreamEvent | "legacy" | "missing" | "defect">();
  const started = Promise.withResolvers<void>();
  const rejectPost = Promise.withResolvers<void>();
  const unsubscribed = Promise.withResolvers<void>();
  const killed: Parameters<SwarmClient["swarm.kill"]>[0][] = [];
  const added: Parameters<SwarmClient["swarm.add"]>[0][] = [];
  const failure = new SwarmFailure({ code: "not_available", message: "test failure" });
  let value: SwarmSnapshot = { ...snapshot, messages: [message(1)], nextSeq: 2 };
  if (input.terminal) value = { ...value, swarm: { ...value.swarm, status: "completed" } };
  if (input.longList)
    value = {
      ...value,
      members: Array.from({ length: 12 }, (_, i) => ({
        ...member,
        name: "dev" + i,
        id: SwarmMemberId.make("dev" + i),
      })),
    };
  const opened: string[] = [];
  const closed: string[] = [];
  const stops: string[] = [];
  let exists = !input.empty;
  let peak = 0;
  let subscriptions = 0;
  let creates = 0;
  let goalWrites = 0;
  let repairs = 0;
  const client = {
    "swarm.list": () =>
      Effect.suspend(() =>
        input.legacyList
          ? Effect.die(new Error("Unknown request tag: swarm.list"))
          : input.listFails || (input.terminal && creates > 0)
            ? Effect.fail(failure)
            : Effect.succeed(exists ? [value.swarm] : []),
      ),
    "swarm.get": () =>
      Effect.sync(() => {
        repairs++;
        return value;
      }),
    "swarm.subscribe": ({ swarmId }: Parameters<SwarmClient["swarm.subscribe"]>[0]) =>
      Stream.suspend(() => {
        subscriptions++;
        opened.push(swarmId);
        peak = Math.max(peak, opened.length - closed.length);
        return Stream.concat(
          input.earlyDefect && subscriptions === 1
            ? Stream.die(new Error("broken stream"))
            : Stream.make({ type: "snapshot" as const, snapshot: value }),
          Stream.fromQueue(frames).pipe(
            Stream.map((event) => {
              if (event === "missing") throw new Error("Unknown request tag: swarm.subscribe");
              if (event === "defect") throw new Error("broken stream");
              return event === "legacy"
                ? decodeEvent({
                    type: "overview.updated",
                    overview: { ...value.overview, updatedAt: "2026-01-01T00:00:00.000Z" },
                  })
                : event;
            }),
          ),
        ).pipe(
          Stream.ensuring(
            Effect.sync(() => {
              closed.push(swarmId);
              unsubscribed.resolve();
            }),
          ),
        );
      }),
    "swarm.post": () =>
      Effect.promise(() => {
        started.resolve();
        return rejectPost.promise;
      }).pipe(Effect.andThen(Effect.fail(failure))),
    "swarm.create": () =>
      Effect.sync(() => {
        creates++;
        if (input.uncertain) throw new Error("timeout");
        exists = true;
        value = { ...snapshot, overview: { ...snapshot.overview, goalMarkdown: "" }, members: [] };
        if (input.terminal)
          value = {
            ...value,
            swarm: { ...value.swarm, id: SwarmId.make("new"), title: "New group" },
          };
        return value;
      }),
    "swarm.overview": ({ goalMarkdown }: Parameters<SwarmClient["swarm.overview"]>[0]) =>
      Effect.suspend(() => {
        goalWrites++;
        if (!input.uncertain && goalWrites === 1) return Effect.fail(failure);
        const overview = { ...value.overview, revision: 2, goalMarkdown: goalMarkdown ?? "" };
        value = { ...value, overview };
        Queue.offerUnsafe(frames, { type: "overview.updated", swarmId: value.swarm.id, overview });
        return Effect.succeed(overview);
      }),
    "swarm.add": (request: Parameters<SwarmClient["swarm.add"]>[0]) =>
      Effect.suspend(() => {
        added.push(request);
        if (input.legacyAdd) return Effect.die(new Error("Unknown request tag: swarm.add"));
        if (added.length === 2) return Effect.fail(failure);
        const members = request.members.map((spec) => ({
          ...member,
          id: SwarmMemberId.make(spec.name),
          name: spec.name,
          preset: spec.preset ?? null,
          workspace: spec.workspace ?? "inherit",
        }));
        value = { ...value, members: [...value.members, ...members] };
        for (const entry of members)
          Queue.offerUnsafe(frames, { type: "member.updated", member: entry });
        return Effect.succeed({ members });
      }),
    "swarm.kill": (request: Parameters<SwarmClient["swarm.kill"]>[0]) =>
      Effect.suspend(() => {
        killed.push(request);
        if (request.memberName !== undefined) {
          if (request.reason !== "force") {
            return Effect.fail(
              new SwarmFailure({ code: "member_unmerged", message: "Confirm the worktree first" }),
            );
          }
          value = {
            ...value,
            members: value.members.map((entry) =>
              entry.name === request.memberName ? { ...entry, status: "killed" } : entry,
            ),
          };
          for (const entry of value.members)
            Queue.offerUnsafe(frames, { type: "member.updated", member: entry });
          return Effect.succeed({ swarm: value.swarm, members: value.members });
        }
        value = {
          ...value,
          swarm: { ...value.swarm, status: "paused", haltedReason: "emergency_stop" },
          members: value.members.map((member) => ({ ...member, status: "killed" })),
        };
        for (const member of value.members)
          Queue.offerUnsafe(frames, { type: "member.updated", member });
        Queue.offerUnsafe(frames, { type: "swarm.updated", swarm: value.swarm });
        return Effect.succeed({ swarm: value.swarm, members: value.members });
      }),
    "swarm.stop": ({ action }: Parameters<SwarmClient["swarm.stop"]>[0]) =>
      Effect.sync(() => {
        stops.push(action);
        value = {
          ...value,
          swarm: {
            ...value.swarm,
            status: action === "pause" ? "paused" : "active",
            haltedReason: action === "pause" ? "user" : null,
          },
        };
        Queue.offerUnsafe(frames, { type: "swarm.updated", swarm: value.swarm });
        return value.swarm;
      }),
  } satisfies Partial<SwarmClient>;
  const session = yield* SubscriptionRef.make(
    Option.some({
      client,
      initialConfig: Effect.never,
      subscribeServerConfig: () => Stream.never,
    } as unknown as RpcSession),
  );
  const reconnect = Promise.withResolvers<void>();
  yield* Effect.promise(() => reconnect.promise).pipe(
    Effect.andThen(
      SubscriptionRef.update(
        session,
        Option.map((old) => ({ ...old })),
      ),
    ),
    Effect.forkScoped,
  );
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target,
    state,
    session,
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const service = {
    run: (_environmentId, effect) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    stateChanges: () => SubscriptionRef.changes(state),
  } satisfies Pick<
    EnvironmentRegistry.EnvironmentRegistry["Service"],
    "run" | "followStream" | "stateChanges"
  >;
  const registry = AtomRegistry.make({
    initialValues: [
      [
        environmentSession.sessionStateAtom(otherRef.environmentId),
        AsyncResult.success(auth),
        { skipInitialRun: true },
      ],
      [
        environmentPresentations.connectionPhaseAtom(otherRef.environmentId),
        "connected",
        { skipInitialRun: true },
      ],
      [
        environmentCatalog.catalogValueAtom,
        {
          isReady: true,
          entries: new Map([
            [threadRef.environmentId, { target, enabled: true, profile: Option.none() }],
            [otherRef.environmentId, { target, enabled: true, profile: Option.none() }],
          ]),
        },
        { skipInitialRun: true },
      ],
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
        environmentPresentations.connectionPhaseAtom(threadRef.environmentId),
        "connected",
        { skipInitialRun: true },
      ],
      [
        environmentSession.sessionStateAtom(threadRef.environmentId),
        AsyncResult.success(auth),
        { skipInitialRun: true },
      ],
    ],
  });
  registry.mount(environmentSession.sessionStateAtom(otherRef.environmentId));
  registry.mount(environmentPresentations.connectionPhaseAtom(otherRef.environmentId));
  yield* Effect.acquireRelease(
    Effect.sync(() => useRightPanelStore.getState().open(threadRef, "swarm")),
    () =>
      Effect.sync(() => {
        registry.dispose();
        useRightPanelStore.getState().closeSurface(threadRef, "swarm");
      }),
  );
  return {
    registry,
    started,
    rejectPost,
    killed,
    added,
    unsubscribed,
    opened,
    closed,
    stops,
    peak: () => peak,
    goalWrites: () => goalWrites,
    defect() {
      Queue.offerUnsafe(frames, "defect");
    },
    external() {
      if (input.uncertain)
        value = { ...snapshot, overview: { ...snapshot.overview, goalMarkdown: "" }, members: [] };
      exists = true;
    },
    legacy(mode: "legacy" | "missing") {
      Queue.offerUnsafe(frames, mode);
    },
    reconnect: reconnect.resolve,
    access(scopes: NonNullable<AuthSessionState["scopes"]>) {
      registry
        .ensureNode(environmentSession.sessionStateAtom(threadRef.environmentId))
        .setInitialValue(AsyncResult.success({ ...auth, scopes }));
    },
    subscriptions: () => subscriptions,
    creates: () => creates,
    repairs: () => repairs,
    replayGap() {
      value = { ...value, messages: [message(1), message(2), message(3)], nextSeq: 4 };
      Queue.offerUnsafe(frames, { type: "message.appended", message: message(3) });
      Queue.offerUnsafe(frames, { type: "message.appended", message: message(4) });
    },
  };
});

it.effect("shares one stream and can stop while a message is in flight", () =>
  Effect.gen(function* () {
    const { registry, started, rejectPost, killed, subscriptions, unsubscribed } = yield* harness();
    yield* Effect.promise(async () => {
      await using screen = await render(
        <RegistryContext.Provider value={registry}>
          <div className="h-[660px] w-[360px]">
            <SwarmPanel threadRef={threadRef} />
          </div>
          <SwarmTabBadge threadRef={threadRef} />
        </RegistryContext.Provider>,
      );
      await expect.element(screen.getByLabelText("Working: 1")).toBeInTheDocument();
      expect(subscriptions()).toBe(1);
      await screen.getByRole("button", { name: "Board", exact: true }).click();
      const input = screen.getByRole("textbox", {
        name: "Write a message and use @ to mention members",
      });
      await userEvent.type(input, "@b");
      await expect.element(screen.getByRole("option", { name: "@builder" })).toBeVisible();
      await userEvent.keyboard("{Tab}");
      await userEvent.type(input, "please check");
      await userEvent.keyboard("{Enter}");
      await started.promise;
      await screen.getByRole("button", { name: "Emergency stop" }).click();
      await expect
        .element(screen.getByText("Emergency stop activated. Pending deliveries were canceled."))
        .toBeVisible();
      expect(killed).toEqual([{ swarmId: snapshot.swarm.id }]);
      await expect.element(screen.getByLabelText("Working: 0")).toBeInTheDocument();
      await expect.element(input).toBeDisabled();
      rejectPost.resolve();
      await expect
        .element(screen.getByText(/Could not send\. Your draft was kept\./))
        .toBeVisible();
      await expect.element(input).toHaveValue("@builder please check");
      await screen.getByRole("button", { name: "Resume", exact: true }).click();
      await expect.element(input).toBeEnabled();
      expect(subscriptions()).toBe(1);
      await screen.unmount();
      await unsubscribed.promise;
    });
  }),
);

it.effect("keeps an unsuccessful read out of the creation form", () =>
  Effect.gen(function* () {
    const { registry } = yield* harness({ listFails: true });
    yield* Effect.promise(async () => {
      await using screen = await render(
        <RegistryContext.Provider value={registry}>
          <SwarmPanel threadRef={threadRef} />
        </RegistryContext.Provider>,
      );
      await expect
        .element(screen.getByRole("alert").filter({ hasText: "This action is unavailable." }))
        .toBeVisible();
      await expect.element(screen.getByLabelText("Goal (Markdown)")).not.toBeInTheDocument();
    });
  }),
);

it.effect("retries the failed goal write and adds only the outstanding preset member", () =>
  Effect.gen(function* () {
    const { registry, creates, added } = yield* harness({ empty: true });
    yield* Effect.promise(async () => {
      await using screen = await render(
        <RegistryContext.Provider value={registry}>
          <SwarmPanel threadRef={threadRef} />
        </RegistryContext.Provider>,
      );
      await screen.getByLabelText("Title").fill("Test release");
      await screen.getByLabelText("Goal (Markdown)").fill("Release checklist");
      await screen.getByRole("checkbox", { name: "Frontend implementation" }).click();
      await screen.getByRole("checkbox", { name: "Backend implementation" }).click();
      await screen.getByLabelText("Task", { exact: true }).nth(0).fill("Build the views");
      await screen.getByLabelText("Task", { exact: true }).nth(1).fill("Build the service");
      await screen.getByRole("button", { name: "Initialize Swarm" }).click();
      await expect
        .element(screen.getByText("Swarm created. The goal was not saved."))
        .toBeVisible();
      await screen.getByRole("button", { name: "Retry saving goal" }).click();
      await expect
        .element(screen.getByText("Some members were not added. Check the roster."))
        .toBeVisible();
      await screen.getByRole("button", { name: "Retry adding remaining members" }).click();
      await expect.element(screen.getByText("Release checklist", { exact: true })).toBeVisible();
      expect(creates()).toBe(1);
      expect(added.map((request) => request.members[0])).toEqual([
        { name: "frontend", preset: "frontend", task: "Build the views", workspace: "worktree" },
        { name: "backend", preset: "backend", task: "Build the service", workspace: "worktree" },
        { name: "backend", preset: "backend", task: "Build the service", workspace: "worktree" },
      ]);
    });
  }),
);

it.effect(
  "repairs one gap while applying a following frame and leaving a read-only client unable to write",
  () =>
    Effect.gen(function* () {
      const { registry, replayGap, repairs, subscriptions } = yield* harness({ readOnly: true });
      yield* Effect.promise(async () => {
        await using screen = await render(
          <RegistryContext.Provider value={registry}>
            <div className="h-[660px] w-[360px]">
              <SwarmPanel threadRef={threadRef} />
            </div>
          </RegistryContext.Provider>,
        );
        await screen.getByRole("button", { name: "Board", exact: true }).click();
        await expect.element(screen.getByText("Message 1", { exact: true })).toBeVisible();
        await expect
          .element(screen.getByRole("button", { name: "Emergency stop" }))
          .not.toBeInTheDocument();
        await expect
          .element(
            screen.getByRole("textbox", { name: "Write a message and use @ to mention members" }),
          )
          .toBeDisabled();
        replayGap();
        await expect.element(screen.getByText("Message 4", { exact: true })).toBeVisible();
        await expect.element(screen.getByText("Message 2", { exact: true })).toBeVisible();
        await expect.element(screen.getByText("Message 3", { exact: true })).toBeVisible();
        expect(repairs()).toBe(1);
        expect(subscriptions()).toBe(1);
      });
    }),
);

it.effect(
  "requires a second confirmation for a worktree and keeps the kill scoped to the member",
  () =>
    Effect.gen(function* () {
      const { registry, killed } = yield* harness();
      yield* Effect.promise(async () => {
        await using screen = await render(
          <RegistryContext.Provider value={registry}>
            <div className="h-[660px] w-[360px]">
              <SwarmPanel threadRef={threadRef} />
            </div>
          </RegistryContext.Provider>,
        );
        await screen.getByRole("button", { name: "Members", exact: true }).click();
        await screen.getByLabelText("View details for builder").click();
        await screen.getByRole("button", { name: "Terminate member", exact: true }).click();
        let dialog = page.getByRole("alertdialog");
        await dialog.getByRole("button", { name: "Terminate member", exact: true }).click();
        await expect
          .element(dialog.getByText("Review worktree changes before forcing termination."))
          .toBeVisible();
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        expect(killed).toEqual([{ swarmId: snapshot.swarm.id, memberName: "builder" }]);
        await screen.getByRole("button", { name: "Terminate member", exact: true }).click();
        dialog = page.getByRole("alertdialog");
        await dialog.getByRole("button", { name: "Terminate member", exact: true }).click();
        await dialog.getByRole("button", { name: "Confirm forced termination" }).click();
        await expect.element(screen.getByText("Terminated", { exact: true }).first()).toBeVisible();
        expect(killed.at(-1)).toEqual({
          swarmId: snapshot.swarm.id,
          memberName: "builder",
          reason: "force",
        });
      });
    }),
);

function panels(registry: AtomRegistry.AtomRegistry, width = 360) {
  return (
    <RegistryContext.Provider value={registry}>
      <div style={{ width, height: 660 }}>
        <SwarmPanel threadRef={threadRef} />
      </div>
      <SwarmTabBadge threadRef={threadRef} />
    </RegistryContext.Provider>
  );
}

it.effect.each(["legacy", "missing"] as const)("%s 不兼容时面板和角标退订，换连接后恢复", (mode) =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await expect.element(screen.getByLabelText("Working: 1")).toBeInTheDocument();
      const removed = Promise.withResolvers<void>();
      h.registry.onNodeRemoved = (node) => {
        if (node.atom === swarmLive(threadRef, snapshot.swarm.id)) removed.resolve();
      };
      h.legacy(mode);
      const notice = screen.getByText("Update the server to use this version of Swarm.");
      await expect.element(notice).toBeVisible();
      await h.unsubscribed.promise;
      await removed.promise;
      expect(h.registry.getNodes().has(swarmLive(threadRef, snapshot.swarm.id))).toBe(false);
      await expect.element(screen.getByText(snapshot.swarm.title)).not.toBeInTheDocument();
      await expect
        .element(screen.getByRole("button", { name: "Pause", exact: true }))
        .not.toBeInTheDocument();
      await expect.element(screen.getByLabelText("Working: 1")).not.toBeInTheDocument();
      await screen.rerender(<div />);
      await screen.rerender(panels(h.registry));
      await expect.element(notice).toBeVisible();
      expect(h.subscriptions()).toBe(1);
      h.reconnect();
      await expect.element(screen.getByLabelText("Working: 1")).toBeInTheDocument();
      expect(h.subscriptions()).toBe(2);
    });
  }),
);

it.effect("空白创建表单刷新后显示其他设备创建的群", () =>
  Effect.gen(function* () {
    const h = yield* harness({ empty: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await expect.element(screen.getByLabelText("Title")).toBeVisible();
      h.external();
      await screen.getByRole("button", { name: "Refresh" }).click();
      await expect.element(screen.getByText(snapshot.swarm.title)).toBeVisible();
      await expect.element(screen.getByLabelText("Title")).not.toBeInTheDocument();
      expect(h.subscriptions()).toBe(1);
    });
  }),
);

it.effect("终态群新建后即使列表刷新失败也只保留新群订阅", () =>
  Effect.gen(function* () {
    const h = yield* harness({ terminal: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await screen.getByRole("button", { name: "Initialize Swarm" }).click();
      await screen.getByLabelText("Title").fill("New group");
      await screen.getByLabelText("Goal (Markdown)").fill("New goal");
      await screen.getByRole("button", { name: "Initialize Swarm" }).click();
      await expect
        .element(screen.getByText("Swarm created. The goal was not saved."))
        .toBeVisible();
      await h.unsubscribed.promise;
      await expect.element(screen.getByLabelText("Working: 0")).toBeInTheDocument();
      await screen.getByRole("button", { name: "Retry saving goal" }).click();
      await expect.element(screen.getByText("New group", { exact: true })).toBeVisible();
      expect(h.opened).toEqual([snapshot.swarm.id, "new"]);
      expect(h.closed).toEqual([snapshot.swarm.id]);
      expect(h.peak()).toBeLessThanOrEqual(1);
    });
  }),
);

it.effect("添加接口不兼容只影响本环境的当前连接", () =>
  Effect.gen(function* () {
    const h = yield* harness({ legacyAdd: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await screen.getByRole("button", { name: "Members", exact: true }).click();
      const add = screen.getByRole("button", { name: "Add member", exact: true });
      await add.click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabelText("Task", { exact: true }).fill("Implement");
      await dialog.getByRole("button", { name: "Add member", exact: true }).click();
      const notice = screen.getByText("This server cannot add members from the panel yet.").first();
      await expect.element(notice).toBeInTheDocument();
      await screen.rerender(<div />);
      await screen.rerender(panels(h.registry));
      await expect.element(notice).toBeVisible();
      await expect.element(add).toBeDisabled();
      await screen.rerender(
        <RegistryContext.Provider value={h.registry}>
          <SwarmPanel threadRef={otherRef} />
        </RegistryContext.Provider>,
      );
      await expect.element(screen.getByText(snapshot.overview.goalMarkdown)).toBeVisible();
      await expect.element(notice).not.toBeInTheDocument();
      await screen.rerender(panels(h.registry));
      await expect.element(add).toBeDisabled();
      expect(h.registry.get(swarmCapabilities(EnvironmentId.make("other"))).addUnsupported).toBe(
        false,
      );
      h.reconnect();
      await expect.element(add).toBeEnabled();
      await expect.element(notice).not.toBeInTheDocument();
    });
  }),
);

function FilterProbe() {
  const key = swarmViewKey(threadRef, snapshot.swarm.id);
  const { updateSwarmView } = useViewActions(threadRef);
  const sender = useSwarmViewState(key, "sender");
  const kind = useSwarmViewState(key, "kind");
  return (
    <button
      type="button"
      onClick={() => updateSwarmView(key, () => ({ sender: "user", kind: "chat" }))}
    >
      {sender}/{kind}
    </button>
  );
}

it.effect.each(["撤权", "移除环境"])("面板卸载后%s清除草稿和滚动锚点", (reason) =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      const board = screen.getByRole("button", { name: "Board", exact: true });
      await board.click();
      const input = screen.getByRole("textbox", {
        name: "Write a message and use @ to mention members",
      });
      await input.fill("private");
      const probe = (
        <RegistryContext.Provider value={h.registry}>
          <FilterProbe />
        </RegistryContext.Provider>
      );
      await screen.rerender(probe);
      await screen.getByRole("button", { name: "/", exact: true }).click();
      await expect.element(screen.getByRole("button", { name: "user/chat" })).toBeVisible();
      const id = threadRef.environmentId;
      const session = swarmSession(id);
      markUnsupported(h.registry, id, h.registry.get(session), "addUnsupported");
      expect(h.registry.get(swarmCapabilities(id)).addUnsupported).toBe(true);
      const listeners = () =>
        [environmentSession.sessionStateAtom(id), environmentCatalog.catalogValueAtom, session].map(
          (atom) => h.registry.getNodes().get(atom)?.listeners.size ?? 0,
        );
      expect(listeners()).toEqual([1, 1, 1]);
      await screen.rerender(<div />);
      const key = swarmViewKey(threadRef, snapshot.swarm.id);
      saveBoardPosition(key, { id: "anchor", offset: 8 }, h.registry);
      expect(readBoardPosition(key)?.id).toBe("anchor");
      const sibling = { ...threadRef, threadId: ThreadId.make("sibling") };
      const siblingKey = swarmViewKey(sibling, snapshot.swarm.id);
      useRightPanelStore.getState().open(sibling, "swarm");
      saveBoardPosition(siblingKey, { id: "second", offset: 1 }, h.registry);
      expect(readBoardPosition(siblingKey)?.id).toBe("second");
      if (reason === "撤权") {
        h.access([]);
        h.access([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]);
      } else {
        const node = h.registry.ensureNode(environmentCatalog.catalogValueAtom);
        const previous = node.value();
        node.setInitialValue({ isReady: true, entries: new Map() });
        node.setInitialValue(previous);
      }
      expect(listeners()).toEqual([0, 0, 0]);
      expect(h.registry.get(swarmCapabilities(id))).toEqual({
        subscribeUnsupported: false,
        addUnsupported: false,
      });
      await screen.rerender(probe);
      await expect.element(screen.getByRole("button", { name: "/", exact: true })).toBeVisible();
      expect(readBoardPosition(key)).toBeUndefined();
      expect(readBoardPosition(siblingKey)).toBeUndefined();
      useRightPanelStore.getState().closeSurface(sibling, "swarm");
      await screen.rerender(panels(h.registry));
      await expect.element(screen.getByText(snapshot.overview.goalMarkdown)).toBeVisible();
      await board.click();
      await expect.element(input).toHaveValue("");
    });
  }),
);

it.effect("普通暂停与恢复，长提及列表键盘导航保持选中项可见", () =>
  Effect.gen(function* () {
    const h = yield* harness({ longList: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await screen.getByRole("button", { name: "Pause", exact: true }).click();
      await expect.element(screen.getByText("Paused by the user.")).toBeVisible();
      await screen.getByRole("button", { name: "Resume", exact: true }).click();
      await expect
        .element(screen.getByRole("button", { name: "Pause", exact: true }))
        .toBeEnabled();
      expect(h.stops).toEqual(["pause", "resume"]);
      await screen.getByRole("button", { name: "Board", exact: true }).click();
      await userEvent.type(
        screen.getByRole("textbox", { name: "Write a message and use @ to mention members" }),
        "@",
      );
      await userEvent.keyboard("{ArrowDown}".repeat(10));
      const list = screen.getByRole("listbox").element();
      const item = screen.getByRole("option", { name: "@dev8", exact: true }).element();
      expect(item.getAttribute("aria-selected")).toBe("true");
      expect(list.scrollTop).toBeGreaterThan(0);
      expect(item.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        list.getBoundingClientRect().bottom + 1,
      );
      await userEvent.keyboard("{ArrowUp}".repeat(10));
      const top = screen.getByRole("option").first().element();
      expect(top.getAttribute("aria-selected")).toBe("true");
      expect(top.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        list.getBoundingClientRect().top - 1,
      );
      expect(list.scrollTop).toBeLessThanOrEqual(4);
    });
  }),
);

it.effect("宽屏概览和消息板分别占据夹取后的宽度和剩余宽度", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry, 880));
      for (const width of [880, 1024]) {
        await screen.rerender(panels(h.registry, width));
        const goal = screen.getByText(snapshot.overview.goalMarkdown);
        await expect.element(goal).toBeVisible();
        const left = goal.element().closest(".overflow-auto")?.parentElement;
        const expected = Math.min(360, width * 0.36);
        expect(left?.getBoundingClientRect().width).toBeCloseTo(expected, 1);
        expect(left?.nextElementSibling?.getBoundingClientRect().width).toBeCloseTo(
          width - expected,
          1,
        );
      }
    });
  }),
);

it.effect("列表接口缺失时不打开创建表单或订阅", () =>
  Effect.gen(function* () {
    const h = yield* harness({ legacyList: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await expect
        .element(screen.getByText("Update the server to use this version of Swarm."))
        .toBeVisible();
      expect(h.registry.get(swarmCapabilities(threadRef.environmentId)).subscribeUnsupported).toBe(
        true,
      );
      expect(h.subscriptions()).toBe(0);
      await expect.element(screen.getByLabelText("Title")).not.toBeInTheDocument();
    });
  }),
);

it.effect("外部建群不覆盖已编辑的表单，取消后显示新群", () =>
  Effect.gen(function* () {
    const h = yield* harness({ empty: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await screen.getByLabelText("Title").fill("draft");
      h.external();
      h.reconnect();
      await expect.element(screen.getByLabelText("Working: 1")).toBeInTheDocument();
      await expect.element(screen.getByLabelText("Title")).toHaveValue("draft");
      await screen.getByRole("button", { name: "Cancel" }).click();
      await expect.element(screen.getByText(snapshot.swarm.title)).toBeVisible();
    });
  }),
);

it.effect.each(["打开", "确认"])("创建结果未知时同名外部群必须手动%s", (decision) =>
  Effect.gen(function* () {
    const h = yield* harness({ empty: true, uncertain: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      const title = screen.getByLabelText("Title");
      const goal = screen.getByLabelText("Goal (Markdown)");
      const task = screen.getByLabelText("Task", { exact: true });
      await title.fill(snapshot.swarm.title);
      await goal.fill("Release checklist");
      await screen.getByRole("checkbox", { name: "Frontend implementation" }).click();
      await task.fill("Build the views");
      await screen.getByRole("button", { name: "Initialize Swarm" }).click();
      await expect
        .element(screen.getByText("The outcome is unknown. Refresh to check."))
        .toBeVisible();
      h.external();
      await screen.getByRole("button", { name: "Refresh" }).click();
      await expect.element(screen.getByText(snapshot.swarm.title + " · Active")).toBeVisible();
      await expect.element(title).toHaveValue(snapshot.swarm.title);
      await expect.element(goal).toHaveValue("Release checklist");
      await expect.element(task).toHaveValue("Build the views");
      expect(h.goalWrites()).toBe(0);
      expect(h.added).toHaveLength(0);
      const apply = decision === "确认";
      await screen
        .getByRole("button", {
          name: apply ? "I created this Swarm. Apply my goal and members." : "Open existing Swarm",
        })
        .click();
      await expect.element(screen.getByText(snapshot.swarm.title, { exact: true })).toBeVisible();
      expect(h.creates()).toBe(1);
      expect(h.goalWrites()).toBe(apply ? 1 : 0);
      expect(h.added).toHaveLength(apply ? 1 : 0);
    });
  }),
);

it.effect.each([true, false])("未知订阅缺陷停用写入，刷新恢复，首帧前 %s", (earlyDefect) =>
  Effect.gen(function* () {
    const h = yield* harness({ earlyDefect });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      const pause = screen.getByRole("button", { name: "Pause", exact: true });
      const badge = screen.getByLabelText("Working: 1");
      if (!earlyDefect) {
        await expect.element(badge).toBeInTheDocument();
        await expect.element(pause).toBeEnabled();
        h.defect();
      }
      await expect.element(screen.getByText("Could not load Swarm.")).toBeVisible();
      if (!earlyDefect) await expect.element(pause).toBeDisabled();
      await expect.element(badge).not.toBeInTheDocument();
      await expect
        .element(screen.getByText("Update the server to use this version of Swarm."))
        .not.toBeInTheDocument();
      expect(h.subscriptions()).toBe(1);
      await screen.getByRole("button", { name: earlyDefect ? "Retry" : "Refresh" }).click();
      await expect.element(pause).toBeEnabled();
      await expect.element(badge).toBeInTheDocument();
      expect(h.subscriptions()).toBe(2);
    });
  }),
);
