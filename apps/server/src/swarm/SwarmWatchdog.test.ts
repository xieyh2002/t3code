import { expect, it } from "@effect/vitest";
import {
  type OrchestrationV2DomainEvent,
  type SwarmMember,
  type SwarmMessage,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { PARENT, harness } from "./SwarmService.testkit.ts";
import * as SwarmService from "./SwarmService.ts";
import * as SwarmStore from "./SwarmStore.ts";
import * as SwarmWatchdog from "./SwarmWatchdog.ts";

const stallNotices = (messages: ReadonlyArray<SwarmMessage>) =>
  messages.filter(
    (message) => message.kind === "system" && message.body.includes("Coordinator 检查"),
  );

it.effect(
  "Watchdog 在阈值时提醒 Coordinator，2 倍阈值再提醒一次后停止，恢复后追加恢复消息且不耗轮次",
  () =>
    Effect.gen(function* () {
      const fixture = yield* harness;
      yield* Effect.gen(function* () {
        const service = yield* SwarmService.SwarmService;
        const store = yield* SwarmStore.SwarmStore;
        const watchdog = yield* SwarmWatchdog.SwarmWatchdog;
        const swarm = yield* service.init({
          caller: { kind: "thread", threadId: PARENT },
          title: "巡检",
        });
        const [member] = yield* service.addMembers({
          caller: { kind: "coordinator", swarmId: swarm.id },
          swarmId: swarm.id,
          members: [{ name: "docs", preset: "docs", task: "检查进度" }],
        });
        if (!member?.childThreadId) return yield* Effect.die("缺少成员线程");
        const childThreadId = member.childThreadId;
        const now = yield* DateTime.now;
        const working: SwarmMember = {
          ...member,
          status: "working",
          lastActiveAt: now,
        };
        yield* store.updateMember({
          memberId: member.id,
          status: "working",
          lastActiveAt: now,
        });
        fixture.registry.updateMember(working);
        const board = () => store.readMessages({ swarmId: swarm.id, afterSeq: 0 });

        yield* TestClock.adjust("9 minutes");
        yield* watchdog.checkOnce;
        expect(stallNotices(yield* board())).toHaveLength(0);

        yield* TestClock.adjust("1 minute");
        yield* watchdog.checkOnce;
        const first = stallNotices(yield* board());
        expect(first).toHaveLength(1);
        expect(first[0]).toMatchObject({
          sender: "system",
          mentions: ["coordinator"],
        });
        expect(first[0]?.body).toContain("成员 docs");
        expect((yield* store.getSwarm(swarm.id))?.totalTurnsUsed).toBe(0);

        yield* TestClock.adjust("10 minutes");
        yield* watchdog.checkOnce;
        expect(stallNotices(yield* board())).toHaveLength(2);

        yield* TestClock.adjust("20 minutes");
        yield* watchdog.checkOnce;
        expect(stallNotices(yield* board())).toHaveLength(2);
        expect((yield* store.getSwarm(swarm.id))?.totalTurnsUsed).toBe(0);

        yield* watchdog.handleEvent({
          type: "run.created",
          threadId: childThreadId,
        } as OrchestrationV2DomainEvent);
        const recovered = (yield* board()).filter(
          (message) => message.kind === "system" && message.body === "成员 docs 已恢复进展。",
        );
        expect(recovered).toHaveLength(1);
        yield* watchdog.checkOnce;
        expect(stallNotices(yield* board())).toHaveLength(2);

        yield* service.pause({ swarmId: swarm.id, reason: "user" });
        yield* TestClock.adjust("30 minutes");
        yield* watchdog.checkOnce;
        expect(stallNotices(yield* board())).toHaveLength(2);
      }).pipe(Effect.provide(fixture.layer));
    }),
);

it.effect("Watchdog 只在 Swarm active 时巡检，pending 超过 3 分钟未起跑也提醒", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* SwarmService.SwarmService;
      const store = yield* SwarmStore.SwarmStore;
      const watchdog = yield* SwarmWatchdog.SwarmWatchdog;
      const swarm = yield* service.init({
        caller: { kind: "thread", threadId: PARENT },
        title: "未起跑",
      });
      const [member] = yield* service.addMembers({
        caller: { kind: "coordinator", swarmId: swarm.id },
        swarmId: swarm.id,
        members: [{ name: "docs", preset: "docs", task: "等待启动" }],
      });
      if (!member) return yield* Effect.die("缺少成员");
      expect(member.lastActiveAt).toBeNull();
      yield* TestClock.adjust("3 minutes");
      yield* watchdog.checkOnce;
      expect(
        stallNotices(yield* store.readMessages({ swarmId: swarm.id, afterSeq: 0 })),
      ).toHaveLength(1);
      yield* service.pause({ swarmId: swarm.id, reason: "user" });
      yield* TestClock.adjust("5 minutes");
      yield* watchdog.checkOnce;
      expect(
        stallNotices(yield* store.readMessages({ swarmId: swarm.id, afterSeq: 0 })),
      ).toHaveLength(1);

      yield* service.resume(swarm.id);
      yield* watchdog.checkOnce;
      yield* TestClock.adjust("179 seconds");
      yield* watchdog.checkOnce;
      expect(
        stallNotices(yield* store.readMessages({ swarmId: swarm.id, afterSeq: 0 })),
      ).toHaveLength(1);
      yield* TestClock.adjust("1 second");
      yield* watchdog.checkOnce;
      const notices = stallNotices(yield* store.readMessages({ swarmId: swarm.id, afterSeq: 0 }));
      expect(notices).toHaveLength(2);
      expect(notices[0]?.body).toContain("未起跑");
      expect(notices[0]?.body).toContain("成员 docs");

      yield* watchdog.handleEvent({
        type: "thread.unsettled",
        threadId: member.childThreadId as ThreadId,
      } as OrchestrationV2DomainEvent);
      const afterRecovery = yield* store.readMessages({
        swarmId: swarm.id,
        afterSeq: 0,
      });
      expect(
        afterRecovery.some(
          (message) => message.kind === "system" && message.body === "成员 docs 已恢复进展。",
        ),
      ).toBe(true);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

const setup = Effect.gen(function* () {
  const service = yield* SwarmService.SwarmService;
  const store = yield* SwarmStore.SwarmStore;
  const watchdog = yield* SwarmWatchdog.SwarmWatchdog;
  const { id: swarmId } = yield* service.init({
    caller: { kind: "thread", threadId: PARENT },
    title: "巡检",
  });
  const caller = { kind: "coordinator" as const, swarmId };
  yield* TestClock.adjust("1 hour");
  const add = (names: string[]) =>
    service.addMembers({
      caller,
      swarmId,
      members: names.map((name) => ({ name, preset: "docs" as const, task: "等待启动" })),
    });
  const notices = store.readMessages({ swarmId, afterSeq: 0 }).pipe(Effect.map(stallNotices));
  return { service, store, watchdog, swarmId, caller, add, notices };
});

it.effect("老群新增成员按启动时间计时，后台每分钟巡检，关闭作用域后停止", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { watchdog, store, swarmId, add, notices } = yield* setup;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* watchdog.start();
          yield* TestClock.adjust("10 seconds");
          const [member] = yield* add(["docs"]);
          expect(member?.lastActiveAt).toBeNull();
          yield* TestClock.adjust("229 seconds");
          expect(yield* notices).toHaveLength(0);
          yield* TestClock.adjust("1 second");
          expect(yield* notices).toHaveLength(1);
          yield* TestClock.adjust("2 seconds");
          expect(yield* Ref.get(fixture.sent)).toMatchObject([
            { threadId: PARENT, text: expect.stringContaining("未起跑") },
          ]);
          expect((yield* store.getSwarm(swarmId))?.totalTurnsUsed).toBe(0);
        }),
      );
      yield* TestClock.adjust("10 minutes");
      expect(yield* notices).toHaveLength(1);
      expect(yield* Ref.get(fixture.sent)).toHaveLength(1);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("同群仅一名停滞成员占位，恢复或结束后由其他超时成员接替", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { service, caller, swarmId, watchdog, add, notices } = yield* setup;
      const members = yield* add(["one", "two", "three"]);
      yield* TestClock.adjust("3 minutes");
      yield* watchdog.checkOnce;
      const first = yield* notices;
      expect(first).toHaveLength(1);
      const owner = members.find((m) => first[0]?.memberId === m.id);
      if (!owner?.childThreadId) return yield* Effect.die("缺少停滞成员");
      yield* TestClock.adjust("3 minutes");
      yield* watchdog.checkOnce;
      expect((yield* notices).map((n) => n.memberId)).toEqual([owner.id, owner.id]);
      yield* watchdog.handleEvent({
        type: "run.created",
        threadId: owner.childThreadId,
      } as OrchestrationV2DomainEvent);
      yield* watchdog.checkOnce;

      const next = (yield* notices)[2];
      const replacement = members.find((m) => m.id === next?.memberId);
      if (!replacement) return yield* Effect.die("缺少接替成员");
      expect(replacement.id).not.toBe(owner.id);
      yield* service.killMember({ caller, swarmId, memberName: replacement.name });
      yield* watchdog.checkOnce;
      expect((yield* notices).map((n) => n.memberId)).toEqual([
        owner.id,
        owner.id,
        replacement.id,
        members.find((m) => m.id !== owner.id && m.id !== replacement.id)?.id,
      ]);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("写入提醒期间的新进度不会被旧巡检覆盖", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { watchdog, add, notices } = yield* setup;
      const [member] = yield* add(["docs"]);
      if (!member?.childThreadId) return yield* Effect.die("缺少线程");
      const events = yield* SwarmEvents.SwarmEvents;
      const entered = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      yield* events.observe((event) =>
        event.type === "message.appended" && event.message.body.includes("Coordinator 检查")
          ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(resume)))
          : Effect.void,
      );
      yield* TestClock.adjust("6 minutes");
      const patrol = yield* Effect.forkScoped(watchdog.checkOnce);
      yield* Deferred.await(entered);
      yield* watchdog.handleEvent({
        type: "run.created",
        threadId: member.childThreadId,
      } as OrchestrationV2DomainEvent);
      yield* Deferred.succeed(resume, undefined);
      yield* Fiber.join(patrol);
      yield* watchdog.checkOnce;
      expect(yield* notices).toHaveLength(1);
      yield* TestClock.adjust("3 minutes");
      yield* watchdog.checkOnce;
      expect((yield* notices)[1]?.body).toContain("3 分钟");
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("前一群提醒阻塞时暂停后一群，恢复后从恢复时刻重新计时", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { service, watchdog, swarmId, add, notices } = yield* setup;
      yield* add(["docs"]);
      const first = yield* service.init({
        caller: { kind: "thread", threadId: ThreadId.make("thread:first") },
        title: "先巡检",
      });
      yield* service.addMembers({
        caller: { kind: "coordinator", swarmId: first.id },
        swarmId: first.id,
        members: [{ name: "review", preset: "docs", task: "等待启动" }],
      });
      const events = yield* SwarmEvents.SwarmEvents;
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      yield* events.observe((event) =>
        event.type === "message.appended" &&
        event.message.swarmId === first.id &&
        event.message.body.includes("Coordinator 检查")
          ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
          : Effect.void,
      );
      yield* TestClock.adjust("3 minutes");
      const patrol = yield* Effect.forkScoped(watchdog.checkOnce);
      yield* Deferred.await(entered);
      yield* service.pause({ swarmId, reason: "user" });
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(patrol);
      expect(yield* notices).toHaveLength(0);
      yield* TestClock.adjust("30 minutes");
      yield* service.resume(swarmId);
      yield* TestClock.adjust("179 seconds");
      yield* watchdog.checkOnce;
      expect(yield* notices).toHaveLength(0);
      yield* TestClock.adjust("1 second");
      yield* watchdog.checkOnce;
      expect(yield* notices).toHaveLength(1);
    }).pipe(Effect.provide(fixture.layer));
  }),
);
