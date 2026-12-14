import { expect, it } from "@effect/vitest";
import {
  ProjectId,
  type Swarm,
  SwarmId,
  type SwarmMember,
  SwarmMemberId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { failureOf, stub } from "./testkit.ts";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SwarmCircuitBreaker from "./SwarmCircuitBreaker.ts";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as SwarmWakes from "./SwarmWakes.ts";
import * as SwarmRegistry from "./SwarmRegistry.ts";
import * as SwarmStore from "./SwarmStore.ts";

const NOW = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");

const swarm = (override: Partial<Swarm> = {}): Swarm => ({
  id: SwarmId.make("swarm:1"),
  parentThreadId: ThreadId.make("thread:parent"),
  projectId: ProjectId.make("project:1"),
  title: "Swarm",
  status: "active",
  budget: { maxTurns: 10, pairPingPong: 3, maxMembers: 12 },
  totalTurnsUsed: 0,
  haltedReason: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...override,
});

const member = (name: string, status: SwarmMember["status"]): SwarmMember => ({
  id: SwarmMemberId.make(`member:${name}`),
  swarmId: SwarmId.make("swarm:1"),
  name,
  preset: "backend",
  role: "implementation",
  providerInstanceId: "opencode" as SwarmMember["providerInstanceId"],
  model: "magpie/group/deepseek-v4.1-flash",
  options: [{ id: "variant", value: "high" }],
  workspace: "inherit",
  worktreePath: null,
  childThreadId: ThreadId.make(`thread:${name}`),
  status,
  createdBy: "coordinator",
  turnsUsed: 0,
  lastActiveAt: null,
});

const harness = (input: { readonly swarm: Swarm; readonly members: ReadonlyArray<SwarmMember> }) =>
  Effect.gen(function* () {
    const wakes = yield* Ref.make<ReadonlyArray<string>>([]);
    const coordinatorPings = yield* Ref.make(0);
    const interruptions = yield* Ref.make<ReadonlyArray<string>>([]);
    const registry = SwarmRegistry.makeRegistry();
    registry.trackSwarm(input.swarm);
    for (const entry of input.members) registry.trackMember(entry);

    const storeLayer = SwarmStore.layerWithSqlite(":memory:");
    const layer = SwarmCircuitBreaker.layer.pipe(
      Layer.provideMerge(storeLayer),
      Layer.provide(SwarmEvents.layer),
      Layer.provide(Layer.succeed(SwarmRegistry.SwarmRegistry, registry)),
      Layer.provide(
        stub(SwarmWakes.SwarmWakes, {
          deliverWake: (input) =>
            Ref.update(wakes, (current) => [...current, input.swarmId]).pipe(
              Effect.tap(() => Effect.sync(input.commitTurn)),
            ),
        }),
      ),
      Layer.provide(
        stub(ThreadManagement.ThreadManagementService, {
          sendToThread: (request) =>
            (request.threadId === input.swarm.parentThreadId
              ? Ref.update(coordinatorPings, (count) => count + 1)
              : Effect.void
            ).pipe(Effect.as({ delivery: "queued" } as never)),
          interruptThread: (request) =>
            Ref.update(interruptions, (current) => [...current, request.threadId]).pipe(
              Effect.as({ type: "interrupt_requested" } as never),
            ),
        }),
      ),
    );
    const seed = Effect.gen(function* () {
      const store = yield* SwarmStore.SwarmStore;
      yield* store.insertSwarm(input.swarm, 0);
      yield* store.insertMembers(input.members, 0);
    });
    return { layer, seed, wakes, coordinatorPings, interruptions, registry, value: input.swarm };
  });

type BuiltHarness = Effect.Success<ReturnType<typeof harness>>;

const withHarness = <A, E, R>(
  input: { readonly swarm: Swarm; readonly members: ReadonlyArray<SwarmMember> },
  body: (built: BuiltHarness) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const built = yield* harness(input);
    return yield* Effect.gen(function* () {
      yield* built.seed;
      return yield* body(built);
    }).pipe(Effect.provide(built.layer));
  });

it.effect("reserveTurn freezes the swarm at maxTurns and wakes the coordinator once", () =>
  withHarness(
    {
      swarm: swarm({ budget: { maxTurns: 1, pairPingPong: 1, maxMembers: 12 } }),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;
        const store = yield* SwarmStore.SwarmStore;
        const first = yield* breaker.reserveTurn({ swarm: built.value, memberName: "alpha" });
        expect(first.totalTurnsUsed).toBe(1);
        const failure = yield* failureOf(
          breaker.reserveTurn({ swarm: first, memberName: "alpha" }),
        );
        expect(failure.code).toBe("budget_exhausted");
        const stored = yield* store.getSwarm(SwarmId.make("swarm:1"));
        expect(stored?.status).toBe("paused");
        expect(stored?.haltedReason).toBe("budget_turns");
        const messages = yield* store.readMessages({
          swarmId: SwarmId.make("swarm:1"),
          afterSeq: 0,
        });
        expect(messages.filter((message) => message.kind === "system")).toHaveLength(1);
        expect(yield* Ref.get(built.coordinatorPings)).toBe(1);
      }),
  ),
);

