import {
  type OrchestrationV2DomainEvent,
  type SwarmMember,
  type SwarmId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Clock from "effect/Clock";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import * as SwarmCircuitBreaker from "./SwarmCircuitBreaker.ts";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as SwarmRegistry from "./SwarmRegistry.ts";
import * as SwarmStore from "./SwarmStore.ts";

const WATCHDOG_PATROL_INTERVAL = Duration.seconds(60);
const WATCHDOG_WORKING_STALE_MS = 10 * 60 * 1000;
const WATCHDOG_PENDING_STALE_MS = 3 * 60 * 1000;
const WATCHDOG_MAX_NOTIFICATIONS = 2;

interface MemberProgress {
  readonly swarmId: SwarmId;
  readonly lastProgressAt: number;
  readonly version: number;
}

const monitored = (member: SwarmMember) =>
  member.status === "pending" || member.status === "working";

export class SwarmWatchdog extends Context.Service<
  SwarmWatchdog,
  {
    readonly start: () => Effect.Effect<void, never, import("effect/Scope").Scope>;
    readonly handleEvent: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    readonly checkOnce: Effect.Effect<void>;
  }
>()("t3/swarm/SwarmWatchdog") {}

const make = Effect.gen(function* () {
  const store = yield* SwarmStore.SwarmStore;
  const registry = yield* SwarmRegistry.SwarmRegistry;
  const events = yield* SwarmEvents.SwarmEvents;
  const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;
  const orchestrator = yield* Orchestrator.OrchestratorV2;

  const progress = new Map<ThreadId, MemberProgress>();
  const stalledBySwarm = new Map<SwarmId, { threadId: ThreadId; notified: number }>();
  const swarmVersions = new Map<SwarmId, number>();
  const resumeTimes = new Map<SwarmId, number | null>();
  const patrol = yield* Semaphore.make(1);
  let version = 0;

  const forget = (threadId: ThreadId) => {
    const state = progress.get(threadId);
    progress.delete(threadId);
    if (state && stalledBySwarm.get(state.swarmId)?.threadId === threadId) {
      stalledBySwarm.delete(state.swarmId);
      return true;
    }
    return false;
  };

  const deactivate = (id: SwarmId, isPaused: boolean) => {
    if (isPaused) resumeTimes.set(id, null);
    else resumeTimes.delete(id);
    for (const [threadId, state] of progress) if (state.swarmId === id) forget(threadId);
  };

  const record = (threadId: ThreadId, swarmId: SwarmId, lastProgressAt: number) => {
    const state = { swarmId, lastProgressAt, version: ++version };
    progress.set(threadId, state);
    return state;
  };

  yield* events.observe(
    Effect.fnUntraced(function* (event) {
      if (event.type === "swarm.updated") {
        const id = event.swarm.id;
        swarmVersions.set(id, (swarmVersions.get(id) ?? 0) + 1);
        if (event.swarm.status !== "active")
          deactivate(event.swarm.id, event.swarm.status === "paused");
        else if (resumeTimes.get(event.swarm.id) === null)
          resumeTimes.set(event.swarm.id, yield* Clock.currentTimeMillis);
      }
      if (event.type !== "member.updated") return;
      const member = event.member;
      const id = member.childThreadId;
      if (id === null) return;
      if (!monitored(member) || registry.getSwarm(member.swarmId)?.status !== "active") {
        forget(id);
      } else if (!progress.has(id)) {
        record(id, member.swarmId, yield* Clock.currentTimeMillis);
      }
    }),
  );

  const notify = Effect.fn("SwarmWatchdog.notify")(function* (input: {
    readonly member: SwarmMember;
    readonly body: string;
  }) {
    yield* Effect.gen(function* () {
      const message = yield* store.appendMessage({
        swarmId: input.member.swarmId,
        sender: "system",
        memberId: input.member.id,
        mentions: ["coordinator"],
        body: input.body,
        kind: "system",
        autoMirrored: false,
      });
      yield* events.publish({ type: "message.appended", message });
      yield* breaker.scheduleWake({
        swarmId: input.member.swarmId,
        memberName: "coordinator",
      });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("swarm watchdog: 提醒 Coordinator 失败", { cause }),
      ),
    );
  });

  const handleEvent: SwarmWatchdog["Service"]["handleEvent"] = Effect.fn(
    "SwarmWatchdog.handleEvent",
  )(function* (event) {
    switch (event.type) {
      case "run.created":
      case "turn-item.updated":
      case "thread.settled":
      case "thread.unsettled": {
        const entry = registry.memberByThread(event.threadId);
        if (!entry || !monitored(entry.member) || entry.swarm.status !== "active") {
          forget(event.threadId);
          return;
        }
        const now = yield* Clock.currentTimeMillis;
        const recovered = forget(event.threadId);
        record(event.threadId, entry.swarm.id, now);
        if (recovered) {
          const message = yield* store.appendMessage({
            swarmId: entry.member.swarmId,
            sender: "system",
            memberId: entry.member.id,
            mentions: [],
            body: `成员 ${entry.member.name} 已恢复进展。`,
            kind: "system",
            autoMirrored: false,
          });
          yield* events.publish({ type: "message.appended", message });
          return;
        }
        return;
      }
      default:
        return;
    }
  });

  const checkOnce = Effect.fn("SwarmWatchdog.checkOnce")(function* () {
    const swarms = yield* store.listSwarms({});
    for (const { id } of swarms) {
      const swarmVersion = swarmVersions.get(id);
      const swarm = yield* store.getSwarm(id);
      if (swarmVersions.get(id) !== swarmVersion) continue;
      if (swarm?.status !== "active") {
        deactivate(id, swarm?.status === "paused");
        continue;
      }
      const stillActive = () =>
        swarmVersions.get(id) === swarmVersion && registry.getSwarm(id)?.status === "active";
      const roster = yield* store.listMembers(swarm.id);
      const now = yield* Clock.currentTimeMillis;
      if (!stillActive()) continue;
      const resumedAt = resumeTimes.get(swarm.id);
      resumeTimes.delete(swarm.id);
      for (const member of roster) {
        const threadId = member.childThreadId;
        if (threadId === null) continue;
        if (!monitored(member)) {
          forget(threadId);
        } else if (!progress.has(threadId)) {
          const initial =
            resumedAt !== undefined || member.lastActiveAt === null
              ? (resumedAt ?? now)
              : Math.min(now, DateTime.toEpochMillis(member.lastActiveAt));
          record(threadId, swarm.id, initial);
        }
      }
      for (const member of roster) {
        const threadId = member.childThreadId;
        if (threadId === null) continue;
        const state = progress.get(threadId);
        if (!state) continue;
        const slot = stalledBySwarm.get(swarm.id);
        if (slot && slot.threadId !== threadId) continue;
        const notified = slot?.notified ?? 0;
        const working = member.status === "working";
        const threshold = working ? WATCHDOG_WORKING_STALE_MS : WATCHDOG_PENDING_STALE_MS;
        if (
          notified >= WATCHDOG_MAX_NOTIFICATIONS ||
          now - state.lastProgressAt < threshold * (notified + 1)
        )
          continue;
        const reason = working
          ? notified === 0
            ? "已超过 10 分钟没有进展，可能停滞"
            : "持续无进展已超过 20 分钟，仍可能停滞"
          : notified === 0
            ? "已超过 3 分钟未起跑"
            : "仍未起跑已超过 6 分钟";
        if (!stillActive()) break;
        stalledBySwarm.set(swarm.id, { threadId, notified });
        yield* notify({ member, body: `成员 ${member.name} ${reason}，请 Coordinator 检查。` });
        if (stillActive() && progress.get(threadId)?.version === state.version) {
          stalledBySwarm.set(swarm.id, { threadId, notified: notified + 1 });
        }
        break;
      }
    }
  }, patrol.withPermits(1));

  const start: SwarmWatchdog["Service"]["start"] = Effect.fn("SwarmWatchdog.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        handleEvent(event).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("swarm watchdog: 事件处理失败", { cause }),
          ),
        ),
      ),
    );
    yield* forkParked(
      Effect.forever(
        Effect.sleep(WATCHDOG_PATROL_INTERVAL).pipe(
          Effect.andThen(
            checkOnce().pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("swarm watchdog: 巡检失败", { cause }),
              ),
            ),
          ),
        ),
      ),
    );
  });

  return SwarmWatchdog.of({
    start,
    handleEvent,
    checkOnce: checkOnce().pipe(
      Effect.catchCause((cause) => Effect.logWarning("swarm watchdog: 巡检失败", { cause })),
    ),
  });
});

export const layer = Layer.effect(SwarmWatchdog, make);
