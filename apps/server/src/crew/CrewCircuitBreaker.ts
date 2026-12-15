import {
  CommandId,
  MessageId,
  type Crew,
  CrewFailure,
  type CrewHaltReason,
  type CrewId,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as CrewEvents from "./CrewEvents.ts";
import * as CrewRegistry from "./CrewRegistry.ts";
import * as CrewStore from "./CrewStore.ts";
import * as CrewWakePrompt from "./CrewWakePrompt.ts";
import * as CrewWakes from "./CrewWakes.ts";

const DEBOUNCE_WINDOW = Duration.seconds(2);

const pairKey = (crewId: string, a: string, b: string): string =>
  `${crewId}::${[a, b].sort().join("::")}`;

const pendingKey = (crewId: string, memberName: string): string => `${crewId}::${memberName}`;

interface PairState {
  readonly count: number;
  readonly lastFrom: string;
}

interface PendingWake {
  fiber?: Fiber.Fiber<void>;
  delivering: boolean;
  dirty: boolean;
  reserved: boolean;
}

export class CrewCircuitBreaker extends Context.Service<
  CrewCircuitBreaker,
  {
    readonly reserveTurn: (input: {
      readonly crew: Crew;
      readonly memberName: string;
    }) => Effect.Effect<Crew, CrewFailure>;
    readonly checkPair: (input: {
      readonly crew: Crew;
      readonly from: string;
      readonly to: string;
    }) => Effect.Effect<Crew, CrewFailure>;
    readonly resetPairs: (input: {
      readonly crewId: CrewId;
      readonly sender: string;
      readonly keep?: ReadonlyArray<string>;
    }) => Effect.Effect<void>;
    readonly cancelAll: (id: CrewId) => Effect.Effect<void>;
    readonly refundTurn: (id: CrewId) => Effect.Effect<void>;
    readonly scheduleWake: (input: {
      readonly crewId: CrewId;
      readonly memberName: string;
    }) => Effect.Effect<"scheduled" | "merged", CrewFailure>;
    readonly cancelWake: (input: {
      readonly crewId: CrewId;
      readonly memberName: string;
    }) => Effect.Effect<void>;
    readonly hasPendingWake: (input: {
      readonly crewId: CrewId;
      readonly memberName: string;
    }) => Effect.Effect<boolean>;
    readonly pendingWakeCount: Effect.Effect<number>;
    readonly emergencyStop: (input: {
      readonly crewId: string;
      readonly reason: string;
    }) => Effect.Effect<Crew, CrewFailure>;
  }
>()("t3/crew/CrewCircuitBreaker") {}

const make = Effect.gen(function* () {
  const store = yield* CrewStore.CrewStore;
  const wakes = yield* CrewWakes.CrewWakes;
  const registry = yield* CrewRegistry.CrewRegistry;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const events = yield* CrewEvents.CrewEvents;

  const schedulingScope = yield* Effect.scope;
  const pairs = yield* Ref.make<ReadonlyMap<string, PairState>>(new Map());
  const pending = new Map<string, PendingWake>();

  const cancel = Effect.fn("CrewCircuitBreaker.cancel")(function* (key: string) {
    const entry = pending.get(key);
    if (!entry) return;
    pending.delete(key);
    if (entry.fiber && entry.fiber.id !== (yield* Effect.fiberId))
      yield* Fiber.interrupt(entry.fiber);
  });
  const cancelAll = Effect.fn("CrewCircuitBreaker.cancelAll")(function* (id: CrewId) {
    for (const key of pending.keys()) if (key.startsWith(`${id}::`)) yield* cancel(key);
  });
  const refundTurn = Effect.fn("CrewCircuitBreaker.refundTurn")(function* (id: CrewId) {
    yield* store.refundTurn(id);
    const current = yield* store.getCrew(id);
    if (current) registry.updateCrew(current);
  });

  const halt = Effect.fn("CrewCircuitBreaker.halt")(function* (
    crew: Crew,
    reason: CrewHaltReason,
    message: string,
  ) {
    const paused = yield* store.pauseIfActive(crew.id, reason);
    yield* cancelAll(crew.id);
    const current = (yield* store.getCrew(crew.id)) ?? crew;
    if (!paused) return current;
    registry.updateCrew(current);
    const system = yield* store.appendMessage({
      crewId: crew.id,
      sender: "system",
      memberId: null,
      mentions: [],
      body: message,
      kind: "system",
      autoMirrored: false,
    });
    yield* events.publish({ type: "message.appended", message: system });
    yield* events.publish({ type: "crew.updated", crew: current });
    // A user stop must not enqueue a new coordinator turn immediately after interrupting it.
    if (reason === "emergency_stop") return current;
    yield* threads
      .sendToThread({
        projectId: crew.projectId,
        commandId: CommandId.make(`crew-halt-${crew.id}-${reason}`),
        threadId: crew.parentThreadId,
        messageId: MessageId.make(`crew-halt-message-${crew.id}-${reason}`),
        text: CrewWakePrompt.coordinatorHalt({ title: crew.title, reason: message }),
        attachments: [],
        mode: "queue",
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(Effect.ignore);
    return current;
  });

  const reserveTurn = Effect.fn("CrewCircuitBreaker.reserveTurn")(function* (input: {
    readonly crew: Crew;
    readonly memberName: string;
  }) {
    if (input.crew.status !== "active") {
      return yield* new CrewFailure({ code: "crew_halted", message: "Crew 已暂停或结束。" });
    }
    const reserved = yield* store.tryReserveTurn(input.crew.id);
    if (!reserved) {
      const current = yield* store.getCrew(input.crew.id);
      if (current === null) {
        return yield* new CrewFailure({ code: "not_found", message: "Crew 不存在。" });
      }
      if (current.status !== "active") {
        return yield* new CrewFailure({
          code: "crew_halted",
          message: "Crew 已暂停或结束。",
        });
      }
      yield* halt(
        current,
        "budget_turns",
        `总轮次已达上限 ${current.budget.maxTurns}，Crew 暂停。`,
      );
      return yield* new CrewFailure({
        code: "budget_exhausted",
        message: "Crew 总轮次预算已耗尽。",
      });
    }
    const next = (yield* store.getCrew(input.crew.id)) ?? input.crew;
    registry.updateCrew(next);
    return next;
  });

  const checkPair = Effect.fn("CrewCircuitBreaker.checkPair")(function* (input: {
    readonly crew: Crew;
    readonly from: string;
    readonly to: string;
  }) {
    const key = pairKey(input.crew.id, input.from, input.to);
    const outcome = yield* Ref.modify(pairs, (current) => {
      const previous = current.get(key);
      const count =
        previous !== undefined && previous.lastFrom !== input.from ? previous.count + 1 : 1;
      const next = new Map(current).set(key, { count, lastFrom: input.from });
      return [count, next] as const;
    });
    if (outcome > input.crew.budget.pairPingPong) {
      yield* halt(
        input.crew,
        "budget_pair",
        `成员 ${input.from} 与 ${input.to} 的连续互相 @ 已达上限 ${input.crew.budget.pairPingPong}。`,
      );
      return yield* new CrewFailure({
        code: "budget_exhausted",
        message: "双人互 @ 预算已耗尽。",
      });
    }
    return input.crew;
  });

  const resetPairs: CrewCircuitBreaker["Service"]["resetPairs"] = (input) =>
    Ref.update(pairs, (current) => {
      const keep = new Set(input.keep ?? []);
      const next = new Map<string, PairState>();
      for (const [key, value] of current) {
        const [crewId, a, b] = key.split("::");
        if (crewId !== input.crewId) {
          next.set(key, value);
          continue;
        }
        const senderInPair = a === input.sender || b === input.sender;
        const other = a === input.sender ? b : a;
        const stillOpponent = keep.has(other ?? "");
        if (!senderInPair || stillOpponent) next.set(key, value);
      }
      return next;
    });

  const scheduleWake = Effect.fn("CrewCircuitBreaker.scheduleWake")(function* (input: {
    readonly crewId: CrewId;
    readonly memberName: string;
  }) {
    const key = pendingKey(input.crewId, input.memberName);
    const existing = pending.get(key);
    if (existing) {
      if (existing.delivering) existing.dirty = true;
      return "merged" as const;
    }
    const entry: PendingWake = { delivering: false, dirty: false, reserved: false };
    pending.set(key, entry);
    const remove = () => {
      if (pending.get(key) === entry) pending.delete(key);
    };
    const release = Effect.uninterruptible(
      Effect.suspend(() => {
        if (!entry.reserved) return Effect.void;
        entry.reserved = false;
        return refundTurn(input.crewId);
      }),
    );
    const reserve = Effect.gen(function* () {
      const crew = yield* store.getCrew(input.crewId);
      if (crew?.status !== "active")
        return yield* new CrewFailure({ code: "crew_halted", message: "Crew 已暂停或结束。" });
      if (input.memberName === "coordinator") return;
      yield* reserveTurn({ crew, memberName: input.memberName });
      entry.reserved = true;
    });
    yield* reserve.pipe(Effect.onError(() => Effect.sync(remove)));
    if (pending.get(key) !== entry) {
      yield* release;
      return "merged" as const;
    }
    const worker = Effect.gen(function* () {
      while (pending.get(key) === entry) {
        yield* Effect.sleep(DEBOUNCE_WINDOW);
        entry.delivering = true;
        yield* wakes.deliverWake({
          ...input,
          commitTurn: () => {
            entry.reserved = false;
          },
        });
        yield* release;
        if (!entry.dirty || pending.get(key) !== entry) {
          remove();
          return;
        }
        entry.dirty = false;
        entry.delivering = false;
        yield* Effect.uninterruptible(reserve);
      }
    });
    entry.fiber = yield* worker.pipe(
      Effect.catchTags({ CrewFailure: () => Effect.void }),
      Effect.ensuring(Effect.sync(remove).pipe(Effect.andThen(release))),
      Effect.interruptible,
      Effect.forkIn(schedulingScope, { startImmediately: true }),
    );
    return "scheduled" as const;
  }, Effect.uninterruptible);

  const cancelWake: CrewCircuitBreaker["Service"]["cancelWake"] = (input) =>
    cancel(pendingKey(input.crewId, input.memberName));
  const hasPendingWake: CrewCircuitBreaker["Service"]["hasPendingWake"] = (input) =>
    Effect.sync(() => pending.has(pendingKey(input.crewId, input.memberName)));
  const pendingWakeCount = Effect.sync(() => pending.size);

  const emergencyStop = Effect.fn("CrewCircuitBreaker.emergencyStop")(function* (input: {
    readonly crewId: string;
    readonly reason: string;
  }) {
    const crew = yield* store.getCrew(input.crewId as CrewId);
    if (crew === null) {
      return yield* new CrewFailure({ code: "not_found", message: "Crew 不存在。" });
    }
    const stopped = yield* halt(crew, "emergency_stop", input.reason);
    const roster = yield* store.listMembers(crew.id);
    for (const member of roster) {
      if (member.status !== "working" && member.status !== "pending") continue;
      if (member.childThreadId === null) continue;
      yield* threads
        .interruptThread({
          projectId: crew.projectId,
          commandId: CommandId.make(yield* randomUuidV4),
          threadId: member.childThreadId,
          reason: input.reason,
        })
        .pipe(Effect.ignore);
    }
    yield* Ref.update(pairs, (current) => {
      const next = new Map<string, PairState>();
      for (const [key, value] of current) {
        if (!key.startsWith(`${crew.id}::`)) next.set(key, value);
      }
      return next;
    });
    return stopped;
  });

  return CrewCircuitBreaker.of({
    reserveTurn,
    checkPair,
    resetPairs,
    scheduleWake,
    cancelWake,
    cancelAll,
    refundTurn,
    hasPendingWake,
    pendingWakeCount,
    emergencyStop,
  });
});

export const layer = Layer.effect(CrewCircuitBreaker, make);
