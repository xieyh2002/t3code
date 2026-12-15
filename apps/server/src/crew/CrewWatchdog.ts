import {
  type OrchestrationV2DomainEvent,
  type CrewMember,
  type CrewId,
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
import * as CrewCircuitBreaker from "./CrewCircuitBreaker.ts";
import * as CrewEvents from "./CrewEvents.ts";
import * as CrewRegistry from "./CrewRegistry.ts";
import * as CrewStore from "./CrewStore.ts";

const WATCHDOG_PATROL_INTERVAL = Duration.seconds(60);
const WATCHDOG_WORKING_STALE_MS = 10 * 60 * 1000;
const WATCHDOG_PENDING_STALE_MS = 3 * 60 * 1000;
const WATCHDOG_MAX_NOTIFICATIONS = 2;

interface MemberProgress {
  readonly crewId: CrewId;
  readonly lastProgressAt: number;
  readonly version: number;
}

const monitored = (member: CrewMember) =>
  member.status === "pending" || member.status === "working";

export class CrewWatchdog extends Context.Service<
  CrewWatchdog,
  {
    readonly start: () => Effect.Effect<void, never, import("effect/Scope").Scope>;
    readonly handleEvent: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    readonly checkOnce: Effect.Effect<void>;
  }
>()("t3/crew/CrewWatchdog") {}

const make = Effect.gen(function* () {
  const store = yield* CrewStore.CrewStore;
  const registry = yield* CrewRegistry.CrewRegistry;
  const events = yield* CrewEvents.CrewEvents;
  const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
  const orchestrator = yield* Orchestrator.OrchestratorV2;

  const progress = new Map<ThreadId, MemberProgress>();
  const stalledByCrew = new Map<CrewId, { threadId: ThreadId; notified: number }>();
  const crewVersions = new Map<CrewId, number>();
  const resumeTimes = new Map<CrewId, number | null>();
  const patrol = yield* Semaphore.make(1);
  let version = 0;

  const forget = (threadId: ThreadId) => {
    const state = progress.get(threadId);
    progress.delete(threadId);
    if (state && stalledByCrew.get(state.crewId)?.threadId === threadId) {
      stalledByCrew.delete(state.crewId);
      return true;
    }
    return false;
  };

  const deactivate = (id: CrewId, isPaused: boolean) => {
    if (isPaused) resumeTimes.set(id, null);
    else resumeTimes.delete(id);
    for (const [threadId, state] of progress) if (state.crewId === id) forget(threadId);
  };

  const record = (threadId: ThreadId, crewId: CrewId, lastProgressAt: number) => {
    const state = { crewId, lastProgressAt, version: ++version };
    progress.set(threadId, state);
    return state;
  };

  yield* events.observe(
    Effect.fnUntraced(function* (event) {
      if (event.type === "crew.updated") {
        const id = event.crew.id;
        crewVersions.set(id, (crewVersions.get(id) ?? 0) + 1);
        if (event.crew.status !== "active")
          deactivate(event.crew.id, event.crew.status === "paused");
        else if (resumeTimes.get(event.crew.id) === null)
          resumeTimes.set(event.crew.id, yield* Clock.currentTimeMillis);
      }
      if (event.type !== "member.updated") return;
      const member = event.member;
      const id = member.childThreadId;
      if (id === null) return;
      if (!monitored(member) || registry.getCrew(member.crewId)?.status !== "active") {
        forget(id);
      } else if (!progress.has(id)) {
        record(id, member.crewId, yield* Clock.currentTimeMillis);
      }
    }),
  );

  const notify = Effect.fn("CrewWatchdog.notify")(function* (input: {
    readonly member: CrewMember;
    readonly body: string;
  }) {
    yield* Effect.gen(function* () {
      const message = yield* store.appendMessage({
        crewId: input.member.crewId,
        sender: "system",
        memberId: input.member.id,
        mentions: ["coordinator"],
        body: input.body,
        kind: "system",
        autoMirrored: false,
      });
      yield* events.publish({ type: "message.appended", message });
      yield* breaker.scheduleWake({
        crewId: input.member.crewId,
        memberName: "coordinator",
      });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("crew watchdog: 提醒 Coordinator 失败", { cause }),
      ),
    );
  });

  const handleEvent: CrewWatchdog["Service"]["handleEvent"] = Effect.fn("CrewWatchdog.handleEvent")(
    function* (event) {
      switch (event.type) {
        case "run.created":
        case "turn-item.updated":
        case "thread.settled":
        case "thread.unsettled": {
          const entry = registry.memberByThread(event.threadId);
          if (!entry || !monitored(entry.member) || entry.crew.status !== "active") {
            forget(event.threadId);
            return;
          }
          const now = yield* Clock.currentTimeMillis;
          const recovered = forget(event.threadId);
          record(event.threadId, entry.crew.id, now);
          if (recovered) {
            const message = yield* store.appendMessage({
              crewId: entry.member.crewId,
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
    },
  );

  const checkOnce = Effect.fn("CrewWatchdog.checkOnce")(function* () {
    const crews = yield* store.listCrews({});
    for (const { id } of crews) {
      const crewVersion = crewVersions.get(id);
      const crew = yield* store.getCrew(id);
      if (crewVersions.get(id) !== crewVersion) continue;
      if (crew?.status !== "active") {
        deactivate(id, crew?.status === "paused");
        continue;
      }
      const stillActive = () =>
        crewVersions.get(id) === crewVersion && registry.getCrew(id)?.status === "active";
      const roster = yield* store.listMembers(crew.id);
      const now = yield* Clock.currentTimeMillis;
      if (!stillActive()) continue;
      const resumedAt = resumeTimes.get(crew.id);
      resumeTimes.delete(crew.id);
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
          record(threadId, crew.id, initial);
        }
      }
      for (const member of roster) {
        const threadId = member.childThreadId;
        if (threadId === null) continue;
        const state = progress.get(threadId);
        if (!state) continue;
        const slot = stalledByCrew.get(crew.id);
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
        stalledByCrew.set(crew.id, { threadId, notified });
        yield* notify({ member, body: `成员 ${member.name} ${reason}，请 Coordinator 检查。` });
        if (stillActive() && progress.get(threadId)?.version === state.version) {
          stalledByCrew.set(crew.id, { threadId, notified: notified + 1 });
        }
        break;
      }
    }
  }, patrol.withPermits(1));

  const start: CrewWatchdog["Service"]["start"] = Effect.fn("CrewWatchdog.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        handleEvent(event).pipe(
          Effect.catchCause((cause) => Effect.logWarning("crew watchdog: 事件处理失败", { cause })),
        ),
      ),
    );
    yield* forkParked(
      Effect.forever(
        Effect.sleep(WATCHDOG_PATROL_INTERVAL).pipe(
          Effect.andThen(
            checkOnce().pipe(
              Effect.catchCause((cause) => Effect.logWarning("crew watchdog: 巡检失败", { cause })),
            ),
          ),
        ),
      ),
    );
  });

  return CrewWatchdog.of({
    start,
    handleEvent,
    checkOnce: checkOnce().pipe(
      Effect.catchCause((cause) => Effect.logWarning("crew watchdog: 巡检失败", { cause })),
    ),
  });
});

export const layer = Layer.effect(CrewWatchdog, make);