it.effect("pair ping-pong above the limit freezes once, and a coordinator post resets it", () =>
  Effect.gen(function* () {
    yield* withHarness(
      {
        swarm: swarm({ budget: { maxTurns: 10, pairPingPong: 1, maxMembers: 12 } }),
        members: [member("alpha", "working"), member("beta", "waiting")],
      },
      (built) =>
        Effect.gen(function* () {
          const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;
          const first = yield* breaker.checkPair({ swarm: built.value, from: "alpha", to: "beta" });
          const failure = yield* failureOf(
            breaker.checkPair({ swarm: first, from: "beta", to: "alpha" }),
          );
          expect(failure.code).toBe("budget_exhausted");
          expect(yield* Ref.get(built.coordinatorPings)).toBe(1);
        }),
    );

    yield* withHarness(
      {
        swarm: swarm({ budget: { maxTurns: 10, pairPingPong: 2, maxMembers: 12 } }),
        members: [member("alpha", "working"), member("beta", "waiting")],
      },
      (built) =>
        Effect.gen(function* () {
          const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;
          yield* breaker.checkPair({ swarm: built.value, from: "alpha", to: "beta" });
          yield* breaker.checkPair({ swarm: swarm(), from: "beta", to: "alpha" });
          yield* breaker.resetPairs({ swarmId: SwarmId.make("swarm:1"), sender: "alpha" });
          const afterReset = yield* breaker.checkPair({
            swarm: built.value,
            from: "alpha",
            to: "beta",
          });
          expect(afterReset.status).toBe("active");
          expect(yield* Ref.get(built.coordinatorPings)).toBe(0);
        }),
    );
  }),
);

it.effect("debounces five wakes for one member into one delivery after two seconds", () =>
  withHarness(
    {
      swarm: swarm(),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;
        yield* Effect.forEach(
          [1, 2, 3, 4, 5],
          () => breaker.scheduleWake({ swarmId: SwarmId.make("swarm:1"), memberName: "alpha" }),
          { concurrency: "unbounded" },
        );
        expect(yield* breaker.pendingWakeCount).toBe(1);
        yield* TestClock.adjust("2 seconds");
        yield* Effect.yieldNow;
        expect((yield* Ref.get(built.wakes)).length).toBe(1);
        expect(yield* breaker.pendingWakeCount).toBe(0);
      }),
  ),
);

it.effect("different members debounce independently", () =>
  withHarness(
    {
      swarm: swarm(),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;
        yield* breaker.scheduleWake({ swarmId: SwarmId.make("swarm:1"), memberName: "alpha" });
        yield* breaker.scheduleWake({ swarmId: SwarmId.make("swarm:1"), memberName: "beta" });
        expect(yield* breaker.pendingWakeCount).toBe(2);
        yield* TestClock.adjust("2 seconds");
        yield* Effect.yieldNow;
        expect((yield* Ref.get(built.wakes)).length).toBe(2);
      }),
  ),
);

it.effect("emergencyStop interrupts working members once and refuses later turns", () =>
  withHarness(
    {
      swarm: swarm(),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;
        const store = yield* SwarmStore.SwarmStore;
        yield* breaker.scheduleWake({ swarmId: SwarmId.make("swarm:1"), memberName: "beta" });
        const stopped = yield* breaker.emergencyStop({
          swarmId: SwarmId.make("swarm:1"),
          reason: "stop",
        });
        expect(stopped.status).toBe("paused");
        expect(stopped.haltedReason).toBe("emergency_stop");
        expect(yield* breaker.pendingWakeCount).toBe(0);
        expect(yield* Ref.get(built.interruptions)).toEqual(["thread:alpha"]);
        const failure = yield* failureOf(
          breaker.reserveTurn({ swarm: stopped, memberName: "alpha" }),
        );
        expect(failure.code).toBe("swarm_halted");
        expect((yield* store.getSwarm(SwarmId.make("swarm:1")))?.status).toBe("paused");
      }),
  ),
);

it.effect("emergencyStop only cancels the target swarm's queued wakes", () =>
  withHarness(
    {
      swarm: swarm(),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;
        const store = yield* SwarmStore.SwarmStore;
        const second = swarm({
          id: SwarmId.make("swarm:2"),
          parentThreadId: ThreadId.make("thread:p2"),
        });
        yield* store.insertSwarm(second, 0);
        built.registry.trackSwarm(second);
        yield* breaker.scheduleWake({ swarmId: SwarmId.make("swarm:1"), memberName: "alpha" });
        yield* breaker.scheduleWake({ swarmId: SwarmId.make("swarm:2"), memberName: "other" });
        expect(yield* breaker.pendingWakeCount).toBe(2);
        yield* breaker.emergencyStop({ swarmId: "swarm:1", reason: "stop" });
        expect(yield* breaker.pendingWakeCount).toBe(1);
        yield* TestClock.adjust("2 seconds");
        yield* Effect.yieldNow;
        expect(yield* Ref.get(built.wakes)).toEqual(["swarm:2"]);
      }),
  ),
);
