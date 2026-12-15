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
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import type { RpcSession } from "@t3tools/client-runtime/rpc";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AssetCreateUrlInput,
  type AuthSessionState,
  ProviderDriverKind,
  ProviderInstanceId,
  type ReviewDiffPreviewInput,
  type ReviewDiffPreviewResult,
  type ServerProvider,
  type SwarmMember,
  SwarmFailure,
  SwarmMemberId,
  SwarmStreamEvent,
  SwarmId,
  ThreadId,
  EnvironmentId,
  type SwarmSnapshot,
  type SWARM_WS_RPCS,
} from "@t3tools/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { RpcGroup } from "effect/rpc";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { vi } from "vite-plus/test";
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
import { environmentThreadShells } from "~/state/threads";
import { environmentPresentations } from "~/state/presentation";
import { environmentSession } from "~/state/session";
import { serverEnvironment } from "~/state/server";
import { render } from "../../../test/render";
import { member, message, snapshot, threadRef } from "./swarm.test-fixtures";
import SwarmPanel, { SwarmTabBadge } from "./SwarmPanel";

const otherRef = { ...threadRef, environmentId: EnvironmentId.make("other") };
const decodeEvent = Schema.decodeUnknownSync(SwarmStreamEvent);
type SwarmClient = RpcGroup.HandlersFrom<(typeof SWARM_WS_RPCS)[number]>;

type M3Client = SwarmClient & {
  "assets.createUrl": (input: AssetCreateUrlInput) => unknown;
  "review.getDiffPreview": (input: ReviewDiffPreviewInput) => unknown;
};

const childThreadId = ThreadId.make("builder-thread");
const worktreeMember: SwarmMember = {
  ...member,
  childThreadId,
  status: "waiting",
  baseRef: "1234567890abcdef1234567890abcdef12345678",
  forkedFrom: "coordinator",
  options: [
    { id: "serviceTier", value: "priority" },
    { id: "reasoningEffort", value: "high" },
  ],
};
const openCodeModel = "magpie/group/deepseek-v4.1-flash";
const coordinatorInstance = ProviderInstanceId.make("opencode");
const coordinator = presentThreadShell(threadRef.environmentId, {
  id: threadRef.threadId,
  projectId: snapshot.swarm.projectId,
  title: "Coordinator",
  createdBy: "user",
  creationSource: "web",
  providerInstanceId: coordinatorInstance,
  modelSelection: { instanceId: coordinatorInstance, model: openCodeModel },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadRef.threadId },
  forkedFrom: null,
  activeProviderThreadId: null,
  latestRunId: null,
  activeRunId: null,
  status: "idle",
  pendingRuntimeRequest: null,
  latestVisibleMessage: null,
  latestUserMessageAt: null,
  hasActionableProposedPlan: false,
  pendingBackgroundTasks: [],
  providerInstanceHistory: [],
  itemCount: 0,
  visibleItemCount: 0,
  createdAt: snapshot.swarm.createdAt,
  updatedAt: snapshot.swarm.updatedAt,
  archivedAt: null,
  deletedAt: null,
  settledOverride: null,
  settledAt: null,
});

function provider(instanceId: string, driver: string, models: string[]): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    availability: "available",
    version: null,
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
    slashCommands: [],
    skills: [],
  };
}

const providers = [
  provider("codex", "codex", ["gpt-6.3-astra", "gpt-6.2-sol", "aoko", "gpt-5"]),
  provider("opencode", "opencode", [
    openCodeModel,
    "magpie/workbuddy/glm-5.4",
    "magpie/workbuddy/minimax-m4",
  ]),
  provider("another-codex", "codex", ["gpt-6.3-astra"]),
  provider("claude", "claude", ["gpt-6.3-astra"]),
];

