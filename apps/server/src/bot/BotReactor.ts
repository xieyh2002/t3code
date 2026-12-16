import type {
  BotRun,
  OrchestrationV2DomainEvent,
  OrchestrationV2RunStatus,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type * as Scope from "effect/Scope";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import * as BotEvents from "./BotEvents.ts";
import * as BotRegistry from "./BotRegistry.ts";
import * as BotStore from "./BotStore.ts";

const PREVIEW_MAX_CHARS = 2_000;

const terminal = (status: BotRun["status"]): boolean =>
  status === "completed" || status === "failed" || status === "cancelled";

/** 编排层终态 → Bot run 终态；非终态返回 null。 */
const botStatusOf = (
  status: OrchestrationV2RunStatus,
): "completed" | "failed" | "cancelled" | null => {
  switch (status) {
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "cancelled";
    default:
      return null;
  }
};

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

  const resultPreviewOf = Effect.fn("BotReactor.resultPreviewOf")(function* (
    threadId: ThreadId,
    runId?: string,
  ) {
    const snapshot = yield* threads
      .getThreadSnapshot(threadId)
      .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
    if (snapshot === null) return null;
    const assistants = snapshot.projection.messages.filter(
      (message) => message.role === "assistant" && message.text.trim().length > 0,
    );
    const scoped =
      runId === undefined ? assistants : assistants.filter((message) => message.runId === runId);
    const text = (scoped.length > 0 ? scoped : assistants).at(-1)?.text.trim();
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
    status: "completed" | "failed" | "cancelled",
    options?: { readonly runId?: string | undefined; readonly error?: string | undefined },
  ) {
    const existing = yield* store.latestRunForThread(threadId);
    if (existing === null || terminal(existing.status)) return;
    yield* updateRun(existing.id, {
      status,
      ...(status === "failed" ? { error: options?.error ?? "运行失败。" } : {}),
      resultPreview:
        status === "failed"
          ? existing.resultPreview
          : yield* resultPreviewOf(threadId, options?.runId),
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
      // 绝大多数编排事件与 Bot 无关：先查内存索引，普通线程不再触发任何 SQL。
      const binding = registry.bindingByThread(event.threadId);
      if (binding === null) return;
      switch (event.type) {
        case "run.created":
          yield* startRun(event.threadId);
          return;
        case "run.updated": {
          const status = botStatusOf(event.payload.status);
          if (status === null) return;
          yield* settleRun(event.threadId, status, { runId: event.payload.id });
          return;
        }
        case "thread.settled":
          yield* settleRun(event.threadId, "completed");
          return;
        case "thread.deleted":
          yield* settleRun(event.threadId, "failed", {
            error: "线程已结束或删除，运行未完成。",
          });
          yield* dropBinding(event.threadId);
          return;
        default:
          return;
      }
    },
  );

  const reconcileOnStartup = Effect.gen(function* () {
    for (const run of yield* store.listQueuedOrRunningRuns()) {
      const snapshot = yield* threads
        .getThreadSnapshot(run.threadId)
        .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
      if (snapshot === null) {
        yield* updateRun(run.id, {
          status: "failed",
          error: "服务重启后找不到执行线程。",
          finishedAt: yield* DateTime.now,
        });
        // 线程已删除：绑定是孤儿，清理并广播，避免侧栏一直显示幽灵会话。
        yield* dropBinding(run.threadId);
        continue;
      }
      const latest = [...snapshot.projection.runs]
        .sort((left, right) => left.ordinal - right.ordinal)
        .at(-1);
      const status = latest === undefined ? null : botStatusOf(latest.status);
      if (status !== null && latest !== undefined) {
        yield* updateRun(run.id, {
          status,
          ...(status === "failed" ? { error: "执行线程在服务重启前已失败。" } : {}),
          resultPreview:
            status === "failed"
              ? run.resultPreview
              : yield* resultPreviewOf(run.threadId, latest.id),
          finishedAt: yield* DateTime.now,
        });
      } else if (run.status === "queued") {
        yield* updateRun(run.id, {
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
