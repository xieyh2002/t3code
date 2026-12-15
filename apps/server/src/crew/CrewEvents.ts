import type { CrewId, CrewStreamEvent } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

type Update = Exclude<CrewStreamEvent, { type: "snapshot" }>;
export class CrewEvents extends Context.Service<
  CrewEvents,
  {
    readonly publish: (event: CrewStreamEvent) => Effect.Effect<void>;
    readonly observe: (
      listener: (event: Update) => Effect.Effect<void>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly subscribe: (id: CrewId) => Effect.Effect<Stream.Stream<Update>, never, Scope.Scope>;
    readonly subscriberCount: Effect.Effect<number>;
  }
>()("t3/crew/CrewEvents") {}

export const layer = Layer.sync(CrewEvents, () => {
  const listeners = new Set<(event: Update) => Effect.Effect<void>>();
  const subscribers = new Map<Queue.Queue<Update>, CrewId>();
  const publish = Effect.fn("CrewEvents.publish")(function* (event: CrewStreamEvent) {
    if (event.type === "snapshot") return;
    for (const listener of listeners) yield* listener(event);
    const id =
      event.type === "crew.updated"
        ? event.crew.id
        : event.type === "member.updated"
          ? event.member.crewId
          : event.type === "message.appended"
            ? event.message.crewId
            : event.crewId;
    for (const [queue, crewId] of subscribers) if (id === crewId) yield* Queue.offer(queue, event);
  });
  const subscribe = Effect.fn("CrewEvents.subscribe")(function* (id: CrewId) {
    const queue = yield* Effect.acquireRelease(Queue.unbounded<Update>(), (queue) =>
      Effect.sync(() => {
        subscribers.delete(queue);
      }),
    );
    subscribers.set(queue, id);
    return Stream.fromQueue(queue);
  });
  return CrewEvents.of({
    publish,
    observe: Effect.fn("CrewEvents.observe")((listener: (event: Update) => Effect.Effect<void>) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          listeners.add(listener);
        }),
        () =>
          Effect.sync(() => {
            listeners.delete(listener);
          }),
      ),
    ),
    subscribe,
    subscriberCount: Effect.sync(() => subscribers.size),
  });
});