const harness = Effect.fn("SwarmTest.harness")(function* (
  input: {
    uncertain?: boolean;
    earlyDefect?: boolean;
    legacyList?: boolean;
    legacyAdd?: boolean;
    terminal?: "stopped" | "completed";
    longList?: boolean;
    listFails?: boolean;
    empty?: boolean;
    readOnly?: boolean;
    filesAllowed?: boolean;
    m3?: boolean;
    modelBusy?: boolean;
    legacyModel?: boolean;
    legacyMerge?: boolean;
    reviewFails?: boolean;
    preview?: "missing" | "truncated" | "empty" | "no-sources" | "no-merge-base";
    timeline?: SwarmSnapshot["overview"]["timeline"];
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
    permissions: [
      AuthOrchestrationReadScope,
      ...(input.readOnly ? [] : [AuthOrchestrationOperateScope]),
      ...(input.filesAllowed ? [AuthFilesystemReadScope] : []),
    ],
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
  const modelRequests: Parameters<SwarmClient["swarm.model"]>[0][] = [];
  const mergeRequests: Parameters<SwarmClient["swarm.merge"]>[0][] = [];
  const assetRequests: AssetCreateUrlInput[] = [];
  const reviewRequests: ReviewDiffPreviewInput[] = [];
  let assetActive = 0;
  let assetPeak = 0;
  const assetBatchStarted = Promise.withResolvers<void>();
  const releaseAssets = Promise.withResolvers<void>();
  const failure = new SwarmFailure({ code: "not_available", message: "test failure" });
  let value: SwarmSnapshot = { ...snapshot, messages: [message(1)], nextSeq: 2 };
  if (input.timeline)
    value = { ...value, overview: { ...value.overview, timeline: input.timeline } };
  if (input.m3)
    value = {
      ...value,
      members: [
        worktreeMember,
        {
          ...worktreeMember,
          name: "reviewer",
          id: SwarmMemberId.make("reviewer"),
          status: "stopped",
        },
        { ...worktreeMember, name: "worker", id: SwarmMemberId.make("worker"), status: "working" },
      ],
    };
  if (input.terminal) value = { ...value, swarm: { ...value.swarm, status: input.terminal } };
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
  function updateMember(name: string, update: Partial<SwarmMember>) {
    const previous = value.members.find((entry) => entry.name === name);
    if (!previous) throw new Error("Missing fixture member");
    const next = { ...previous, ...update };
    value = {
      ...value,
      members: value.members.map((entry) => (entry === previous ? next : entry)),
    };
    Queue.offerUnsafe(frames, { type: "member.updated", member: next });
    return next;
  }

  const client = {
    "assets.createUrl": (request: AssetCreateUrlInput) =>
      Effect.gen(function* () {
        assetRequests.push(request);
        assetActive++;
        assetPeak = Math.max(assetPeak, assetActive);
        if (assetActive === 6) assetBatchStarted.resolve();
        const resource = request.resource;
        const path = resource._tag === "media-file" ? resource.path : "";
        return yield* Effect.promise(() => releaseAssets.promise).pipe(
          Effect.as({
            relativeUrl:
              path === "shots/preview.png" ? "/favicon-32x32.png" : "/missing-swarm-fixture.png",
            expiresAt: 2_000_000_000_000,
            imageDimensions: { width: 32, height: 32 },
          }),
          Effect.ensuring(
            Effect.sync(() => {
              assetActive--;
            }),
          ),
        );
      }),
    "review.getDiffPreview": (request: ReviewDiffPreviewInput) =>
      Effect.sync(() => {
        reviewRequests.push(request);
        if (input.reviewFails) throw new Error("Worktree permission refused");
        if (input.preview === "no-sources") {
          return {
            cwd: request.cwd,
            generatedAt: snapshot.swarm.createdAt,
            sources: [],
          } satisfies ReviewDiffPreviewResult;
        }
        if (input.preview === "no-merge-base") {
          return {
            cwd: request.cwd,
            generatedAt: snapshot.swarm.createdAt,
            sources: [
              {
                id: "branch",
                kind: "branch-range",
                title: "Changes",
                baseRef: request.baseRef ?? null,
                headRef: "fixture",
                diff: "",
                diffHash: "fixture",
                truncated: false,
                files: [],
              },
            ],
          } satisfies ReviewDiffPreviewResult;
        }
        return {
          cwd: request.cwd,
          generatedAt: snapshot.swarm.createdAt,
          sources: [
            {
              id: "branch",
              kind: "branch-range",
              title: "Changes",
              baseRef: request.baseRef ?? null,
              headRef: "fixture",
              mergeBase: request.baseRef ?? "HEAD",
              diff:
                input.preview === "missing" || input.preview === "empty" ? "" : "+patched content",
              diffHash: "fixture",
              truncated: input.preview === "truncated",
              ...(input.preview === "missing" || input.preview === "truncated"
                ? {}
                : {
                    files:
                      input.preview === "empty"
                        ? []
                        : [{ path: "fixture.txt", previousPath: null, additions: 4, deletions: 2 }],
                  }),
            },
            {
              id: "working",
              kind: "working-tree",
              title: "Uncommitted",
              baseRef: null,
              headRef: "HEAD",
              diff: "+overlapping content",
              diffHash: "working",
              truncated: false,
              files: [{ path: "fixture.txt", previousPath: null, additions: 4, deletions: 2 }],
            },
          ],
        } satisfies ReviewDiffPreviewResult;
      }),
    "swarm.model": (request: Parameters<SwarmClient["swarm.model"]>[0]) =>
      Effect.suspend(() => {
        modelRequests.push(request);
        if (input.legacyModel) return Effect.die(new Error("Unknown request tag: swarm.model"));
        if (input.modelBusy && modelRequests.length === 1) {
          return Effect.fail(
            new SwarmFailure({ code: "member_busy", message: "Member is working" }),
          );
        }
        return Effect.succeed(
          updateMember(request.memberName, {
            providerInstanceId: request.target.providerInstanceId,
            model: request.target.model,
            options: Array.isArray(request.target.options) ? request.target.options : [],
          }),
        );
      }),
    "swarm.merge": (request: Parameters<SwarmClient["swarm.merge"]>[0]) =>
      Effect.sync(() => {
        mergeRequests.push(request);
        if (input.legacyMerge) throw new Error("Unknown request tag: swarm.merge");
        updateMember(request.memberName, {
          mergeStartedAt: request.action === "begin" ? snapshot.swarm.createdAt : null,
          ...(request.action === "done" ? { mergedAt: snapshot.swarm.createdAt } : {}),
        });
        return { members: value.members };
      }),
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
          const entry = value.members.find((candidate) => candidate.name === request.memberName);
          if (
            entry?.workspace === "worktree" &&
            entry.mergedAt == null &&
            request.reason !== "force"
          ) {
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
  } satisfies Partial<M3Client>;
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
      ...(input.m3
        ? ([
            [
              environmentThreadShells.quietThreadShellAtom(threadRef),
              coordinator,
              { skipInitialRun: true },
            ],
            [
              serverEnvironment.settingsValueAtom(threadRef.environmentId),
              {
                ...DEFAULT_SERVER_SETTINGS,
                projectSettingsOverrides: {
                  [snapshot.swarm.projectId]: {
                    providerInstances: { opencode: { enabled: true } },
                  },
                },
              },
              { skipInitialRun: true },
            ],
            [
              environmentPresentations.providersByEnvironmentAtom,
              new Map([[threadRef.environmentId, providers]]),
              { skipInitialRun: true },
            ],
          ] as const)
        : []),
      ...(input.timeline
        ? ([
            [
              environmentSession.preparedConnectionValueAtom(threadRef.environmentId),
              Option.some({
                environmentId: threadRef.environmentId,
                target,
                label: "Swarm test",
                httpBaseUrl: window.location.origin,
                socketUrl: target.wsBaseUrl,
                httpAuthorization: null,
              }),
              { skipInitialRun: true },
            ],
          ] as const)
        : []),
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
  // Harness values must survive between renders, including when reconnect tests close the panel.
  registry.mount(connectionAtomRuntime);
  registry.mount(environmentCatalog.catalogValueAtom);
  registry.mount(environmentSession.sessionStateAtom(threadRef.environmentId));
  registry.mount(environmentPresentations.connectionPhaseAtom(threadRef.environmentId));
  if (input.timeline) {
    registry.mount(environmentSession.preparedConnectionValueAtom(threadRef.environmentId));
  }
  if (input.m3) {
    registry.mount(environmentThreadShells.quietThreadShellAtom(threadRef));
    registry.mount(environmentPresentations.providersByEnvironmentAtom);
    registry.mount(serverEnvironment.settingsValueAtom(threadRef.environmentId));
  }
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
    updateMember,
    started,
    rejectPost,
    killed,
    added,
    modelRequests,
    mergeRequests,
    assetRequests,
    reviewRequests,
    assetPeak: () => assetPeak,
    assetBatchStarted: assetBatchStarted.promise,
    releaseAssets: releaseAssets.resolve,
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
        .setInitialValue(AsyncResult.success({ ...auth, permissions: scopes }));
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
        expect(killed).toEqual([]);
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
    const h = yield* harness({ terminal: "completed" });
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
      expect(listeners()).toEqual([2, 2, 1]);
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
      expect(listeners()).toEqual([1, 1, 0]);
      expect(h.registry.get(swarmCapabilities(id))).toEqual({
        subscribeUnsupported: false,
        addUnsupported: false,
        modelUnsupported: false,
        mergeUnsupported: false,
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

it.effect("按页签发时间线文件，拒绝无效路径并在 404 后回退到文本", () =>
  Effect.gen(function* () {
    const at = snapshot.overview.updatedAt;
    const h = yield* harness({
      m3: true,
      filesAllowed: true,
      timeline: [
        {
          at,
          kind: "screenshot",
          path: "shots/preview.png",
          caption: "Preview",
          memberName: "builder",
        },
        { at, kind: "artifact", path: "out/report.html", memberName: "missing" },
        { at, kind: "screenshot", path: "shots/missing.png" },
        { at, kind: "note", path: "", caption: "Review complete" },
        { at, kind: "artifact", path: "../x" },
        { at, kind: "screenshot", path: "/abs.png" },
        ...Array.from({ length: 18 }, (_, i) => ({
          at,
          kind: "artifact" as const,
          path: `out/file-${i}.txt`,
        })),
      ],
    });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      expect(h.assetRequests).toHaveLength(0);
      await screen.getByText("Timeline", { exact: true }).click();
      await h.assetBatchStarted;
      expect(h.assetPeak()).toBeLessThanOrEqual(20);
      h.releaseAssets();
      const image = screen.getByRole("img", { name: "Preview", exact: true });
      await expect.element(image).toHaveAttribute("loading", "lazy");
      await expect.element(image).toHaveAttribute("width", "32");
      await expect.element(image).toHaveAttribute("height", "32");
      const original = screen.getByRole("link", { name: "Preview", exact: true });
      await expect
        .element(original)
        .toHaveAttribute("href", `${window.location.origin}/favicon-32x32.png`);
      await expect.element(original).toHaveAttribute("target", "_blank");
      await expect.element(original).toHaveAttribute("rel", "noopener noreferrer");
      const download = screen.getByRole("link", { name: "report.html", exact: true });
      await expect.element(download).toHaveAttribute("download", "report.html");
      await expect.element(screen.getByText("Review complete", { exact: true })).toBeVisible();
      await expect.element(screen.getByText("../x", { exact: true })).toBeVisible();
      await expect.element(screen.getByText("/abs.png", { exact: true })).toBeVisible();
      await expect.element(screen.getByText("shots/missing.png", { exact: true })).toBeVisible();
      const fetch = globalThis.fetch;
      const pending = Promise.withResolvers<Response>();
      const probes = [503, 200, 0, 200, 404, 410];
      let signal: AbortSignal | null | undefined;
      using checkDownload = vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
        if (init?.method !== "HEAD" || !String(url).endsWith("/missing-swarm-fixture.png"))
          return fetch(url, init);
        const status = probes.shift();
        if (status === undefined) {
          signal = init.signal;
          return pending.promise;
        }
        if (status === 0) return Promise.reject(new TypeError("offline"));
        return Promise.resolve(new Response(null, { status }));
      });
      using downloads = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      const retry = screen.getByText("Could not reach the file. Click again to retry.");
      for (const count of [1, 2]) {
        await download.click();
        await expect.element(retry).toBeVisible();
        await download.click();
        await expect.element(retry).not.toBeInTheDocument();
        await vi.waitFor(() => expect(downloads).toHaveBeenCalledTimes(count));
      }
      await download.click();
      await expect.element(screen.getByText("out/report.html", { exact: true })).toBeVisible();
      await expect.element(download).not.toBeInTheDocument();
      expect(checkDownload).toHaveBeenCalledWith(
        `${window.location.origin}/missing-swarm-fixture.png`,
        { method: "HEAD", credentials: "omit", signal: expect.any(AbortSignal) },
      );
      await screen.getByRole("link", { name: "file-0.txt", exact: true }).click();
      await expect.element(screen.getByText("out/file-0.txt", { exact: true })).toBeVisible();
      await expect
        .element(screen.getByRole("link", { name: "file-13.txt", exact: true }))
        .toBeVisible();
      expect(h.assetRequests.map(({ resource }) => resource)).toEqual(
        expect.arrayContaining([
          { _tag: "media-file", path: "shots/preview.png", threadId: childThreadId },
          {
            _tag: "media-file",
            path: "out/report.html",
            threadId: threadRef.threadId,
            disposition: "attachment",
          },
        ]),
      );
      expect(h.assetRequests).toHaveLength(17);
      await screen.getByRole("button", { name: "Next", exact: true }).click();
      await expect.element(screen.getByText("Page 2 of 2", { exact: true })).toBeVisible();
      await expect
        .element(screen.getByRole("link", { name: "file-17.txt", exact: true }))
        .toBeVisible();
      expect(h.assetRequests).toHaveLength(21);
      const last = screen.getByRole("link", { name: "file-17.txt", exact: true });
      const node = last.element();
      const container = node.closest("details")?.parentElement;
      if (!container) throw new Error("找不到时间线容器");
      await last.click();
      await expect.element(last).toHaveAttribute("aria-busy", "true");
      container.style.display = "none";
      await vi.waitFor(() => expect(node.isConnected).toBe(false));
      await vi.waitFor(() => expect(signal?.aborted).toBe(true));
      pending.resolve(new Response(null, { status: 200 }));
      await pending.promise;
      expect(h.assetRequests).toHaveLength(21);
      container.style.removeProperty("display");
      await expect.element(last).toBeVisible();
      expect(downloads).toHaveBeenCalledTimes(2);
    });
  }),
);

it.effect("仅为停驻成员显示 ADR-003 模型，并提示模型切换时收到的忙碌状态", () =>
  Effect.gen(function* () {
    const h = yield* harness({ m3: true, modelBusy: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await screen.getByRole("button", { name: "Members", exact: true }).click();
      await screen.getByLabelText("View details for worker").click();
      await expect
        .element(screen.getByRole("button", { name: "Switch model" }))
        .not.toBeInTheDocument();
      const shell = h.registry.ensureNode(environmentThreadShells.quietThreadShellAtom(threadRef));
      const catalog = h.registry.ensureNode(environmentPresentations.providersByEnvironmentAtom);
      shell.setInitialValue(null);
      await screen.getByLabelText("View details for reviewer").click();
      const empty = screen.getByText("No compatible models available");
      const switcher = screen.getByRole("button", { name: "Switch model" });
      await expect.element(empty).not.toBeInTheDocument();
      await expect.element(switcher).not.toBeInTheDocument();
      catalog.setInitialValue(new Map());
      shell.setInitialValue(coordinator);
      await expect.element(empty).not.toBeInTheDocument();
      await expect.element(switcher).not.toBeInTheDocument();
      catalog.setInitialValue(new Map([[threadRef.environmentId, providers]]));
      await expect.element(switcher).toBeVisible();
      await screen.getByLabelText("View details for reviewer").click();
      await screen.getByLabelText("View details for builder").click();
      await screen.getByRole("combobox", { name: "Choose a model" }).click();
      const options = page.getByRole("option");
      await expect.element(options).toHaveLength(4);
      await expect
        .element(page.getByRole("option", { name: /gpt-6.3-astra.*medium.*priority/ }))
        .toBeVisible();
      await expect
        .element(page.getByRole("option", { name: /gpt-6.3-astra.*low.*priority/ }))
        .toBeVisible();
      await expect
        .element(page.getByRole("option", { name: /magpie\/workbuddy\/minimax-m4.*high/ }))
        .toBeVisible();
      await page.getByRole("option", { name: /magpie\/workbuddy\/glm-5.4.*high/ }).click();
      await screen.getByRole("button", { name: "Switch model" }).click();
      await expect
        .element(
          screen.getByText("The member is working. Wait until it is idle before switching models."),
        )
        .toBeVisible();
      expect(h.modelRequests[0]).toEqual({
        swarmId: snapshot.swarm.id,
        memberName: "builder",
        target: {
          role: worktreeMember.role,
          providerInstanceId: "opencode",
          model: "magpie/workbuddy/glm-5.4",
          options: [{ id: "variant", value: "high" }],
        },
      });
      await screen.getByRole("combobox", { name: "Choose a model" }).click();
      await page.getByRole("option", { name: /gpt-6.3-astra.*medium.*priority/ }).click();
      await screen.getByRole("button", { name: "Switch model" }).click();
      await expect
        .element(screen.getByText("reasoningEffort=medium · serviceTier=priority", { exact: true }))
        .toBeVisible();
      expect(h.modelRequests[1]?.target.options).toEqual([
        { id: "reasoningEffort", value: "medium" },
        { id: "serviceTier", value: "priority" },
      ]);
    });
  }),
);

it.effect.each(["stopped", "completed"] as const)(
  "终态 %s 禁止切换模型和合流，保留只读预览",
  (terminal) =>
    Effect.gen(function* () {
      const h = yield* harness({ m3: true, filesAllowed: true, terminal });
      yield* Effect.promise(async () => {
        await using screen = await render(panels(h.registry));
        await screen.getByRole("button", { name: "Members", exact: true }).click();
        await screen.getByLabelText("View details for builder").click();
        await screen.getByLabelText("View details for reviewer").click();
        h.updateMember("reviewer", { mergeStartedAt: snapshot.swarm.createdAt });
        await expect.element(screen.getByText("Merging", { exact: true })).toBeVisible();
        await expect
          .element(screen.getByRole("combobox", { name: "Choose a model" }))
          .not.toBeInTheDocument();
        await expect
          .element(
            screen.getByRole("button", {
              name: /Switch model|Start merge|Confirm merged|Cancel merge/,
            }),
          )
          .not.toBeInTheDocument();
        await screen.getByRole("button", { name: "View changes" }).first().click();
        const dialog = page.getByRole("dialog", { name: "Worktree changes" });
        await expect.element(dialog.getByText("+patched content")).toBeVisible();
        await dialog.getByRole("button", { name: "Close", exact: true }).click();
      });
    }),
);

it.effect.each(["missing", "truncated", "empty", "no-sources", "no-merge-base"] as const)(
  "区分文件清单缺失、补丁截断和无改动（%s）",
  (preview) =>
    Effect.gen(function* () {
      const h = yield* harness({ m3: true, filesAllowed: true, preview });
      yield* Effect.promise(async () => {
        await using screen = await render(panels(h.registry));
        await screen.getByRole("button", { name: "Members", exact: true }).click();
        await screen.getByLabelText("View details for builder").click();
        await screen.getByRole("button", { name: "View changes" }).click();
        const dialog = page.getByRole("dialog", { name: "Worktree changes" });
        const empty = dialog.getByText("No changes", { exact: true });
        if (preview === "empty") {
          await expect.element(empty).toBeVisible();
        } else {
          await expect
            .element(dialog.getByText(/Could not collect the full file list/))
            .toBeVisible();
          await expect.element(empty).not.toBeInTheDocument();
          if (preview === "truncated") {
            await expect.element(dialog.getByText("+patched content")).toBeVisible();
            await expect.element(dialog.getByText("The patch was truncated.")).toBeVisible();
          }
        }
        await dialog.getByRole("button", { name: "Close", exact: true }).click();
      });
    }),
);

it.effect("按文件读取权限打开 Worktree Diff，并渲染文件统计与补丁", () =>
  Effect.gen(function* () {
    const h = yield* harness({ m3: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await screen.getByRole("button", { name: "Members", exact: true }).click();
      await screen.getByLabelText("View details for builder").click();
      const view = screen.getByRole("button", { name: "View changes" });
      await expect.element(view).toBeDisabled();
      await expect
        .element(screen.getByText("File read access is required to view changes."))
        .toBeVisible();
      expect(h.reviewRequests).toEqual([]);
      h.access([
        AuthOrchestrationReadScope,
        AuthOrchestrationOperateScope,
        AuthFilesystemReadScope,
      ]);
      await view.click();
      const dialog = page.getByRole("dialog", { name: "Worktree changes" });
      for (const text of ["fixture.txt", "+4", "−2", "+patched content"]) {
        await expect.element(dialog.getByText(text, { exact: true })).toBeVisible();
      }
      await expect.element(dialog.getByText("Uncommitted")).not.toBeInTheDocument();
      await expect.element(dialog.getByText("+overlapping content")).not.toBeInTheDocument();
      expect(h.reviewRequests).toEqual([
        {
          cwd: member.worktreePath,
          baseRef: worktreeMember.baseRef,
          includeFileFingerprints: true,
        },
      ]);
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect.element(dialog).not.toBeInTheDocument();
    });
  }),
);

it.effect("在 Worktree Diff 中显示服务器拒绝原因", () =>
  Effect.gen(function* () {
    const h = yield* harness({ m3: true, filesAllowed: true, reviewFails: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await screen.getByRole("button", { name: "Members", exact: true }).click();
      await screen.getByLabelText("View details for builder").click();
      await screen.getByRole("button", { name: "View changes" }).click();
      await expect
        .element(page.getByRole("alert").filter({ hasText: "Worktree permission refused" }))
        .toBeVisible();
    });
  }),
);

it.effect("工作中可取消或确认合流，合流后仍需点名确认终止", () =>
  Effect.gen(function* () {
    const h = yield* harness({ m3: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await screen.getByRole("button", { name: "Members", exact: true }).click();
      const builder = screen.getByLabelText("View details for builder");
      const reviewer = screen.getByLabelText("View details for reviewer");
      await builder.click();
      await expect.element(builder.getByText("Inherited from coordinator")).toBeVisible();
      const begin = screen.getByRole("button", { name: "Start merge", exact: true });
      await begin.click();
      await reviewer.click();
      await expect.element(begin).toBeDisabled();
      await expect.element(screen.getByText("Wait for builder to finish merging.")).toBeVisible();
      h.updateMember("builder", { status: "working" });
      await expect.element(builder.getByText("Working", { exact: true })).toBeVisible();
      await screen.getByRole("button", { name: "Cancel merge", exact: true }).click();
      await expect.element(begin.last()).toBeEnabled();
      await begin.last().click();
      await expect.element(reviewer.getByText("Merging", { exact: true })).toBeVisible();
      h.updateMember("reviewer", { status: "working" });
      await expect.element(reviewer.getByText("Working", { exact: true })).toBeVisible();
      await screen.getByRole("button", { name: "Confirm merged", exact: true }).click();
      await expect.element(reviewer.getByText("Merged", { exact: true })).toBeVisible();
      const terminate = screen
        .getByRole("button", { name: "Terminate member", exact: true })
        .last();
      await terminate.click();
      const normal = page.getByRole("alertdialog", { name: "Terminate reviewer?" });
      await expect
        .element(normal.getByText("This member cannot be woken again after termination."))
        .toBeVisible();
      expect(h.killed).toEqual([]);
      await normal.getByRole("button", { name: "Cancel" }).click();
      await expect.element(normal).not.toBeInTheDocument();
      expect(h.killed).toEqual([]);
      await terminate.click();
      await normal.getByRole("button", { name: "Terminate member", exact: true }).click();
      await expect.element(reviewer.getByText("Terminated", { exact: true })).toBeVisible();
      await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
      expect(h.mergeRequests.map(({ memberName, action }) => [memberName, action])).toEqual([
        ["builder", "begin"],
        ["builder", "abort"],
        ["reviewer", "begin"],
        ["reviewer", "done"],
      ]);
      expect(h.killed).toEqual([{ swarmId: snapshot.swarm.id, memberName: "reviewer" }]);
      h.updateMember("builder", { status: "waiting" });
      await begin.click();
      await expect.element(builder.getByText("Merging", { exact: true })).toBeVisible();
      await screen.getByRole("button", { name: "Terminate member", exact: true }).click();
      const confirm = page.getByRole("alertdialog");
      await confirm.getByRole("button", { name: "Terminate member", exact: true }).click();
      expect(h.killed).toHaveLength(1);
      await confirm.getByRole("button", { name: "Confirm forced termination" }).click();
      await expect.element(builder.getByText("Terminated", { exact: true })).toBeVisible();
      expect(h.killed.at(-1)).toEqual({
        swarmId: snapshot.swarm.id,
        memberName: "builder",
        reason: "force",
      });
    });
  }),
);

it.effect("在同会话记住旧服务缺少的模型和合流方法，并在重连后恢复", () =>
  Effect.gen(function* () {
    const h = yield* harness({ m3: true, legacyModel: true, legacyMerge: true });
    yield* Effect.promise(async () => {
      await using screen = await render(panels(h.registry));
      await screen.getByRole("button", { name: "Members", exact: true }).click();
      const builder = screen.getByLabelText("View details for builder");
      await builder.click();
      const begin = screen.getByRole("button", { name: "Start merge", exact: true });
      const switchModel = screen.getByRole("button", { name: "Switch model", exact: true });
      await screen.getByRole("combobox", { name: "Choose a model" }).click();
      await page.getByRole("option", { name: /gpt-6.3-astra.*low/ }).click();
      await switchModel.click();
      await expect.element(switchModel).not.toBeInTheDocument();
      await begin.click();
      await expect.element(begin).not.toBeInTheDocument();
      await builder.click();
      await builder.click();
      await expect.element(switchModel).not.toBeInTheDocument();
      await expect.element(begin).not.toBeInTheDocument();
      h.reconnect();
      await expect.element(switchModel).toBeVisible();
      await expect.element(begin).toBeVisible();
      expect(h.modelRequests).toHaveLength(1);
      expect(h.mergeRequests).toHaveLength(1);
    });
  }),
);
