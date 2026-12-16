import { expect, it } from "@effect/vitest";
import {
  BOT_AVATAR_DEFAULT,
  type Bot,
  BotId,
  BotRunId,
  type BotSlug,
  type BotThreadBinding,
  type OrchestrationV2DomainEvent,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as NodeServices from "@effect/platform-node/NodeServices";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { stub } from "../crew/testkit.ts";
import * as BotEvents from "./BotEvents.ts";
import * as BotReactor from "./BotReactor.ts";
import * as BotRegistry from "./BotRegistry.ts";
import * as BotStore from "./BotStore.ts";

const NOW = DateTime.makeUnsafe("2026-12-16T00:00:00.000Z");

interface SnapshotState {
  readonly runs: ReadonlyArray<{
    readonly id: string;
    readonly status: string;
    readonly ordinal: number;
  }>;
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly role: string;
    readonly runId: string | null;
    readonly text: string;
  }>;
}

const botOf = (id: string): Bot => ({
  id: BotId.make(id),
  slug: id as BotSlug,
  name: `Bot ${id}`,
  role: "specialist",
  description: "",
  enabled: true,
  boundProjectId: null,
  providerInstanceId: "claude" as Bot["providerInstanceId"],
  model: "claude-sonnet-5-5",
  options: [],
  runtimeMode: "approval-required",
  interactionMode: "default",
  mcpServers: [],
  exclusiveMcpServers: [],
  homeThreadId: null,
  avatar: BOT_AVATAR_DEFAULT,
  createdBy: "user",
  createdAt: NOW,
  updatedAt: NOW,
});

const bindingOf = (threadId: string, botId: Bot["id"]): BotThreadBinding => ({
  threadId: ThreadId.make(threadId),
  botId,
  bindingKind: "delegated_run",
  callerTrust: "delegated",
  callerThreadId: null,
  callerBotId: null,
  runId: null,
  createdAt: NOW,
});

const withReactor = <A, E>(
  body: (ctx: {
    readonly store: BotStore.BotStore["Service"];
    readonly registry: BotRegistry.BotRegistry["Service"];
    readonly reactor: BotReactor.BotReactor["Service"];
    readonly events: BotEvents.BotEvents["Service"];
    readonly snapshots: Map<string, SnapshotState>;
  }) => Effect.Effect<A, E, never>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-reactor-" });
      const snapshots = new Map<string, SnapshotState>();

      const storeLayer = BotStore.layerWithSqlite(path.join(baseDir, "bot.sqlite"));
      const registryLayer = BotRegistry.layer.pipe(Layer.provide(storeLayer));
      const eventsLayer = BotEvents.layer;
      const infra = Layer.mergeAll(storeLayer, registryLayer, eventsLayer);

      const getThreadSnapshot: ThreadManagement.ThreadManagementService["Service"]["getThreadSnapshot"] =
        (threadId: ThreadId) => {
          const snapshot = snapshots.get(threadId);
          if (snapshot === undefined) {
            return Effect.fail(new Orchestrator.OrchestratorProjectionError({ threadId }));
          }
          return Effect.succeed({
            schemaVersion: 1,
            snapshotSequence: 0,
            projection: {
              thread: { id: threadId, settledAt: null },
              runs: snapshot.runs,
              messages: snapshot.messages,
            },
          } as never);
        };
      const threadsLayer = stub(ThreadManagement.ThreadManagementService, {
        getThreadSnapshot,
      });
      const orchestratorLayer = stub(Orchestrator.OrchestratorV2, {
        streamDomainEvents: Stream.empty,
      });

      const serviceLayer = BotReactor.layer.pipe(
        Layer.provideMerge(infra),
        Layer.provide(Layer.mergeAll(threadsLayer, orchestratorLayer)),
      );

      return yield* Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        const registry = yield* BotRegistry.BotRegistry;
        const events = yield* BotEvents.BotEvents;
        const reactor = yield* BotReactor.BotReactor;
        return yield* body({ store, registry, reactor, events, snapshots });
      }).pipe(Effect.provide(serviceLayer));
    }),
  ).pipe(Effect.provide(NodeServices.layer));

const seedRun = (
  store: BotStore.BotStore["Service"],
  registry: BotRegistry.BotRegistry["Service"],
  input: { readonly threadId: string; readonly botId: Bot["id"]; readonly status?: "queued" },
) =>
  Effect.gen(function* () {
    const run = {
      id: BotRunId.make(`bot-run-${input.threadId}`),
      botId: input.botId,
      threadId: ThreadId.make(input.threadId),
      callerKind: "thread" as const,
      callerThreadId: ThreadId.make("caller"),
      callerBotId: null,
      task: "任务",
      status: input.status ?? ("queued" as const),
      resultPreview: null,
      error: null,
      createdAt: NOW,
      startedAt: null,
      finishedAt: null,
    };
    const binding = bindingOf(input.threadId, input.botId);
    yield* store.insertBot(botOf(input.botId));
    yield* store.reserveRunAndBinding(run, binding);
    registry.trackBot(botOf(input.botId));
    registry.trackBinding(binding);
    return run;
  });

