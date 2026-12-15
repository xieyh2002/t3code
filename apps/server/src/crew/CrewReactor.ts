import {
  type OrchestrationV2DomainEvent,
  type Crew,
  type CrewId,
  type CrewMember,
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
import * as CrewCircuitBreaker from "./CrewCircuitBreaker.ts";
import * as CrewEvents from "./CrewEvents.ts";
import * as CrewRegistry from "./CrewRegistry.ts";
import * as CrewStore from "./CrewStore.ts";

const MIRROR_MAX_CHARS = 2000;

export class CrewReactor extends Context.Service<
  CrewReactor,
  {
    readonly start: () => Effect.Effect<void, never, import("effect/Scope").Scope>;
    readonly handleEvent: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    readonly reconcileOnStartup: Effect.Effect<void>;
    /** After a launch, bills and mirrors the run that may have started before registration. */
    readonly compensateStart: (input: {
      readonly crew: Crew;
      readonly member: CrewMember;
      readonly wakeSeq: number;
    }) => Effect.Effect<void>;
  }
>()("t3/crew/CrewReactor") {}

const make = Effect.gen(function* () {
  const store = yield* CrewStore.CrewStore;
  const registry = yield* CrewRegistry.CrewRegistry;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const events = yield* CrewEvents.CrewEvents;
  const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;

  const refreshCrew = Effect.fn("CrewReactor.refreshCrew")(function* (crewId: CrewId) {
    const crew = yield* store.getCrew(crewId);
    if (crew !== null) {
      registry.updateCrew(crew);
      yield* events.publish({ type: "crew.updated", crew });
    }
    return crew;
  });

  const refreshMember = Effect.fn("CrewReactor.refreshMember")(function* (
    crewId: CrewId,
    memberId: CrewMember["id"],
  ) {
    const roster = yield* store.listMembers(crewId);
    const member = roster.find((candidate) => candidate.id === memberId);
    if (member !== undefined) {
      registry.updateMember(member);
      yield* events.publish({ type: "member.updated", member });
    }
    return member;
  });

  const updateMember = Effect.fn("CrewReactor.updateMember")(function* (
    member: CrewMember,
    patch: Omit<CrewStore.CrewMemberPatch, "memberId">,
  ) {
    yield* store.updateMember({ memberId: member.id, ...patch });
    return yield* refreshMember(member.crewId, member.id);
  });

  const mirror = Effect.fn("CrewReactor.mirror")(
    function* (crew: Crew, member: CrewMember) {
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
        crewId: crew.id,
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

  const onSettled = Effect.fn("CrewReactor.onSettled")(function* (threadId: ThreadId) {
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
    if (!posted) yield* mirror(entry.crew, member);
  });

  const initialRuns = new Map<ThreadId, string>();
  const compensateStart = Effect.fn("CrewReactor.compensateStart")(function* (input: {
    readonly crew: Crew;
    readonly member: CrewMember;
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
        .reserveTurn({ crew: input.crew, memberName: member.name })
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
        yield* refreshMember(member.crewId, member.id);
        yield* refreshCrew(member.crewId);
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
      if (!posted) yield* mirror(input.crew, member);
    }
  });

  const handleEvent = Effect.fn("CrewReactor.handleEvent")(function* (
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
        const current = yield* store.getCrew(entry.member.crewId);
        if (current === null) return;
        if (!awaited) {
          const reserved = yield* breaker
            .reserveTurn({ crew: current, memberName: entry.member.name })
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
        yield* refreshCrew(current.id);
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
          crewId: entry.member.crewId,
          sender: "system",
          memberId: entry.member.id,
          mentions: [],
          body: `成员 ${entry.member.name} 的线程已被删除。`,
          kind: "system",
          autoMirrored: false,
        });
        yield* events.publish({ type: "message.appended", message: system });
        yield* refreshMember(entry.member.crewId, entry.member.id);
        initialRuns.delete(event.threadId);
        registry.untrackThread(event.threadId);
        return;
      }
      default:
        return;
    }
  });

  const reconcileOnStartup = Effect.gen(function* () {
    const crews = yield* store.listCrews({});
    for (const crew of crews) {
      const roster = yield* store.listMembers(crew.id);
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
          if (!(yield* store.postedSince(member, baseline))) yield* mirror(crew, member);
          yield* store.updateMember({ memberId: member.id, status: "waiting" });
        }
      }
    }
    yield* CrewRegistry.loadParticipants(registry, store);
  }).pipe(Effect.withSpan("CrewReactor.reconcileOnStartup"));

  const start: CrewReactor["Service"]["start"] = Effect.fn("CrewReactor.start")(function* () {
    yield* reconcileOnStartup;
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        handleEvent(event).pipe(
          Effect.catchCause((cause) => Effect.logWarning("Crew event handling failed", { cause })),
        ),
      ),
    );
  });

  return CrewReactor.of({
    start,
    handleEvent,
    reconcileOnStartup,
    compensateStart,
  });
});

export const layer = Layer.effect(CrewReactor, make);
