import {
  type OrchestrationV2DomainEvent,
  type Swarm,
  type SwarmId,
  type SwarmMember,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import * as SwarmCircuitBreaker from "./SwarmCircuitBreaker.ts";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as SwarmRegistry from "./SwarmRegistry.ts";
import * as SwarmStore from "./SwarmStore.ts";

const MIRROR_MAX_CHARS = 2000;

export class SwarmReactor extends Context.Service<
  SwarmReactor,
  {
    readonly start: () => Effect.Effect<void, never, import("effect/Scope").Scope>;
    readonly handleEvent: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    readonly reconcileOnStartup: Effect.Effect<void>;
    /** After a launch, bills and mirrors the run that may have started before registration. */
    readonly compensateStart: (input: {
      readonly swarm: Swarm;
      readonly member: SwarmMember;
      readonly wakeSeq: number;
    }) => Effect.Effect<void>;
  }
>()("t3/swarm/SwarmReactor") {}

const make = Effect.gen(function* () {
  const store = yield* SwarmStore.SwarmStore;
  const registry = yield* SwarmRegistry.SwarmRegistry;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const events = yield* SwarmEvents.SwarmEvents;
  const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;

  const refreshSwarm = Effect.fn("SwarmReactor.refreshSwarm")(function* (swarmId: SwarmId) {
    const swarm = yield* store.getSwarm(swarmId);
    if (swarm !== null) {
      registry.updateSwarm(swarm);
      yield* events.publish({ type: "swarm.updated", swarm });
    }
    return swarm;
  });

  const refreshMember = Effect.fn("SwarmReactor.refreshMember")(function* (
    swarmId: SwarmId,
    memberId: SwarmMember["id"],
  ) {
    const roster = yield* store.listMembers(swarmId);
    const member = roster.find((candidate) => candidate.id === memberId);
    if (member !== undefined) {
      registry.updateMember(member);
      yield* events.publish({ type: "member.updated", member });
    }
    return member;
  });

  const updateMember = Effect.fn("SwarmReactor.updateMember")(function* (
    member: SwarmMember,
    patch: Omit<SwarmStore.SwarmMemberPatch, "memberId">,
  ) {
    yield* store.updateMember({ memberId: member.id, ...patch });
    return yield* refreshMember(member.swarmId, member.id);
  });

  const mirror = Effect.fn("SwarmReactor.mirror")(
    function* (swarm: Swarm, member: SwarmMember) {
      if (member.childThreadId === null) return;
      const snapshot = yield* threads
        .getThreadSnapshot(member.childThreadId)
        .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
      if (snapshot === null) return;
      const text = snapshot.projection.messages
        .filter((message) => message.role === "assistant")
        .map((message) => message.text.trim())
        .filter((value) => value.length > 0)
        .at(-1);
      if (text === undefined) return;
      const message = yield* store.appendMessage({
        swarmId: swarm.id,
        sender: member.name,
        memberId: member.id,
        mentions: [],
        body: text.slice(0, MIRROR_MAX_CHARS),
        kind: "status",
        autoMirrored: true,
      });
      yield* events.publish({ type: "message.appended", message });
    },
    (effect) => effect.pipe(Effect.ignore),
  );

  const onSettled = Effect.fn("SwarmReactor.onSettled")(function* (threadId: ThreadId) {
    const entry = registry.memberByThread(threadId);
    if (entry === undefined) return;
    const { member } = entry;
    if (member.status !== "working") return;
    const wakeSeq = registry.wakeSeq(threadId) ?? (yield* store.memberLastDelivered(member.id));
    const posted = yield* store.postedSince(member, wakeSeq);
    yield* updateMember(member, {
      status: "waiting",
      lastActiveAt: yield* DateTime.now,
    });
    if (!posted) yield* mirror(entry.swarm, member);
  });

  const initialRuns = new Map<ThreadId, string>();
  const compensateStart = Effect.fn("SwarmReactor.compensateStart")(function* (input: {
    readonly swarm: Swarm;
    readonly member: SwarmMember;
    readonly wakeSeq: number;
  }) {
    if (input.member.childThreadId === null) return;
    const projection = yield* threads
      .getThreadProjection(input.member.childThreadId)
      .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
    if (projection === null) return;
    const settled = projection.thread.settledAt !== null;
    const initial = projection.runs[0];
    const ran = initial !== undefined;
    if (initial?.id) {
      if (initialRuns.get(input.member.childThreadId) === initial.id) return;
      initialRuns.set(input.member.childThreadId, initial.id);
    }
    if (!ran && !settled) {
      return;
    }
    let member = input.member;
    if (ran && member.status === "pending") {
      const reserved = yield* breaker
        .reserveTurn({ swarm: input.swarm, memberName: member.name })
        .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
      if (reserved !== null) {
        member = {
          ...member,
          status: settled ? "waiting" : "working",
          turnsUsed: member.turnsUsed + 1,
          lastActiveAt: yield* DateTime.now,
        };
        yield* store.updateMember({
          memberId: member.id,
          status: member.status,
          turnsUsed: member.turnsUsed,
          lastActiveAt: member.lastActiveAt,
        });
        yield* refreshMember(member.swarmId, member.id);
        yield* refreshSwarm(member.swarmId);
      }
    } else if (settled && (member.status === "pending" || member.status === "working")) {
      member =
        (yield* updateMember(member, {
          status: "waiting",
          lastActiveAt: yield* DateTime.now,
        })) ?? member;
    }
    if (settled) {
      const posted = yield* store.postedSince(member, input.wakeSeq);
      if (!posted) yield* mirror(input.swarm, member);
    }
  });

  const handleEvent = Effect.fn("SwarmReactor.handleEvent")(function* (
    event: OrchestrationV2DomainEvent,
  ) {
    switch (event.type) {
      case "run.created": {
        const entry = registry.memberByThread(event.threadId);
        if (entry === undefined) return;
        if (event.payload?.ordinal === 1) {
          if (initialRuns.get(event.threadId) === event.payload.id) return;
          initialRuns.set(event.threadId, event.payload.id);
        }
        const awaited = registry.takeAwaiting(event.threadId, event.payload?.userMessageId);
        const current = yield* store.getSwarm(entry.member.swarmId);
        if (current === null) return;
        if (!awaited) {
          const reserved = yield* breaker
            .reserveTurn({ swarm: current, memberName: entry.member.name })
            .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
          if (reserved === null) {
            yield* updateMember(entry.member, { status: "waiting" });
            return;
          }
        }
        yield* store.updateMember({
          memberId: entry.member.id,
          status: "working",
          incrementTurns: true,
          lastActiveAt: yield* DateTime.now,
        });
        yield* refreshSwarm(current.id);
        yield* refreshMember(current.id, entry.member.id);
        return;
      }
      case "thread.settled":
        yield* onSettled(event.threadId);
        return;
      case "thread.unsettled": {
        const entry = registry.memberByThread(event.threadId);
        if (entry === undefined) return;
        if (entry.member.status !== "waiting" && entry.member.status !== "stopped") return;
        yield* updateMember(entry.member, {
          status: "working",
          lastActiveAt: yield* DateTime.now,
        });
        return;
      }
      case "thread.deleted": {
        const entry = registry.memberByThread(event.threadId);
        if (entry === undefined) return;
        yield* store.updateMember({ memberId: entry.member.id, status: "killed" });
        const system = yield* store.appendMessage({
          swarmId: entry.member.swarmId,
          sender: "system",
          memberId: entry.member.id,
          mentions: [],
          body: `成员 ${entry.member.name} 的线程已被删除。`,
          kind: "system",
          autoMirrored: false,
        });
        yield* events.publish({ type: "message.appended", message: system });
        yield* refreshMember(entry.member.swarmId, entry.member.id);
        initialRuns.delete(event.threadId);
        registry.untrackThread(event.threadId);
        return;
      }
      default:
        return;
    }
  });

  const reconcileOnStartup = Effect.gen(function* () {
    const swarms = yield* store.listSwarms({});
    for (const swarm of swarms) {
      const roster = yield* store.listMembers(swarm.id);
      for (const member of roster) {
        if (member.status === "pending" && member.childThreadId === null) {
          yield* store.updateMember({ memberId: member.id, status: "stopped" });
          continue;
        }
        if (member.status !== "working" || member.childThreadId === null) continue;
        const projection = yield* threads
          .getThreadProjection(member.childThreadId)
          .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
        if (projection === null) continue;
        if (projection.thread.settledAt !== null) {
          const baseline = yield* store.memberLastDelivered(member.id);
          if (!(yield* store.postedSince(member, baseline))) yield* mirror(swarm, member);
          yield* store.updateMember({ memberId: member.id, status: "waiting" });
        }
      }
    }
    yield* SwarmRegistry.loadParticipants(registry, store);
  }).pipe(Effect.withSpan("SwarmReactor.reconcileOnStartup"));

  const start: SwarmReactor["Service"]["start"] = Effect.fn("SwarmReactor.start")(function* () {
    yield* reconcileOnStartup;
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        handleEvent(event).pipe(
          Effect.catchCause((cause) => Effect.logWarning("Swarm event handling failed", { cause })),
        ),
      ),
    );
  });

  return SwarmReactor.of({
    start,
    handleEvent,
    reconcileOnStartup,
    compensateStart,
  });
});

export const layer = Layer.effect(SwarmReactor, make);