it.effect("run.updated 进入 completed 时结算 run 并提取该轮助手摘要", () =>
  withReactor(({ store, registry, reactor, events, snapshots }) =>
    Effect.gen(function* () {
      const bot = botOf("spec");
      const run = yield* seedRun(store, registry, { threadId: "thread-done", botId: bot.id });
      snapshots.set("thread-done", {
        runs: [{ id: "orch-run", status: "completed", ordinal: 1 }],
        messages: [
          { id: "m-user", role: "user", runId: "orch-run", text: "提问" },
          { id: "m-bot", role: "assistant", runId: "orch-run", text: "最终答复" },
        ],
      });
      const captured: Array<{ readonly type: string; readonly run?: { readonly status: string } }> =
        [];
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* events.observe((event) =>
            Effect.sync(() => {
              captured.push(event as never);
            }),
          );
          yield* reactor.handleEvent({
            type: "run.updated",
            threadId: run.threadId,
            payload: { id: "orch-run", status: "completed" },
          } as unknown as OrchestrationV2DomainEvent);
        }),
      );
      const settled = yield* store.getRun(run.id);
      expect(settled?.status).toBe("completed");
      expect(settled?.resultPreview).toBe("最终答复");
      expect(settled?.finishedAt).not.toBeNull();
      expect(captured.some((event) => event.type === "run.updated")).toBe(true);
    }),
  ),
);

it.effect("run.updated 的 failed 与 interrupted 分别映射为 failed 与 cancelled", () =>
  withReactor(({ store, registry, reactor, snapshots }) =>
    Effect.gen(function* () {
      const failedBot = botOf("bot-failed");
      const failedRun = yield* seedRun(store, registry, {
        threadId: "thread-failed",
        botId: failedBot.id,
      });
      snapshots.set("thread-failed", { runs: [], messages: [] });
      yield* reactor.handleEvent({
        type: "run.updated",
        threadId: failedRun.threadId,
        payload: { id: "orch-failed", status: "failed" },
      } as unknown as OrchestrationV2DomainEvent);
      const failed = yield* store.getRun(failedRun.id);
      expect(failed?.status).toBe("failed");
      expect(failed?.error).not.toBeNull();

      const cancelledBot = botOf("bot-cancelled");
      const cancelledRun = yield* seedRun(store, registry, {
        threadId: "thread-cancelled",
        botId: cancelledBot.id,
      });
      snapshots.set("thread-cancelled", { runs: [], messages: [] });
      yield* reactor.handleEvent({
        type: "run.updated",
        threadId: cancelledRun.threadId,
        payload: { id: "orch-cancelled", status: "interrupted" },
      } as unknown as OrchestrationV2DomainEvent);
      const cancelled = yield* store.getRun(cancelledRun.id);
      expect(cancelled?.status).toBe("cancelled");
    }),
  ),
);

it.effect("启动补偿依据 projection.runs 终态结算，删除线程的孤儿绑定被清理并广播", () =>
  withReactor(({ store, registry, reactor, events, snapshots }) =>
    Effect.gen(function* () {
      const doneBot = botOf("bot-done");
      const doneRun = yield* seedRun(store, registry, {
        threadId: "thread-reconcile",
        botId: doneBot.id,
      });
      snapshots.set("thread-reconcile", {
        runs: [{ id: "orch-done", status: "completed", ordinal: 1 }],
        messages: [{ id: "m1", role: "assistant", runId: "orch-done", text: "补偿摘要" }],
      });

      const orphanBot = botOf("bot-orphan");
      const orphanRun = yield* seedRun(store, registry, {
        threadId: "thread-deleted",
        botId: orphanBot.id,
      });
      // 没有 snapshot 即视为线程已被删除。

      const captured: Array<{
        readonly type: string;
        readonly threadId?: string;
        readonly binding?: unknown;
      }> = [];
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* events.observe((event) =>
            Effect.sync(() => {
              captured.push(event as never);
            }),
          );
          yield* reactor.reconcileOnStartup;
        }),
      );

      const done = yield* store.getRun(doneRun.id);
      expect(done?.status).toBe("completed");
      expect(done?.resultPreview).toBe("补偿摘要");

      const orphan = yield* store.getRun(orphanRun.id);
      expect(orphan?.status).toBe("failed");
      expect(yield* store.getBinding(orphanRun.threadId)).toBeNull();
      expect(registry.bindingByThread(orphanRun.threadId)).toBeNull();
      expect(
        captured.some(
          (event) =>
            event.type === "binding.updated" &&
            event.threadId === orphanRun.threadId &&
            event.binding === null,
        ),
      ).toBe(true);
    }),
  ),
);
