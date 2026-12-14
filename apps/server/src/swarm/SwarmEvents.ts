import type { SwarmId, SwarmStreamEvent } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

type Update = Exclude<SwarmStreamEvent, { type: "snapshot" }>;
export class SwarmEvents extends Context.Service<
  SwarmEvents,
  {
    readonly publish: (event: SwarmStreamEvent) => Effect.Effect<void>;
    readonly subscribe: (id: SwarmId) => Effect.Effect<Stream.Stream<Update>, never, Scope.Scope>;
    readonly subscriberCount: Effect.Effect<number>;
  }
>()("t3/swarm/SwarmEvents") {}

export const layer = Layer.sync(SwarmEvents, () => {
  const subscribers = new Map<Queue.Queue<Update>, SwarmId>();
  const publish = Effect.fn("SwarmEvents.publish")(function* (event: SwarmStreamEvent) {
    if (event.type === "snapshot") return;
    const id =
      event.type === "swarm.updated"
        ? event.swarm.id
        : event.type === "member.updated"
          ? event.member.swarmId
          : event.type === "message.appended"
            ? event.message.swarmId
            : event.swarmId;
    for (const [queue, swarmId] of subscribers)
      if (id === swarmId) yield* Queue.offer(queue, event);
  });
  const subscribe = Effect.fn("SwarmEvents.subscribe")(function* (id: SwarmId) {
    const queue = yield* Effect.acquireRelease(Queue.unbounded<Update>(), (queue) =>
      Effect.sync(() => {
        subscribers.delete(queue);
      }),
    );
    subscribers.set(queue, id);
    return Stream.fromQueue(queue);
  });
  return SwarmEvents.of({
    publish,
    subscribe,
    subscriberCount: Effect.sync(() => subscribers.size),
  });
});
