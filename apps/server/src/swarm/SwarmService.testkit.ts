import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import {
  type MessageId,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { stub } from "./testkit.ts";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SwarmCircuitBreaker from "./SwarmCircuitBreaker.ts";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as SwarmReactor from "./SwarmReactor.ts";
import * as SwarmRegistry from "./SwarmRegistry.ts";
import * as SwarmService from "./SwarmService.ts";
import * as SwarmStore from "./SwarmStore.ts";
import * as SwarmWakes from "./SwarmWakes.ts";

const NOW = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");
export const PARENT = ThreadId.make("thread:parent");
const PROJECT = ProjectId.make("project:1");
const COORDINATOR_MODEL = {
  instanceId: "antigravity" as never,
  model: "gemini-pro-orchestrator",
};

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
  const registry = SwarmRegistry.makeRegistry();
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

  const storeLayer = SwarmStore.layerWithSqlite(":memory:");
  const eventsLayer = SwarmEvents.layer;
  const registryLayer = Layer.succeed(SwarmRegistry.SwarmRegistry, registry);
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
    getThreadShell: (id) => Effect.succeed({ ...parentThread, id }),
    getThreadProjection: (threadId) =>
      Effect.succeed(
        projectionOf(
          threadId === PARENT
            ? parentThread
            : ({
                ...parentThread,
                id: threadId,
                worktreePath: "/tmp/worktree",
              } as unknown as OrchestrationV2ThreadShell),
        ),
      ),
    getThreadSnapshot: (threadId) =>
      Effect.succeed({
        projection: {
          ...projectionOf({ ...parentThread, id: threadId } as never),
          messages: [{ role: "assistant", text: "第二轮普通回复" }],
        },
      } as never),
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

  const wakesLayer = SwarmWakes.layer.pipe(
    Layer.provideMerge(infrastructure),
    Layer.provide(threadManagementLayer),
  );

  const breakerLayer = SwarmCircuitBreaker.layer.pipe(
    Layer.provideMerge(infrastructure),
    Layer.provideMerge(wakesLayer),
    Layer.provide(threadManagementLayer),
  );

  const reactorLayer = SwarmReactor.layer.pipe(
    Layer.provideMerge(infrastructure),
    Layer.provideMerge(wakesLayer),
    Layer.provideMerge(breakerLayer),
    Layer.provide(threadManagementLayer),
    Layer.provide(
      stub(Orchestrator.OrchestratorV2, {
        streamDomainEvents: Stream.empty,
      }),
    ),
  );

  const serviceLayer = SwarmService.layer.pipe(
    Layer.provideMerge(infrastructure),
    Layer.provideMerge(wakesLayer),
    Layer.provideMerge(breakerLayer),
    Layer.provideMerge(reactorLayer),
    Layer.provide(threadManagementLayer),
    Layer.provide(threadLaunchLayer),
  );

  return {
    layer: serviceLayer,
    threadManagementLayer,
    launches,
    sent,
    failSends,
    duringSend,
    interrupted,
    registry,
    storeLayer,
    threadIdByName: (name: string) =>
      [...memberThreads.entries()].find(([title]) => title.includes(name))?.[1],
  };
});
