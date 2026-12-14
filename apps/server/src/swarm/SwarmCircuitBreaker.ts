import {
  CommandId,
  MessageId,
  type Swarm,
  SwarmFailure,
  type SwarmHaltReason,
  type SwarmId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as SwarmRegistry from "./SwarmRegistry.ts";
import * as SwarmStore from "./SwarmStore.ts";
import * as SwarmWakePrompt from "./SwarmWakePrompt.ts";
import * as SwarmWakes from "./SwarmWakes.ts";

const DEBOUNCE_WINDOW = Duration.seconds(2);

const pairKey = (swarmId: string, a: string, b: string): string =>
  `${swarmId}::${[a, b].sort().join("::")}`;

const pendingKey = (swarmId: string, memberName: string): string => `${swarmId}::${memberName}`;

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

export class SwarmCircuitBreaker extends Context.Service<
  SwarmCircuitBreaker,
  {
    readonly reserveTurn: (input: {
      readonly swarm: Swarm;
      readonly memberName: string;
    }) => Effect.Effect<Swarm, SwarmFailure>;
    readonly checkPair: (input: {
      readonly swarm: Swarm;
      readonly from: string;
      readonly to: string;
    }) => Effect.Effect<Swarm, SwarmFailure>;
    readonly resetPairs: (input: {
      readonly swarmId: SwarmId;
      readonly sender: string;
      readonly keep?: ReadonlyArray<string>;
    }) => Effect.Effect<void>;
    readonly cancelAll: (id: SwarmId) => Effect.Effect<void>;
    readonly refundTurn: (id: SwarmId) => Effect.Effect<void>;
    readonly scheduleWake: (input: {
      readonly swarmId: SwarmId;
      readonly memberName: string;
    }) => Effect.Effect<"scheduled" | "merged", SwarmFailure>;
    readonly cancelWake: (input: {
      readonly swarmId: SwarmId;
      readonly memberName: string;
    }) => Effect.Effect<void>;
    readonly hasPendingWake: (input: {
      readonly swarmId: SwarmId;
      readonly memberName: string;
    }) => Effect.Effect<boolean>;
    readonly pendingWakeCount: Effect.Effect<number>;
    readonly emergencyStop: (input: {
      readonly swarmId: string;
      readonly reason: string;
    }) => Effect.Effect<Swarm, SwarmFailure>;
  }
>()("t3/swarm/SwarmCircuitBreaker") {}

const make = Effect.gen(function* () {
  const store = yield* SwarmStore.SwarmStore;
  const wakes = yield* SwarmWakes.SwarmWakes;
  const registry = yield* SwarmRegistry.SwarmRegistry;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const events = yield* SwarmEvents.SwarmEvents;

  const schedulingScope = yield* Effect.scope;
  const pairs = yield* Ref.make<ReadonlyMap<string, PairState>>(new Map());
  const pending = new Map<string, PendingWake>();

  const cancel = Effect.fn("SwarmCircuitBreaker.cancel")(function* (key: string) {
    const entry = pending.get(key);
    if (!entry) return;
    pending.delete(key);
    if (entry.fiber && entry.fiber.id !== (yield* Effect.fiberId))
      yield* Fiber.interrupt(entry.fiber);
  });
  const cancelAll = Effect.fn("SwarmCircuitBreaker.cancelAll")(function* (id: SwarmId) {
    for (const key of pending.keys()) if (key.startsWith(`${id}::`)) yield* cancel(key);
  });
  const refundTurn = Effect.fn("SwarmCircuitBreaker.refundTurn")(function* (id: SwarmId) {
    yield* store.refundTurn(id);
    const current = yield* store.getSwarm(id);
    if (current) registry.updateSwarm(current);
  });

  const halt = Effect.fn("SwarmCircuitBreaker.halt")(function* (
    swarm: Swarm,
    reason: SwarmHaltReason,
    message: string,
  ) {
    const paused = yield* store.pauseIfActive(swarm.id, reason);
    yield* cancelAll(swarm.id);
    const current = (yield* store.getSwarm(swarm.id)) ?? swarm;
    if (!paused) return current;
    registry.updateSwarm(current);
    const system = yield* store.appendMessage({
      swarmId: swarm.id,
      sender: "system",
      memberId: null,
      mentions: [],
      body: message,
      kind: "system",
      autoMirrored: false,
    });
    yield* events.publish({ type: "message.appended", message: system });
    yield* events.publish({ type: "swarm.updated", swarm: current });
    yield* threads
      .sendToThread({
        projectId: swarm.projectId,
        commandId: CommandId.make(`swarm-halt-${swarm.id}-${reason}`),
        threadId: swarm.parentThreadId,
        messageId: MessageId.make(`swarm-halt-message-${swarm.id}-${reason}`),
        text: SwarmWakePrompt.coordinatorHalt({ title: swarm.title, reason: message }),
        attachments: [],
        mode: "queue",
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(Effect.ignore);
    return current;
  });

  const reserveTurn = Effect.fn("SwarmCircuitBreaker.reserveTurn")(function* (input: {
    readonly swarm: Swarm;
    readonly memberName: string;
  }) {
    if (input.swarm.status !== "active") {
      return yield* new SwarmFailure({ code: "swarm_halted", message: "Swarm 已暂停或结束。" });
    }
    const reserved = yield* store.tryReserveTurn(input.swarm.id);
    if (!reserved) {
      const current = yield* store.getSwarm(input.swarm.id);
      if (current === null) {
        return yield* new SwarmFailure({ code: "not_found", message: "Swarm 不存在。" });
      }
      if (current.status !== "active") {
        return yield* new SwarmFailure({
          code: "swarm_halted",
          message: "Swarm 已暂停或结束。",
        });
      }
      yield* halt(
        current,
        "budget_turns",
        `总轮次已达上限 ${current.budget.maxTurns}，Swarm 暂停。`,
      );
      return yield* new SwarmFailure({
        code: "budget_exhausted",
        message: "Swarm 总轮次预算已耗尽。",
      });
    }
    const next = (yield* store.getSwarm(input.swarm.id)) ?? input.swarm;
    registry.updateSwarm(next);
    return next;
  });

  const checkPair = Effect.fn("SwarmCircuitBreaker.checkPair")(function* (input: {
    readonly swarm: Swarm;
    readonly from: string;
    readonly to: string;
  }) {
    const key = pairKey(input.swarm.id, input.from, input.to);
    const outcome = yield* Ref.modify(pairs, (current) => {
      const previous = current.get(key);
      const count =
        previous !== undefined && previous.lastFrom !== input.from ? previous.count + 1 : 1;
      const next = new Map(current).set(key, { count, lastFrom: input.from });
      return [count, next] as const;
    });
    if (outcome > input.swarm.budget.pairPingPong) {
      yield* halt(
        input.swarm,
        "budget_pair",
        `成员 ${input.from} 与 ${input.to} 的连续互相 @ 已达上限 ${input.swarm.budget.pairPingPong}。`,
      );
      return yield* new SwarmFailure({
        code: "budget_exhausted",
        message: "双人互 @ 预算已耗尽。",
      });
    }
    return input.swarm;
  });

  const resetPairs: SwarmCircuitBreaker["Service"]["resetPairs"] = (input) =>
    Ref.update(pairs, (current) => {
      const keep = new Set(input.keep ?? []);
      const next = new Map<string, PairState>();
      for (const [key, value] of current) {
        const [swarmId, a, b] = key.split("::");
        if (swarmId !== input.swarmId) {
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

  const scheduleWake = Effect.fn("SwarmCircuitBreaker.scheduleWake")(function* (input: {
    readonly swarmId: SwarmId;
    readonly memberName: string;
  }) {
    const key = pendingKey(input.swarmId, input.memberName);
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
        return refundTurn(input.swarmId);
      }),
    );
    const reserve = Effect.gen(function* () {
      const swarm = yield* store.getSwarm(input.swarmId);
      if (swarm?.status !== "active")
        return yield* new SwarmFailure({ code: "swarm_halted", message: "Swarm 已暂停或结束。" });
      if (input.memberName === "coordinator") return;
      yield* reserveTurn({ swarm, memberName: input.memberName });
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
      Effect.catchTags({ SwarmFailure: () => Effect.void }),
      Effect.ensuring(Effect.sync(remove).pipe(Effect.andThen(release))),
      Effect.interruptible,
      Effect.forkIn(schedulingScope, { startImmediately: true }),
    );
    return "scheduled" as const;
  }, Effect.uninterruptible);

  const cancelWake: SwarmCircuitBreaker["Service"]["cancelWake"] = (input) =>
    cancel(pendingKey(input.swarmId, input.memberName));
  const hasPendingWake: SwarmCircuitBreaker["Service"]["hasPendingWake"] = (input) =>
    Effect.sync(() => pending.has(pendingKey(input.swarmId, input.memberName)));
  const pendingWakeCount = Effect.sync(() => pending.size);

  const emergencyStop = Effect.fn("SwarmCircuitBreaker.emergencyStop")(function* (input: {
    readonly swarmId: string;
    readonly reason: string;
  }) {
    const swarm = yield* store.getSwarm(input.swarmId as SwarmId);
    if (swarm === null) {
      return yield* new SwarmFailure({ code: "not_found", message: "Swarm 不存在。" });
    }
    const stopped = yield* halt(swarm, "emergency_stop", input.reason);
    const roster = yield* store.listMembers(swarm.id);
    for (const member of roster) {
      if (member.status !== "working" && member.status !== "pending") continue;
      if (member.childThreadId === null) continue;
      yield* threads
        .interruptThread({
          projectId: swarm.projectId,
          commandId: CommandId.make(`swarm-stop-${swarm.id}-${member.id}`),
          threadId: member.childThreadId,
          reason: input.reason,
        })
        .pipe(Effect.ignore);
    }
    yield* Ref.update(pairs, (current) => {
      const next = new Map<string, PairState>();
      for (const [key, value] of current) {
        if (!key.startsWith(`${swarm.id}::`)) next.set(key, value);
      }
      return next;
    });
    return stopped;
  });

  return SwarmCircuitBreaker.of({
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

export const layer = Layer.effect(SwarmCircuitBreaker, make);
