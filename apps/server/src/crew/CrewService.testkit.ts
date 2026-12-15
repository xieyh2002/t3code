import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import {
  type MessageId,
  type ModelSelection,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  ProjectId,
  type ReviewDiffPreviewSource,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { stub } from "./testkit.ts";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ReviewService from "../review/ReviewService.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as CrewCircuitBreaker from "./CrewCircuitBreaker.ts";
import * as CrewEvents from "./CrewEvents.ts";
import * as CrewReactor from "./CrewReactor.ts";
import * as CrewRegistry from "./CrewRegistry.ts";
import * as CrewService from "./CrewService.ts";
import * as CrewStore from "./CrewStore.ts";
import * as CrewWakes from "./CrewWakes.ts";
import * as CrewWatchdog from "./CrewWatchdog.ts";

const NOW = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");
export const PARENT = ThreadId.make("thread:parent");
const PROJECT = ProjectId.make("project:1");
const COORDINATOR_MODEL = {
  instanceId: "antigravity" as never,
  model: "gemini-pro-orchestrator",
};
const providerInstanceId = COORDINATOR_MODEL.instanceId;

interface Sent {
  readonly messageId: MessageId;
  readonly threadId: ThreadId;
  readonly mode: string;
  readonly text: string;
}

export const harness = Effect.gen(function* () {
  const launches = yield* Ref.make<ReadonlyArray<ThreadLaunch.ThreadLaunchInput>>([]);
  const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
  const duringSend = yield* Ref.make<Effect.Effect<void>>(Effect.void);
  const failSends = yield* Ref.make(false);
  const interrupted = yield* Ref.make<ReadonlyArray<ThreadId>>([]);
  const notices = yield* Ref.make<
    ReadonlyArray<Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>>
  >([]);
  const dispatched = yield* Ref.make<
    ReadonlyArray<{ readonly type: string; readonly threadId: ThreadId }>
  >([]);
  const duringDispatch = yield* Ref.make<Effect.Effect<void>>(Effect.void);
  const failDispatch = yield* Ref.make(false);
  const assistantMessages = yield* Ref.make<ReadonlyMap<string, ReadonlyArray<string>>>(new Map());
  const diffSources = yield* Ref.make<ReadonlyArray<ReviewDiffPreviewSource>>([
    {
      id: "working-tree",
      kind: "working-tree",
      title: "Working tree",
      baseRef: "main",
      headRef: null,
      diff: "diff --git a/a.ts b/a.ts",
      diffHash: "hash",
      truncated: false,
      files: [{ path: "a.ts", previousPath: null, additions: 1, deletions: 0 }],
    },
  ]);
  const registry = CrewRegistry.makeRegistry();
  const coordinatorModel = yield* Ref.make<ModelSelection>({
    instanceId: COORDINATOR_MODEL.instanceId,
    model: COORDINATOR_MODEL.model,
  });
  let nextMember = 0;
  const memberThreads = new Map<string, ThreadId>();

  const parentThread = {
    ...liveThreadShell(PARENT),
    id: PARENT,
    projectId: PROJECT,
    title: "Coordinator",
    providerInstanceId: COORDINATOR_MODEL.instanceId,
    modelSelection: COORDINATOR_MODEL,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    settledAt: null,
    deletedAt: null,
  } as unknown as OrchestrationV2ThreadShell;

  const projectionOf = (thread: OrchestrationV2ThreadShell): OrchestrationV2ThreadProjection =>
    ({
      thread,
      runs: [],
      attempts: [],
      nodes: [],
      subagents: [],
      providerSessions: [],
      providerThreads: [],
      providerTurns: [],
      runtimeRequests: [],
      messages: [],
      plans: [],
      turnItems: [],
      checkpointScopes: [],
      checkpoints: [],
      contextHandoffs: [],
      contextTransfers: [],
      visibleTurnItems: [],
      updatedAt: NOW,
    }) as unknown as OrchestrationV2ThreadProjection;

  const storeLayer = CrewStore.layerWithSqlite(":memory:");
  const eventsLayer = CrewEvents.layer;
  const registryLayer = Layer.succeed(CrewRegistry.CrewRegistry, registry);
  const infrastructure = Layer.mergeAll(storeLayer, eventsLayer, registryLayer);

  const threadLaunchLayer = stub(ThreadLaunch.ThreadLaunchService, {
    checkWorktreeBase: () => Effect.void,
    launch: (input) => {
      nextMember += 1;
      const threadId = ThreadId.make(`thread:member:${nextMember}`);
      memberThreads.set(input.title, threadId);
      return Ref.update(launches, (current) => [...current, input]).pipe(
        Effect.as({
          threadId,
          projection: projectionOf({
            ...parentThread,
            id: threadId,
            title: input.title,
            modelSelection: input.modelSelection,
            worktreePath: input.workspaceStrategy.type === "worktree" ? "/tmp/worktree" : null,
            settledAt: null,
          }),
          resumed: false,
        } as never),
      );
    },
  });

  const threadManagementLayer = stub(ThreadManagement.ThreadManagementService, {
    getThreadShell: (id) =>
      Ref.get(coordinatorModel).pipe(
        Effect.map((selection) => ({
          ...parentThread,
          id,
          providerInstanceId: selection.instanceId,
          modelSelection: selection,
        })),
      ),
    getThreadProjection: (threadId) =>
      Ref.get(coordinatorModel).pipe(
        Effect.map((selection) =>
          projectionOf(
            threadId === PARENT
              ? ({
                  ...parentThread,
                  providerInstanceId: selection.instanceId,
                  modelSelection: selection,
                } as unknown as OrchestrationV2ThreadShell)
              : ({
                  ...parentThread,
                  id: threadId,
                  providerInstanceId: selection.instanceId,
                  modelSelection: selection,
                  worktreePath: "/tmp/worktree",
                } as unknown as OrchestrationV2ThreadShell),
          ),
        ),
      ),
    getThreadSnapshot: (threadId) =>
      Effect.gen(function* () {
        const override = (yield* Ref.get(assistantMessages)).get(threadId);
        const messages =
          override === undefined
            ? [{ role: "assistant", text: "第二轮普通回复" }]
            : override.map((text) => ({ role: "assistant", text }));
        return {
          projection: {
            ...projectionOf({ ...parentThread, id: threadId } as never),
            messages,
          },
        } as never;
      }),
    dispatch: (command) =>
      Effect.gen(function* () {
        const threadId = "threadId" in command ? command.threadId : PARENT;
        yield* yield* Ref.getAndSet(duringDispatch, Effect.void);
        if (yield* Ref.get(failDispatch)) {
          return yield* new ThreadManagement.ThreadManagementProviderInstanceDisabledError({
            projectId: PROJECT,
            instanceId: providerInstanceId,
          });
        }
        if (command.type === "message.dispatch" && command.notification) {
          yield* Ref.update(notices, (current) => [...current, command]);
        }
        yield* Ref.update(dispatched, (current) => [...current, { type: command.type, threadId }]);
        return { sequence: 1, storedEvents: [] } as never;
      }),
    sendToThread: (request) =>
      Effect.gen(function* () {
        const hook = yield* Ref.getAndSet(duringSend, Effect.void);
        yield* hook;
        if (yield* Ref.get(failSends)) {
          return yield* new ThreadManagement.ThreadManagementThreadNotFoundError({
            projectId: request.projectId,
            threadId: request.threadId,
          });
        }
        yield* Ref.update(sent, (current) => [
          ...current,
          {
            messageId: request.messageId,
            threadId: request.threadId,
            mode: request.mode,
            text: request.text,
          },
        ]);
        return { delivery: "queued" } as never;
      }),
    interruptThread: (request) =>
      Ref.update(interrupted, (current) => [...current, request.threadId]).pipe(
        Effect.as({ type: "interrupt_requested" } as never),
      ),
  });

  const wakesLayer = CrewWakes.layer.pipe(
    Layer.provideMerge(infrastructure),
    Layer.provide(threadManagementLayer),
  );

  const reviewLayer = stub(ReviewService.ReviewService, {
    getDiffPreview: (input) =>
      Ref.get(diffSources).pipe(
        Effect.map((sources) => ({
          cwd: input.cwd,
          generatedAt: NOW,
          sources,
        })),
      ),
  });

  const breakerLayer = CrewCircuitBreaker.layer.pipe(
    Layer.provideMerge(infrastructure),
    Layer.provideMerge(wakesLayer),
    Layer.provide(threadManagementLayer),
  );

  const orchestratorLayer = stub(Orchestrator.OrchestratorV2, {
    streamDomainEvents: Stream.empty,
  });

  const reactorLayer = CrewReactor.layer.pipe(
    Layer.provideMerge(infrastructure),
    Layer.provideMerge(wakesLayer),
    Layer.provideMerge(breakerLayer),
    Layer.provide(threadManagementLayer),
    Layer.provide(orchestratorLayer),
  );

  const judgments: Array<{ task: string; modelSelection: ModelSelection }> = [];
  const serviceLayer = CrewService.layer.pipe(
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provide(
      stub(TextGeneration.TextGeneration, {
        classifyIntent: (input) =>
          Effect.sync(() => {
            judgments.push(input);
            return { choice: input.task === "other" ? 0 : input.task === "invalid" ? 99 : 1 };
          }),
      }),
    ),
    Layer.provideMerge(infrastructure),
    Layer.provideMerge(wakesLayer),
    Layer.provideMerge(breakerLayer),
    Layer.provideMerge(reactorLayer),
    Layer.provide(threadManagementLayer),
    Layer.provide(threadLaunchLayer),
    Layer.provide(reviewLayer),
  );

  const layer = CrewWatchdog.layer.pipe(
    Layer.provide(orchestratorLayer),
    Layer.provideMerge(serviceLayer),
  );

  return {
    layer,
    threadManagementLayer,
    launches,
    sent,
    failSends,
    duringSend,
    interrupted,
    notices,
    dispatched,
    duringDispatch,
    failDispatch,
    assistantMessages,
    diffSources,
    coordinatorModel,
    judgments,
    registry,
    storeLayer,
    threadIdByName: (name: string) =>
      [...memberThreads.entries()].find(([title]) => title.includes(name))?.[1],
  };
});
