import { expect, it } from "@effect/vitest";
import {
  type OrchestrationV2DomainEvent,
  MessageId,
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
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SwarmCircuitBreaker from "./SwarmCircuitBreaker.ts";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as SwarmReactor from "./SwarmReactor.ts";
import * as SwarmRegistry from "./SwarmRegistry.ts";
import * as SwarmStore from "./SwarmStore.ts";
import { stub } from "./testkit.ts";

const NOW = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");
const PARENT = ThreadId.make("thread:parent");
const MEMBER_THREAD = ThreadId.make("thread:member");
const SWARM_ID = SwarmId.make("swarm:1");

const swarm: Swarm = {
  id: SWARM_ID,
  parentThreadId: PARENT,
  projectId: ProjectId.make("project:1"),
  title: "Swarm",
  status: "active",
  budget: { maxTurns: 10, pairPingPong: 3, maxMembers: 12 },
  totalTurnsUsed: 0,
  haltedReason: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const member: SwarmMember = {
  id: SwarmMemberId.make("member:alpha"),
  swarmId: SWARM_ID,
  name: "alpha",
  preset: "backend",
  role: "implementation",
  providerInstanceId: "opencode" as SwarmMember["providerInstanceId"],
  model: "magpie/group/deepseek-v4.1-flash",
  options: [{ id: "variant", value: "high" }],
  workspace: "inherit",
  worktreePath: null,
  childThreadId: MEMBER_THREAD,
  status: "waiting",
  createdBy: "coordinator",
  turnsUsed: 0,
  lastActiveAt: null,
};

const event = (
  type: "thread.settled" | "thread.unsettled" | "thread.deleted" | "run.created",
  threadId: ThreadId = MEMBER_THREAD,
) => ({ type, threadId, occurredAt: NOW }) as unknown as OrchestrationV2DomainEvent;

const harness = () => {
  const registry = SwarmRegistry.makeRegistry();
  registry.trackSwarm(swarm);
  registry.trackMember(member);
  const storeLayer = SwarmStore.layerWithSqlite(":memory:");

  const layer = SwarmReactor.layer.pipe(
    Layer.provideMerge(storeLayer),
    Layer.provide(SwarmEvents.layer),
    Layer.provide(Layer.succeed(SwarmRegistry.SwarmRegistry, registry)),
    Layer.provide(
      stub(SwarmCircuitBreaker.SwarmCircuitBreaker, {
        reserveTurn: (input) =>
          Effect.succeed({ ...input.swarm, totalTurnsUsed: input.swarm.totalTurnsUsed + 1 }),
      }),
    ),
    Layer.provide(
      stub(ThreadManagement.ThreadManagementService, {
        getThreadSnapshot: () =>
          Effect.succeed({
            projection: { messages: [{ role: "assistant", text: "最终答复" }] },
          } as never),
        getThreadProjection: () =>
          Effect.succeed({
            thread: { settledAt: NOW },
            runs: [{ status: "completed" }],
          } as never),
      }),
    ),
    Layer.provide(
      stub(Orchestrator.OrchestratorV2, {
        streamDomainEvents: Stream.empty,
      }),
    ),
  );

  const seed = Effect.gen(function* () {
    const store = yield* SwarmStore.SwarmStore;
    yield* store.insertSwarm(swarm, 0);
    yield* store.insertMembers([member], 0);
  });

  return { layer, seed, registry };
};

type BuiltHarness = ReturnType<typeof harness>;

const withReactor = <A, E, R>(
  body: (
    built: BuiltHarness,
    reactor: SwarmReactor.SwarmReactor["Service"],
    store: SwarmStore.SwarmStore["Service"],
  ) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const built = harness();
    return yield* Effect.gen(function* () {
      yield* built.seed;
      const reactor = yield* SwarmReactor.SwarmReactor;
      const store = yield* SwarmStore.SwarmStore;
      return yield* body(built, reactor, store);
    }).pipe(Effect.provide(built.layer));
  });

it.effect("a settled member becomes waiting", () =>
  withReactor((built, reactor, store) =>
    Effect.gen(function* () {
      yield* store.updateMember({ memberId: member.id, status: "working" });
      built.registry.updateMember({ ...member, status: "working" });
      yield* reactor.handleEvent(event("thread.settled"));
      const roster = yield* store.listMembers(SWARM_ID);
      expect(roster[0]?.status).toBe("waiting");
    }),
  ),
);

it.effect("a settled member without a board post mirrors the last assistant text", () =>
  withReactor((built, reactor, store) =>
    Effect.gen(function* () {
      yield* store.updateMember({ memberId: member.id, status: "working" });
      built.registry.updateMember({ ...member, status: "working" });
      yield* reactor.handleEvent(event("thread.settled"));
      const messages = yield* store.readMessages({ swarmId: SWARM_ID, afterSeq: 0 });
      const mirrored = messages.filter((message) => message.autoMirrored);
      expect(mirrored).toHaveLength(1);
      expect(mirrored[0]).toMatchObject({
        kind: "status",
        mentions: [],
        body: "最终答复",
        sender: "alpha",
      });
    }),
  ),
);

it.effect("a board post before the settle suppresses the mirror", () =>
  withReactor((built, reactor, store) =>
    Effect.gen(function* () {
      yield* store.updateMember({ memberId: member.id, status: "working" });
      built.registry.updateMember({ ...member, status: "working" });
      yield* store.appendMessage({
        swarmId: SWARM_ID,
        sender: "alpha",
        memberId: member.id,
        mentions: ["coordinator"],
        body: "已完成",
        kind: "chat",
        autoMirrored: false,
      });
      yield* reactor.handleEvent(event("thread.settled"));
      const messages = yield* store.readMessages({ swarmId: SWARM_ID, afterSeq: 0 });
      expect(messages.filter((message) => message.autoMirrored)).toHaveLength(0);
    }),
  ),
);

it.effect("run.created marks the member working and counts an external turn", () =>
  withReactor((_built, reactor, store) =>
    Effect.gen(function* () {
      yield* reactor.handleEvent(event("run.created"));
      const roster = yield* store.listMembers(SWARM_ID);
      expect(roster[0]?.status).toBe("working");
      expect(roster[0]?.turnsUsed).toBe(1);
    }),
  ),
);

it.effect("run.created for a reserved wake does not count again", () =>
  withReactor((built, reactor, store) =>
    Effect.gen(function* () {
      built.registry.markAwaiting(MEMBER_THREAD, 0, MessageId.make("wake"));
      yield* reactor.handleEvent(event("run.created"));
      const roster = yield* store.listMembers(SWARM_ID);
      expect(roster[0]?.status).toBe("working");
      expect(roster[0]?.turnsUsed).toBe(1);
    }),
  ),
);

it.effect("thread.deleted kills the member and unregisters its thread", () =>
  withReactor((built, reactor, store) =>
    Effect.gen(function* () {
      yield* store.updateMember({ memberId: member.id, status: "working" });
      yield* reactor.handleEvent(event("thread.deleted"));
      const roster = yield* store.listMembers(SWARM_ID);
      expect(roster[0]?.status).toBe("killed");
      expect(built.registry.isParticipant(MEMBER_THREAD)).toBe(false);
      const messages = yield* store.readMessages({ swarmId: SWARM_ID, afterSeq: 0 });
      expect(messages.some((message) => message.kind === "system")).toBe(true);
    }),
  ),
);

it.effect("events from non-member threads change nothing", () =>
  withReactor((built, reactor, store) =>
    Effect.gen(function* () {
      yield* reactor.handleEvent(event("thread.settled", ThreadId.make("thread:stranger")));
      const roster = yield* store.listMembers(SWARM_ID);
      expect(roster[0]?.status).toBe("waiting");
      expect(built.registry.isParticipant(ThreadId.make("thread:stranger"))).toBe(false);
    }),
  ),
);

it.effect("compensateStart bills a run that began before registration", () =>
  withReactor((_built, reactor, store) =>
    Effect.gen(function* () {
      yield* reactor.compensateStart({
        swarm,
        member: { ...member, status: "pending" },
        wakeSeq: 1,
      });
      const roster = yield* store.listMembers(SWARM_ID);
      expect(roster[0]?.status).toBe("waiting");
      expect(roster[0]?.turnsUsed).toBe(1);
      const messages = yield* store.readMessages({ swarmId: SWARM_ID, afterSeq: 0 });
      expect(messages.filter((message) => message.autoMirrored)).toHaveLength(1);
    }),
  ),
);

it.effect("reconcileOnStartup moves a settled working member to waiting", () =>
  withReactor((_built, reactor, store) =>
    Effect.gen(function* () {
      yield* store.updateMember({ memberId: member.id, status: "working" });
      yield* reactor.reconcileOnStartup;
      const roster = yield* store.listMembers(SWARM_ID);
      expect(yield* store.readMessages({ swarmId: SWARM_ID, afterSeq: 0 })).toMatchObject([
        { autoMirrored: true, mentions: [], body: "最终答复" },
      ]);
      expect(roster[0]?.status).toBe("waiting");
    }),
  ),
);
