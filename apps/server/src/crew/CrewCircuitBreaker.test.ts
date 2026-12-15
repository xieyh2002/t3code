import { expect, it } from "@effect/vitest";
import {
  ProjectId,
  type Crew,
  CrewId,
  type CrewMember,
  CrewMemberId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { failureOf, stub } from "./testkit.ts";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as CrewCircuitBreaker from "./CrewCircuitBreaker.ts";
import * as CrewEvents from "./CrewEvents.ts";
import * as CrewWakes from "./CrewWakes.ts";
import * as CrewRegistry from "./CrewRegistry.ts";
import * as CrewStore from "./CrewStore.ts";

const NOW = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");

const crew = (override: Partial<Crew> = {}): Crew => ({
  id: CrewId.make("crew:1"),
  parentThreadId: ThreadId.make("thread:parent"),
  projectId: ProjectId.make("project:1"),
  title: "Crew",
  status: "active",
  budget: { maxTurns: 10, pairPingPong: 3, maxMembers: 12 },
  totalTurnsUsed: 0,
  haltedReason: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...override,
});

const member = (name: string, status: CrewMember["status"]): CrewMember => ({
  id: CrewMemberId.make(`member:${name}`),
  crewId: CrewId.make("crew:1"),
  name,
  preset: "backend",
  role: "implementation",
  providerInstanceId: "opencode" as CrewMember["providerInstanceId"],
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

const harness = (input: { readonly crew: Crew; readonly members: ReadonlyArray<CrewMember> }) =>
  Effect.gen(function* () {
    const wakes = yield* Ref.make<ReadonlyArray<string>>([]);
    const coordinatorPings = yield* Ref.make(0);
    const interruptions = yield* Ref.make<ReadonlyArray<string>>([]);
    const registry = CrewRegistry.makeRegistry();
    registry.trackCrew(input.crew);
    for (const entry of input.members) registry.trackMember(entry);

    const storeLayer = CrewStore.layerWithSqlite(":memory:");
    const layer = CrewCircuitBreaker.layer.pipe(
      Layer.provideMerge(storeLayer),
      Layer.provide(CrewEvents.layer),
      Layer.provide(Layer.succeed(CrewRegistry.CrewRegistry, registry)),
      Layer.provide(
        stub(CrewWakes.CrewWakes, {
          deliverWake: (input) =>
            Ref.update(wakes, (current) => [...current, input.crewId]).pipe(
              Effect.tap(() => Effect.sync(input.commitTurn)),
            ),
        }),
      ),
      Layer.provide(
        stub(ThreadManagement.ThreadManagementService, {
          sendToThread: (request) =>
            (request.threadId === input.crew.parentThreadId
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
      const store = yield* CrewStore.CrewStore;
      yield* store.insertCrew(input.crew, 0);
      yield* store.insertMembers(input.members, 0);
    });
    return { layer, seed, wakes, coordinatorPings, interruptions, registry, value: input.crew };
  });

type BuiltHarness = Effect.Success<ReturnType<typeof harness>>;

const withHarness = <A, E, R>(
  input: { readonly crew: Crew; readonly members: ReadonlyArray<CrewMember> },
  body: (built: BuiltHarness) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const built = yield* harness(input);
    return yield* Effect.gen(function* () {
      yield* built.seed;
      return yield* body(built);
    }).pipe(Effect.provide(built.layer));
  });

it.effect("reserveTurn freezes the crew at maxTurns and wakes the coordinator once", () =>
  withHarness(
    {
      crew: crew({ budget: { maxTurns: 1, pairPingPong: 1, maxMembers: 12 } }),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
        const store = yield* CrewStore.CrewStore;
        const first = yield* breaker.reserveTurn({ crew: built.value, memberName: "alpha" });
        expect(first.totalTurnsUsed).toBe(1);
        const failure = yield* failureOf(breaker.reserveTurn({ crew: first, memberName: "alpha" }));
        expect(failure.code).toBe("budget_exhausted");
        const stored = yield* store.getCrew(CrewId.make("crew:1"));
        expect(stored?.status).toBe("paused");
        expect(stored?.haltedReason).toBe("budget_turns");
        const messages = yield* store.readMessages({
          crewId: CrewId.make("crew:1"),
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
        crew: crew({ budget: { maxTurns: 10, pairPingPong: 1, maxMembers: 12 } }),
        members: [member("alpha", "working"), member("beta", "waiting")],
      },
      (built) =>
        Effect.gen(function* () {
          const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
          const first = yield* breaker.checkPair({ crew: built.value, from: "alpha", to: "beta" });
          const failure = yield* failureOf(
            breaker.checkPair({ crew: first, from: "beta", to: "alpha" }),
          );
          expect(failure.code).toBe("budget_exhausted");
          expect(yield* Ref.get(built.coordinatorPings)).toBe(1);
        }),
    );

    yield* withHarness(
      {
        crew: crew({ budget: { maxTurns: 10, pairPingPong: 2, maxMembers: 12 } }),
        members: [member("alpha", "working"), member("beta", "waiting")],
      },
      (built) =>
        Effect.gen(function* () {
          const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
          yield* breaker.checkPair({ crew: built.value, from: "alpha", to: "beta" });
          yield* breaker.checkPair({ crew: crew(), from: "beta", to: "alpha" });
          yield* breaker.resetPairs({ crewId: CrewId.make("crew:1"), sender: "alpha" });
          const afterReset = yield* breaker.checkPair({
            crew: built.value,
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
      crew: crew(),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
        yield* Effect.forEach(
          [1, 2, 3, 4, 5],
          () => breaker.scheduleWake({ crewId: CrewId.make("crew:1"), memberName: "alpha" }),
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
      crew: crew(),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
        yield* breaker.scheduleWake({ crewId: CrewId.make("crew:1"), memberName: "alpha" });
        yield* breaker.scheduleWake({ crewId: CrewId.make("crew:1"), memberName: "beta" });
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
      crew: crew(),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
        const store = yield* CrewStore.CrewStore;
        yield* breaker.scheduleWake({ crewId: CrewId.make("crew:1"), memberName: "beta" });
        const stopped = yield* breaker.emergencyStop({
          crewId: CrewId.make("crew:1"),
          reason: "stop",
        });
        expect(stopped.status).toBe("paused");
        expect(stopped.haltedReason).toBe("emergency_stop");
        expect(yield* Ref.get(built.coordinatorPings)).toBe(0);
        expect(yield* breaker.pendingWakeCount).toBe(0);
        expect(yield* Ref.get(built.interruptions)).toEqual(["thread:alpha"]);
        const failure = yield* failureOf(
          breaker.reserveTurn({ crew: stopped, memberName: "alpha" }),
        );
        expect(failure.code).toBe("crew_halted");
        expect((yield* store.getCrew(CrewId.make("crew:1")))?.status).toBe("paused");
      }),
  ),
);

it.effect("emergencyStop only cancels the target crew's queued wakes", () =>
  withHarness(
    {
      crew: crew(),
      members: [member("alpha", "working"), member("beta", "waiting")],
    },
    (built) =>
      Effect.gen(function* () {
        const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
        const store = yield* CrewStore.CrewStore;
        const second = crew({
          id: CrewId.make("crew:2"),
          parentThreadId: ThreadId.make("thread:p2"),
        });
        yield* store.insertCrew(second, 0);
        built.registry.trackCrew(second);
        yield* breaker.scheduleWake({ crewId: CrewId.make("crew:1"), memberName: "alpha" });
        yield* breaker.scheduleWake({ crewId: CrewId.make("crew:2"), memberName: "other" });
        expect(yield* breaker.pendingWakeCount).toBe(2);
        yield* breaker.emergencyStop({ crewId: "crew:1", reason: "stop" });
        expect(yield* breaker.pendingWakeCount).toBe(1);
        yield* TestClock.adjust("2 seconds");
        yield* Effect.yieldNow;
        expect(yield* Ref.get(built.wakes)).toEqual(["crew:2"]);
      }),
  ),
);
