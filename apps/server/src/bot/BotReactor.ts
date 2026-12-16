import type { BotRun, OrchestrationV2DomainEvent, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type * as Scope from "effect/Scope";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import * as BotEvents from "./BotEvents.ts";
import * as BotRegistry from "./BotRegistry.ts";
import * as BotStore from "./BotStore.ts";

const PREVIEW_MAX_CHARS = 2_000;

const terminal = (status: BotRun["status"]): boolean =>
  status === "completed" || status === "failed" || status === "cancelled";

export class BotReactor extends Context.Service<
  BotReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handleEvent: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    readonly reconcileOnStartup: Effect.Effect<void>;
  }
>()("t3/bot/BotReactor") {}

const make = Effect.gen(function* () {
  const store = yield* BotStore.BotStore;
  const registry = yield* BotRegistry.BotRegistry;
  const events = yield* BotEvents.BotEvents;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  const publishRun = Effect.fn("BotReactor.publishRun")(function* (run: BotRun) {
    yield* events.publish({ type: "run.updated", run });
  });

  const refreshRun = Effect.fn("BotReactor.refreshRun")(function* (runId: BotRun["id"]) {
    const run = yield* store.getRun(runId);
    if (run !== null) yield* publishRun(run);
    return run;
  });

  const updateRun = Effect.fn("BotReactor.updateRun")(function* (
    runId: BotRun["id"],
    patch: Omit<BotStore.BotRunPatch, "runId">,
  ) {
    yield* store.updateRun({ runId, ...patch });
    return yield* refreshRun(runId);
  });

  const resultPreviewOf = Effect.fn("BotReactor.resultPreviewOf")(function* (threadId: ThreadId) {
    const snapshot = yield* threads
      .getThreadSnapshot(threadId)
      .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
    if (snapshot === null) return null;
    const text = snapshot.projection.messages
      .filter((message) => message.role === "assistant")
      .map((message) => message.text.trim())
      .filter((value) => value.length > 0)
      .at(-1);
    return text === undefined ? null : text.slice(0, PREVIEW_MAX_CHARS);
  });

  const startRun = Effect.fn("BotReactor.startRun")(function* (threadId: ThreadId) {
    const existing = yield* store.latestRunForThread(threadId);
    if (existing === null || existing.status !== "queued") return;
    yield* updateRun(existing.id, {
      status: "running",
      startedAt: yield* DateTime.now,
    });
  });

  const settleRun = Effect.fn("BotReactor.settleRun")(function* (
    threadId: ThreadId,
    failed: boolean,
  ) {
    const existing = yield* store.latestRunForThread(threadId);
    if (existing === null || terminal(existing.status)) return;
    yield* updateRun(existing.id, {
      status: failed ? "failed" : "completed",
      ...(failed ? { error: "线程已结束或删除，运行未完成。" } : {}),
      resultPreview: failed ? existing.resultPreview : yield* resultPreviewOf(threadId),
      finishedAt: yield* DateTime.now,
    });
  });

  const dropBinding = Effect.fn("BotReactor.dropBinding")(function* (threadId: ThreadId) {
    const binding = registry.bindingByThread(threadId);
    if (binding === null) return;
    yield* store.deleteBinding(threadId);
    registry.untrackBinding(threadId);
    yield* events.publish({ type: "binding.updated", threadId, binding: null });
  });

  const handleEvent: BotReactor["Service"]["handleEvent"] = Effect.fn("BotReactor.handleEvent")(
    function* (event) {
      switch (event.type) {
        case "run.created":
          yield* startRun(event.threadId);
          return;
        case "thread.settled":
          yield* settleRun(event.threadId, false);
          return;
        case "thread.deleted": {
          const binding = registry.bindingByThread(event.threadId);
          if (binding === null) return;
          yield* settleRun(event.threadId, true);
          yield* dropBinding(event.threadId);
          return;
        }
        default:
          return;
      }
    },
  );

  const reconcileOnStartup = Effect.gen(function* () {
    for (const run of yield* store.listQueuedOrRunningRuns()) {
      const thread = yield* projections
        .findThread(run.threadId)
        .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
      if (thread === null) {
        yield* store.updateRun({
          runId: run.id,
          status: "failed",
          error: "服务重启后找不到执行线程。",
          finishedAt: yield* DateTime.now,
        });
        continue;
      }
      if (thread.settledAt !== null) {
        yield* store.updateRun({
          runId: run.id,
          status: "completed",
          resultPreview: yield* resultPreviewOf(run.threadId),
          finishedAt: yield* DateTime.now,
        });
      } else if (run.status === "queued") {
        yield* store.updateRun({
          runId: run.id,
          status: "running",
          startedAt: yield* DateTime.now,
        });
      }
    }
  }).pipe(Effect.withSpan("BotReactor.reconcileOnStartup"));

  const start: BotReactor["Service"]["start"] = Effect.fn("BotReactor.start")(function* () {
    yield* reconcileOnStartup;
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        handleEvent(event).pipe(
          Effect.catchCause((cause) => Effect.logWarning("Bot 事件处理失败", { cause })),
        ),
      ),
    );
  });

  return BotReactor.of({ start, handleEvent, reconcileOnStartup });
});

export const layer = Layer.effect(BotReactor, make);
