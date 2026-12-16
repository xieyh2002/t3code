import type {
  Bot,
  BotDeleteApproval,
  BotId,
  BotMemoryFile,
  BotRun,
  BotSnapshot,
  BotStreamEvent,
  BotThreadBinding,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

export type BotEventPayload =
  | { readonly type: "snapshot"; readonly snapshot: BotSnapshot }
  | { readonly type: "bot.updated"; readonly bot: Bot }
  | { readonly type: "bot.deleted"; readonly botId: BotId }
  | { readonly type: "run.updated"; readonly run: BotRun }
  | { readonly type: "deleteApproval.updated"; readonly approval: BotDeleteApproval }
  | {
      readonly type: "memory.updated";
      readonly botId: BotId;
      readonly file: BotMemoryFile;
      readonly memoryRevision: string;
    }
  | {
      readonly type: "binding.updated";
      readonly threadId: ThreadId;
      readonly binding: BotThreadBinding | null;
    };

export class BotEvents extends Context.Service<
  BotEvents,
  {
    /** 分配单调递增的 `revision` 并广播；返回实际发出的事件。 */
    readonly publish: (payload: BotEventPayload) => Effect.Effect<BotStreamEvent>;
    readonly currentRevision: Effect.Effect<number>;
    readonly observe: (
      listener: (event: BotStreamEvent) => Effect.Effect<void>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly subscribe: () => Effect.Effect<Stream.Stream<BotStreamEvent>, never, Scope.Scope>;
    readonly subscriberCount: Effect.Effect<number>;
  }
>()("t3/bot/BotEvents") {}

export const layer = Layer.effect(
  BotEvents,
  Effect.gen(function* () {
    const revision = yield* Ref.make(0);
    const listeners = new Set<(event: BotStreamEvent) => Effect.Effect<void>>();
    const queues = new Set<Queue.Queue<BotStreamEvent>>();
    // 订阅端按 revision 顺序重放：递增与入队必须在同一把锁内，否则并发发布者会让队列序偏离 revision 序。
    const publishLock = Semaphore.makeUnsafe(1);

    const publish: BotEvents["Service"]["publish"] = Effect.fn("BotEvents.publish")(
      function* (payload) {
        return yield* publishLock.withPermits(1)(
          Effect.gen(function* () {
            const next = yield* Ref.updateAndGet(revision, (value) => value + 1);
            const event = { ...payload, revision: next } as BotStreamEvent;
            for (const listener of listeners) yield* listener(event);
            for (const queue of queues) yield* Queue.offer(queue, event);
            return event;
          }),
        );
      },
    );

    const observe: BotEvents["Service"]["observe"] = Effect.fn("BotEvents.observe")((listener) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          listeners.add(listener);
        }),
        () =>
          Effect.sync(() => {
            listeners.delete(listener);
          }),
      ),
    );

    const subscribe: BotEvents["Service"]["subscribe"] = Effect.fn("BotEvents.subscribe")(
      function* () {
        const queue = yield* Effect.acquireRelease(Queue.unbounded<BotStreamEvent>(), (queue) =>
          Effect.sync(() => {
            queues.delete(queue);
          }),
        );
        queues.add(queue);
        return Stream.fromQueue(queue);
      },
    );

    return BotEvents.of({
      publish,
      currentRevision: Ref.get(revision),
      observe,
      subscribe,
      subscriberCount: Effect.sync(() => queues.size),
    });
  }),
);
