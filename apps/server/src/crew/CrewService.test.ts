import { ServerSettingsService } from "../serverSettings.ts";
import { vi } from "vite-plus/test";
import * as CrewWakes from "./CrewWakes.ts";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  CREW_CLIENT_GUARDED_RPC_SCOPES,
  CREW_WS_REQUIRED_SCOPES,
  CREW_WS_METHODS,
  ProviderInstanceId,
  type MessageId,
  type OrchestrationV2DomainEvent,
  type CrewId,
  type CrewMember,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { failureOf } from "./testkit.ts";
import { harness, PARENT } from "./CrewService.testkit.ts";
import * as CrewEvents from "./CrewEvents.ts";
import * as CrewReactor from "./CrewReactor.ts";
import * as CrewCircuitBreaker from "./CrewCircuitBreaker.ts";
import * as CrewService from "./CrewService.ts";
import * as CrewStore from "./CrewStore.ts";
import * as wsHandlers from "./wsHandlers.ts";

const initCoordinator = (service: CrewService.CrewService["Service"], title = "Team") =>
  service.init({ caller: { kind: "thread", threadId: PARENT }, title });

const addTwoMembers = (service: CrewService.CrewService["Service"], crewId: CrewId) =>
  service.addMembers({
    caller: { kind: "coordinator", crewId },
    crewId,
    members: [
      { name: "front", preset: "frontend", task: "Build the page" },
      { name: "docs", preset: "docs", task: "Write the contract" },
    ],
  });

it.effect("a thread cannot init twice", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      yield* initCoordinator(service);
      const failure = yield* failureOf(initCoordinator(service));
      expect(failure.code).toBe("invalid_request");
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("addMembers launches each route in the right workspace and posts briefs", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      expect(members.map((member) => member.name)).toEqual(["front", "docs"]);

      const launches = yield* Ref.get(harnessValue.launches);
      expect(launches).toHaveLength(2);
      expect(launches.map((launch) => launch.crewParentThreadId)).toEqual([PARENT, PARENT]);
      expect(launches[0]?.workspaceStrategy).toMatchObject({
        type: "worktree",
        baseRef: "main",
        startFromOrigin: false,
      });
      expect(launches[1]?.workspaceStrategy).toEqual({ type: "root" });
      expect(launches[0]?.modelSelection).toMatchObject({
        instanceId: "codex",
        model: "gpt-6.2-sol",
      });
      expect(launches[1]?.modelSelection).toMatchObject({
        instanceId: "opencode",
        model: "magpie/workbuddy/glm-5.4",
      });
      expect(launches[0]?.delegatedFrom).toBeUndefined();
      expect(launches[0]?.createdBy).toBe("agent");
      expect(launches[0]?.creationSource).toBe("mcp");

      const messages = yield* store.readMessages({ crewId: crew.id, afterSeq: 0 });
      expect(messages.filter((message) => message.kind === "brief")).toHaveLength(2);
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("a member cannot add members, and an unjoined thread cannot post", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const member = members[0] as CrewMember;
      const failure = yield* failureOf(
        service.addMembers({
          caller: { kind: "member", crewId: crew.id, member },
          crewId: crew.id,
          members: [{ name: "extra", preset: "docs", task: "work" }],
        }),
      );
      expect(failure.code).toBe("not_coordinator");
      const outsider = yield* failureOf(
        service.post({
          caller: { kind: "thread", threadId: ThreadId.make("thread:outsider") },
          crewId: crew.id,
          body: "hello",
          mentions: [],
        }),
      );
      expect(outsider.code).toBe("not_member");
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("posting at a waiting member queues one wake and marks it working", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const pending = members[1] as CrewMember;
      yield* store.updateMember({ memberId: pending.id, status: "waiting" });
      harnessValue.registry.updateMember({ ...pending, status: "waiting" });

      yield* service.post({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        body: "Please finish",
        mentions: ["docs"],
      });
      yield* TestClock.adjust("2 seconds");
      yield* Effect.yieldNow;

      const sends = yield* Ref.get(harnessValue.sent);
      expect(sends).toHaveLength(1);
      expect(sends[0]?.mode).toBe("queue");
      expect(sends[0]?.threadId).toBe(pending.childThreadId);
      const roster = yield* store.listMembers(crew.id);
      expect(roster.find((member) => member.name === "docs")?.status).toBe("working");
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("a post without mentions wakes nobody", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const crew = yield* initCoordinator(service);
      yield* addTwoMembers(service, crew.id);
      yield* service.post({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        body: "Just a note",
        mentions: [],
      });
      yield* TestClock.adjust("2 seconds");
      yield* Effect.yieldNow;
      expect(yield* Ref.get(harnessValue.sent)).toHaveLength(0);
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("a member's readBoard advances its cursor", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const member = { ...(members[1] as CrewMember), status: "waiting" as const };
      yield* store.updateMember({ memberId: member.id, status: "waiting" });
      harnessValue.registry.updateMember(member);
      yield* service.post({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        body: "Read this",
        mentions: ["docs"],
      });
      const board = yield* service.readBoard({
        caller: { kind: "member", crewId: crew.id, member },
        crewId: crew.id,
      });
      const last = board.messages.at(-1);
      expect(last).toBeDefined();
      expect(yield* store.memberBoardCursor(member.id)).toBe(last?.seq);
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("members kill only themselves; worktree members need force to be killed", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const docs = { ...(members[1] as CrewMember), status: "waiting" as const };
      harnessValue.registry.updateMember(docs);

      const notMine = yield* failureOf(
        service.killMember({
          caller: { kind: "member", crewId: crew.id, member: docs },
          crewId: crew.id,
          memberName: "front",
        }),
      );
      expect(notMine.code).toBe("not_coordinator");

      const killedSelf = yield* service.killMember({
        caller: { kind: "member", crewId: crew.id, member: docs },
        crewId: crew.id,
        memberName: "docs",
      });
      expect(killedSelf.find((member) => member.name === "docs")?.status).toBe("killed");

      const unmerged = yield* failureOf(
        service.killMember({
          caller: { kind: "coordinator", crewId: crew.id },
          crewId: crew.id,
          memberName: "front",
        }),
      );
      expect(unmerged.code).toBe("member_unmerged");

      const forced = yield* service.killMember({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        memberName: "front",
        reason: "force",
      });
      expect(forced.find((member) => member.name === "front")?.status).toBe("killed");
      expect((yield* store.listMembers(crew.id)).filter((m) => m.status === "killed")).toHaveLength(
        2,
      );
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect(
  "a member's coordinator mention wakes the parent, while the coordinator's all does not",
  () =>
    Effect.gen(function* () {
      const harnessValue = yield* harness;
      yield* Effect.gen(function* () {
        const service = yield* CrewService.CrewService;
        const store = yield* CrewStore.CrewStore;
        const crew = yield* initCoordinator(service);
        const members = yield* addTwoMembers(service, crew.id);
        const docs = { ...(members[1] as CrewMember), status: "waiting" as const };
        yield* store.updateMember({ memberId: docs.id, status: "waiting" });
        harnessValue.registry.updateMember(docs);

        const explicit = yield* service.post({
          caller: { kind: "member", crewId: crew.id, member: docs },
          crewId: crew.id,
          body: "Coordinator, please review",
          mentions: ["coordinator"],
        });
        const receipt = { memberName: "coordinator", delivery: "queued" };
        expect(explicit.wakes).toEqual([receipt]);
        for (const body of ["补充一", "补充二"])
          yield* service.post({
            caller: { kind: "member", crewId: crew.id, member: docs },
            crewId: crew.id,
            body,
            mentions: ["coordinator"],
          });
        expect(yield* Ref.get(harnessValue.notices)).toHaveLength(0);
        yield* TestClock.adjust("2 seconds");
        expect((yield* store.getCrew(crew.id))?.totalTurnsUsed).toBe(0);
        expect(yield* store.coordinatorCursor(crew.id)).toBe(
          yield* store.latestMessageSeq(crew.id),
        );
        const afterMember = yield* Ref.get(harnessValue.notices);
        expect(afterMember.filter((send) => send.threadId === PARENT)).toHaveLength(1);
        for (const text of ["Coordinator, please review", "补充一", "补充二"])
          expect(afterMember[0]?.text).toContain(text);
        expect(afterMember[0]).toMatchObject({
          dispatchMode: { type: "queue_after_active" },
          createdBy: "agent",
          creationSource: "server",
          notification: { source: { kind: "system", crewBoard: true }, outcome: "updated" },
        });
        expect(yield* Ref.get(harnessValue.sent)).toHaveLength(0);

        const broadcast = yield* service.post({
          caller: { kind: "coordinator", crewId: crew.id },
          crewId: crew.id,
          body: "Everyone, continue",
          mentions: ["all"],
        });
        yield* TestClock.adjust("2 seconds");
        yield* Effect.yieldNow;
        const afterCoordinator = yield* Ref.get(harnessValue.notices);
        expect(afterCoordinator.filter((send) => send.threadId === PARENT)).toHaveLength(1);
        expect(broadcast.wakes.map((item) => item.memberName)).toEqual(["front", "docs"]);
        const memberBroadcast = yield* service.post({
          caller: { kind: "member", crewId: crew.id, member: docs },
          crewId: crew.id,
          body: "全员确认",
          mentions: ["all"],
        });
        expect(memberBroadcast.wakes).toEqual([
          { memberName: "front", delivery: "queued" },
          receipt,
        ]);
        yield* TestClock.adjust("2 seconds");
        expect(
          (yield* Ref.get(harnessValue.notices)).filter((send) => send.threadId === PARENT),
        ).toHaveLength(2);
      }).pipe(Effect.provide(harnessValue.layer));
    }),
);

it.effect("a debounced wake reserves one turn even when the member is mentioned twice", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const docs = { ...(members[1] as CrewMember), status: "waiting" as const };
      yield* store.updateMember({ memberId: docs.id, status: "waiting" });
      harnessValue.registry.updateMember(docs);
      yield* service.post({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        body: "one",
        mentions: ["docs"],
      });
      const afterFirst = yield* store.getCrew(crew.id);
      yield* service.post({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        body: "two",
        mentions: ["docs", "docs"],
      });
      const afterSecond = yield* store.getCrew(crew.id);
      expect(afterFirst?.totalTurnsUsed).toBe(1);
      expect(afterSecond?.totalTurnsUsed).toBe(1);
      yield* TestClock.adjust("2 seconds");
      yield* Effect.yieldNow;
      expect((yield* Ref.get(harnessValue.sent)).length).toBe(1);
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("a wake delivery reads past fifty unread messages", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const docs = { ...(members[1] as CrewMember), status: "waiting" as const };
      yield* store.updateMember({ memberId: docs.id, status: "waiting" });
      harnessValue.registry.updateMember(docs);
      yield* service.post({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        mentions: ["docs"],
        body: "开始",
      });
      for (let index = 0; index < 210; index++) {
        yield* store.appendMessage({
          crewId: crew.id,
          sender: "coordinator",
          memberId: null,
          mentions: ["docs"],
          body: `note ${index}`,
          kind: "chat",
          autoMirrored: false,
        });
      }
      yield* service.post({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        body: "wake",
        mentions: ["docs"],
      });
      yield* TestClock.adjust("2 seconds");
      yield* Effect.yieldNow;
      const sends = yield* Ref.get(harnessValue.sent);
      expect(sends).toHaveLength(1);
      expect(sends[0]?.text).toContain("212 条");
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("a failed send leaves the delivered cursor and status alone", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const docs = { ...(members[1] as CrewMember), status: "waiting" as const };
      yield* store.updateMember({ memberId: docs.id, status: "waiting" });
      harnessValue.registry.updateMember(docs);
      yield* Ref.set(harnessValue.failSends, true);
      yield* service.post({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        body: "please",
        mentions: ["docs"],
      });
      yield* TestClock.adjust("2 seconds");
      yield* Effect.yieldNow;
      expect(yield* store.memberLastDelivered(docs.id)).toBe(0);
      expect((yield* store.getCrew(crew.id))?.totalTurnsUsed).toBe(0);
      expect(harnessValue.registry.takeAwaiting(docs.childThreadId as ThreadId)).toBe(false);
      const roster = yield* store.listMembers(crew.id);
      expect(roster.find((member) => member.name === "docs")?.status).toBe("waiting");
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("an invalid budget is a business failure, not a defect", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const failure = yield* failureOf(
        service.init({
          caller: { kind: "thread", threadId: PARENT },
          title: "Bad",
          budget: { maxTurns: 0 },
        }),
      );
      expect(failure.code).toBe("invalid_request");
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("killing a member removes it from the registry", () =>
  Effect.gen(function* () {
    const harnessValue = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const docs = members[1] as CrewMember;
      yield* service.killMember({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        memberName: docs.name,
      });
      const duplicate = yield* failureOf(
        service.addMembers({
          caller: { kind: "coordinator", crewId: crew.id },
          crewId: crew.id,
          members: [{ name: docs.name, preset: "docs", task: "复用花名" }],
        }),
      );
      expect(duplicate.code).toBe("name_taken");
      expect(yield* Ref.get(harnessValue.launches)).toHaveLength(2);
      expect(
        docs.childThreadId === null
          ? true
          : harnessValue.registry.isParticipant(docs.childThreadId),
      ).toBe(false);
    }).pipe(Effect.provide(harnessValue.layer));
  }),
);

it.effect("订阅只接收指定群组的事件，读取完成后关闭", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const a = yield* initCoordinator(service);
      const b = yield* service.init({
        caller: { kind: "thread", threadId: ThreadId.make("thread:other") },
        title: "B",
      });
      const bus = yield* CrewEvents.CrewEvents;
      const subscribe = Effect.fn("订阅测试群组")(function* (id: CrewId) {
        const ready = yield* Deferred.make<void>();
        const fiber = yield* service.subscribe(id).pipe(
          Stream.tap((event) =>
            event.type === "snapshot" ? Deferred.succeed(ready, undefined) : Effect.void,
          ),
          Stream.take(3),
          Stream.runCollect,
          Effect.forkScoped,
        );
        yield* Deferred.await(ready);
        return { id, fiber };
      });
      const subscriptions = [yield* subscribe(a.id), yield* subscribe(b.id)];
      expect(yield* bus.subscriberCount).toBe(2);
      for (const crewId of [b.id, a.id, b.id, a.id]) {
        yield* service.updateOverview({ caller: { kind: "user" }, crewId, goalMarkdown: crewId });
      }
      for (const { id, fiber } of subscriptions) {
        expect(yield* Fiber.join(fiber)).toMatchObject([
          { type: "snapshot", snapshot: { crew: { id } } },
          { type: "overview.updated", crewId: id },
          { type: "overview.updated", crewId: id },
        ]);
      }
      expect(yield* bus.subscriberCount).toBe(0);
    }).pipe(Effect.provide(fixture.layer), Effect.scoped);
  }),
);

it.effect("crew.add 要求操作权限，返回新增成员并保留配额错误", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const crew = yield* service.init({
        caller: { kind: "thread", threadId: PARENT },
        title: "测试",
        budget: { maxMembers: 1 },
      });
      const method = CREW_WS_METHODS.add;
      expect(CREW_CLIENT_GUARDED_RPC_SCOPES[method]).toBe(AuthOrchestrationOperateScope);
      expect(CREW_WS_REQUIRED_SCOPES[method]).toBe(AuthOrchestrationOperateScope);
      const add = (yield* wsHandlers.make)[method];
      const input = {
        crewId: crew.id,
        members: [{ name: "docs", preset: "docs", workspace: "inherit", task: "编写文档" }],
      } as const;
      const added = yield* add(input);
      expect(added).toMatchObject({ members: [{ name: "docs", crewId: crew.id }] });
      const member = added.members[0];
      if (!member) return yield* Effect.die("缺少新增成员");
      expect(
        (yield* failureOf(
          service.addMembers({ ...input, caller: { kind: "member", crewId: crew.id, member } }),
        )).code,
      ).toBe("not_coordinator");
      expect(yield* Effect.flip(add(input))).toMatchObject({
        _tag: "CrewFailure",
        code: "invalid_request",
        message: "成员数超过上限 1。",
      });
      expect(yield* Ref.get(fixture.launches)).toHaveLength(1);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("并发新增争抢最后一个名额只创建一个线程", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const { id: crewId } = yield* service.init({
        caller: { kind: "thread", threadId: PARENT },
        title: "配额",
        budget: { maxMembers: 1 },
      });
      const results = yield* Effect.forEach(
        ["alpha", "beta"],
        (name) =>
          service
            .addMembers({
              caller: { kind: "coordinator", crewId },
              crewId,
              members: [{ name, preset: "docs", task: "测试" }],
            })
            .pipe(Effect.match({ onSuccess: () => "成功", onFailure: (error) => error._tag })),
        { concurrency: "unbounded" },
      );
      expect(results.sort()).toEqual(["CrewFailure", "成功"]);
      expect(yield* Ref.get(fixture.launches)).toHaveLength(1);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("协调者投递失败保留游标，暂停和急停均取消待发广播，急停覆盖暂停原因", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
      const { id: crewId } = yield* initCoordinator(service);
      const [member] = yield* service.addMembers({
        caller: { kind: "coordinator", crewId },
        crewId,
        members: [{ name: "docs", preset: "docs", task: "测试" }],
      });
      if (!member) return yield* Effect.die("缺少成员");
      const post = service.post({
        caller: { kind: "member", crewId, member },
        crewId,
        body: "广播",
        mentions: ["all"],
      });
      yield* Ref.set(fixture.failDispatch, true);
      yield* post;
      expect(yield* breaker.pendingWakeCount).toBe(1);
      yield* TestClock.adjust("2 seconds");
      expect(yield* store.coordinatorCursor(crewId)).toBe(0);
      yield* Ref.set(fixture.failDispatch, false);
      yield* post;
      yield* service.pause({ crewId, reason: "user" });
      expect(yield* breaker.pendingWakeCount).toBe(0);
      const bus = yield* CrewEvents.CrewEvents;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* bus.subscribe(crewId);
          expect((yield* service.emergencyStop(crewId)).haltedReason).toBe("emergency_stop");
          expect(yield* updates.pipe(Stream.take(2), Stream.runCollect)).toMatchObject([
            { type: "message.appended", message: { kind: "system" } },
            { type: "crew.updated", crew: { haltedReason: "emergency_stop" } },
          ]);
        }),
      );
      yield* service.resume(crewId);
      yield* post;
      yield* service.emergencyStop(crewId);
      expect(yield* breaker.pendingWakeCount).toBe(0);
      yield* TestClock.adjust("2 seconds");
      expect(
        (yield* Ref.get(fixture.notices)).filter((item) => item.text.includes("广播")),
      ).toHaveLength(0);
      expect(yield* store.coordinatorCursor(crewId)).toBe(0);
      yield* service.resume(crewId);
      const retry = yield* post;
      yield* TestClock.adjust("2 seconds");
      const broadcasts = (yield* Ref.get(fixture.notices)).filter((item) =>
        item.text.includes("广播"),
      );
      expect(broadcasts).toHaveLength(1);
      expect(broadcasts[0]?.text.match(/广播/g)).toHaveLength(4);
      expect(yield* store.coordinatorCursor(crewId)).toBe(retry.message.seq);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

const withMember = Effect.gen(function* () {
  const service = yield* CrewService.CrewService;
  const reactor = yield* CrewReactor.CrewReactor;
  const store = yield* CrewStore.CrewStore;
  const { id: crewId } = yield* initCoordinator(service);
  const caller = { kind: "coordinator" as const, crewId };
  const [member] = yield* service.addMembers({
    caller,
    crewId,
    members: [{ name: "docs", preset: "docs", task: "测试" }],
  });
  if (!member?.childThreadId) return yield* Effect.die("缺少成员线程");
  const event = (type: "run.created" | "thread.settled") =>
    reactor.handleEvent({ type, threadId: member.childThreadId } as OrchestrationV2DomainEvent);
  const post = service.post({ caller, crewId, body: "继续", mentions: ["docs"] });
  const counts = Effect.gen(function* () {
    return [
      (yield* store.getCrew(crewId))?.totalTurnsUsed,
      (yield* store.listMembers(crewId))[0]?.turnsUsed,
    ];
  });
  return {
    service,
    reactor,
    store,
    crewId,
    member,
    post,
    counts,
    runFor: (userMessageId: MessageId) =>
      reactor.handleEvent({
        type: "run.created",
        threadId: member.childThreadId,
        payload: { userMessageId },
      } as OrchestrationV2DomainEvent),
    created: event("run.created"),
    settled: event("thread.settled"),
  };
});

it.effect("并发提及已停止成员只投递一次，投递中追加提及补排，两个排队轮次分别计费", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { store, member, post, counts, runFor } = yield* withMember;
      yield* store.updateMember({ memberId: member.id, status: "stopped" });
      yield* Ref.set(fixture.duringSend, post.pipe(Effect.orDie, Effect.asVoid));
      yield* Effect.all([post, post, post], { concurrency: "unbounded" });
      expect(yield* counts).toEqual([1, 0]);
      yield* TestClock.adjust("2 seconds");
      expect(yield* Ref.get(fixture.sent)).toHaveLength(1);
      expect((yield* Ref.get(fixture.sent))[0]?.text).toContain("3 条");
      yield* TestClock.adjust("2 seconds");
      expect(yield* Ref.get(fixture.sent)).toHaveLength(2);
      expect((yield* Ref.get(fixture.sent))[1]?.text).toContain("1 条");
      const [first, second] = yield* Ref.get(fixture.sent);
      if (!first || !second) return yield* Effect.die("缺少排队唤醒");
      yield* runFor(second.messageId);
      expect(fixture.registry.wakeSeq(second.threadId)).toBe(5);
      expect(yield* counts).toEqual([2, 1]);
      yield* runFor(first.messageId);
      expect(fixture.registry.wakeSeq(first.threadId)).toBe(4);
      expect(yield* counts).toEqual([2, 2]);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect.each([false, true])(
  "发送中和返回后各计费一次，首轮发帖不抑制次轮镜像（重启 %s）",
  (restart) =>
    Effect.gen(function* () {
      const fixture = yield* harness;
      yield* Effect.gen(function* () {
        const { service, reactor, store, crewId, member, post, counts, created, settled } =
          yield* withMember;
        yield* Ref.set(fixture.duringSend, created);
        yield* post;
        yield* TestClock.adjust("2 seconds");
        expect(yield* counts).toEqual([1, 1]);
        yield* service.post({
          caller: { kind: "member", crewId, member },
          crewId,
          body: "首轮已发帖",
          mentions: [],
        });
        yield* settled;
        const mirrors = store
          .readMessages({ crewId, afterSeq: 0 })
          .pipe(Effect.map((messages) => messages.filter((message) => message.autoMirrored)));
        expect(yield* mirrors).toHaveLength(0);
        yield* post;
        yield* TestClock.adjust("2 seconds");
        yield* created;
        expect(yield* counts).toEqual([2, 2]);
        if (restart) {
          fixture.registry.clear();
          yield* reactor.reconcileOnStartup;
        }
        yield* settled;
        expect(yield* mirrors).toMatchObject([
          { body: "第二轮普通回复", autoMirrored: true, mentions: [] },
        ]);
      }).pipe(Effect.provide(fixture.layer));
    }),
);

it.effect("后一次投递失败只退还自己的预留，先前排队的运行仍只计费一次", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { post, counts, runFor } = yield* withMember;
      yield* post;
      yield* TestClock.adjust("2 seconds");
      const [first] = yield* Ref.get(fixture.sent);
      if (!first) return yield* Effect.die("缺少首轮投递");
      yield* Ref.set(fixture.failSends, true);
      yield* post;
      yield* TestClock.adjust("2 seconds");
      expect(yield* counts).toEqual([1, 0]);
      yield* runFor(first.messageId);
      expect(yield* counts).toEqual([1, 1]);
      expect(fixture.registry.takeAwaiting(first.threadId)).toBe(false);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect.each(["直接", "防抖"])("%s唤醒在运行创建后返回失败仍保留已消费轮次", (path) =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { service, crewId, post, counts, created } = yield* withMember;
      yield* Ref.set(fixture.failSends, true);
      const direct = service.wake({ crewId, memberName: "docs", mode: "steer" });
      if (path === "直接") {
        expect((yield* failureOf(direct)).code).toBe("member_busy");
        expect(yield* counts).toEqual([0, 0]);
      }
      yield* Ref.set(fixture.duringSend, created);
      if (path === "直接") {
        expect((yield* failureOf(direct)).code).toBe("member_busy");
      } else {
        yield* post;
        yield* TestClock.adjust("2 seconds");
      }
      expect(yield* counts).toEqual([1, 1]);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("仅剩一轮时定向 steer 落盘并立即投递一次，不遗留防抖任务", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
      const { id: crewId } = yield* service.init({
        caller: { kind: "thread", threadId: PARENT },
        title: "测试",
        budget: { maxTurns: 1 },
      });
      const members = yield* addTwoMembers(service, crewId);
      const member = members[1] as CrewMember;
      yield* store.updateMember({ memberId: member.id, status: "waiting" });
      const dispatch = (yield* wsHandlers.make)[CREW_WS_METHODS.dispatch];
      const target = { crewId, memberName: "docs" };
      const { message } = yield* dispatch({ ...target, text: "立即处理", mode: "steer" });
      expect(yield* store.readMessages({ crewId, afterSeq: message.seq - 1 })).toEqual([message]);
      expect(yield* breaker.hasPendingWake(target)).toBe(false);
      expect(yield* Ref.get(fixture.sent)).toMatchObject([
        { threadId: member.childThreadId, mode: "steer" },
      ]);
      yield* TestClock.adjust("2 seconds");
      expect(yield* Ref.get(fixture.sent)).toHaveLength(1);
      expect(yield* store.getCrew(crewId)).toMatchObject({ status: "active", totalTurnsUsed: 1 });
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect(
  "时间线写入拒绝绝对路径、上跳段、非图片截图、超长说明与已结束成员，超 50 条保留最后 50 条",
  () =>
    Effect.gen(function* () {
      const fixture = yield* harness;
      yield* Effect.gen(function* () {
        const service = yield* CrewService.CrewService;
        const store = yield* CrewStore.CrewStore;
        const crew = yield* initCoordinator(service);
        const members = yield* addTwoMembers(service, crew.id);
        const docs = members[1] as CrewMember;
        const caller = { kind: "coordinator" as const, crewId: crew.id };
        const at = DateTime.makeUnsafe("2026-12-14T10:00:00.000Z");
        const reject = (entries: ReadonlyArray<Record<string, unknown>>) =>
          failureOf(
            service.updateOverview({
              caller,
              crewId: crew.id,
              timeline: entries.map((entry) => ({ at, ...entry })) as never,
            }),
          );
        for (const entry of [
          { kind: "screenshot", path: "/etc/passwd.png" },
          { kind: "artifact", path: "../secret.txt" },
          { kind: "artifact", path: "C:\\temp\\a.txt" },
          { kind: "artifact", path: "a/\u0000b.txt" },
          { kind: "screenshot", path: "notes/a.txt" },
          { kind: "note", path: "notes.md" },
          { kind: "artifact", path: "ok.txt", caption: "长".repeat(501) },
          { kind: "artifact", path: "x".repeat(1025) },
        ]) {
          expect((yield* reject([entry])).code).toBe("invalid_request");
        }
        expect((yield* reject([{ kind: "note", path: "", memberName: "ghost" }])).code).toBe(
          "not_found",
        );
        yield* service.killMember({ caller, crewId: crew.id, memberName: docs.name });
        expect((yield* reject([{ kind: "note", path: "", memberName: docs.name }])).code).toBe(
          "not_found",
        );

        const accepted = yield* service.updateOverview({
          caller,
          crewId: crew.id,
          timeline: [
            { at, kind: "screenshot", path: "shots/a.png", memberName: "front" },
            { at, kind: "artifact", path: "docs/report.html", caption: "报告" },
            { at, kind: "note", path: "", caption: "备注" },
          ],
        });
        expect(accepted.timeline.map((entry) => entry.kind)).toEqual([
          "screenshot",
          "artifact",
          "note",
        ]);
        expect(accepted.timeline[0]?.memberName).toBe("front");

        const many = Array.from({ length: 55 }, (_, index) => ({
          at,
          kind: "artifact" as const,
          path: `file-${index}.txt`,
        }));
        const truncated = yield* service.updateOverview({
          caller,
          crewId: crew.id,
          timeline: many,
        });
        expect(truncated.timeline).toHaveLength(50);
        expect(truncated.timeline[0]?.path).toBe("file-5.txt");
        expect(truncated.timeline.at(-1)?.path).toBe("file-54.txt");
        expect((yield* store.getOverview(crew.id))?.timeline).toHaveLength(50);
      }).pipe(Effect.provide(fixture.layer));
    }),
);

it.effect("model 仅 Coordinator 可切，允许与主会话同模型，且忙碌时不派发不记账", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const front = members[0] as CrewMember;
      const docs = members[1] as CrewMember;
      const caller = { kind: "coordinator" as const, crewId: crew.id };
      const opencodeTarget = (model: string) =>
        ({
          role: "design",
          providerInstanceId: "opencode",
          model,
          options: [{ id: "variant", value: "high" }],
        }) as const;

      expect(
        (yield* failureOf(
          service.switchModel({
            caller: { kind: "member", crewId: crew.id, member: docs },
            crewId: crew.id,
            memberName: "docs",
            target: opencodeTarget("magpie/group/deepseek-v4.1-flash") as never,
          }),
        )).code,
      ).toBe("not_coordinator");
      expect(
        (yield* failureOf(
          service.switchModel({
            caller: { kind: "thread", threadId: ThreadId.make("thread:outsider") },
            crewId: crew.id,
            memberName: "docs",
            target: opencodeTarget("magpie/group/deepseek-v4.1-flash") as never,
          }),
        )).code,
      ).toBe("not_member");

      yield* store.updateMember({ memberId: front.id, status: "working" });
      const busy = yield* failureOf(
        service.switchModel({
          caller,
          crewId: crew.id,
          memberName: "front",
          target: {
            role: "design",
            providerInstanceId: "codex",
            model: "gpt-6.3-astra",
            options: [{ id: "reasoningEffort", value: "low" }],
          } as never,
        }),
      );
      expect(busy.code).toBe("member_busy");
      expect(yield* Ref.get(fixture.dispatched)).toHaveLength(0);
      expect(
        (yield* store.listMembers(crew.id)).find((member) => member.name === "front")?.model,
      ).toBe("gpt-6.2-sol");

      yield* store.updateMember({ memberId: docs.id, status: "waiting" });
      fixture.registry.updateMember({ ...docs, status: "waiting" });
      yield* Ref.set(fixture.coordinatorModel, {
        instanceId: "codex" as never,
        model: "gpt-6.3-astra",
      });
      const sameAsCoordinator = yield* service.switchModel({
        caller,
        crewId: crew.id,
        memberName: "docs",
        target: {
          role: "design",
          providerInstanceId: "codex",
          model: "gpt-6.3-astra",
          options: [{ id: "reasoningEffort", value: "medium" }],
        } as never,
      });
      expect(sameAsCoordinator.model).toBe("gpt-6.3-astra");
      expect(yield* Ref.get(fixture.dispatched)).toHaveLength(1);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("model 热切换派发官方命令并记账，保持状态不变；派发失败不落库", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const docs = members[1] as CrewMember;
      const caller = { kind: "coordinator" as const, crewId: crew.id };
      yield* store.updateMember({ memberId: docs.id, status: "waiting" });
      fixture.registry.updateMember({ ...docs, status: "waiting" });

      const sameProvider = yield* service.switchModel({
        caller,
        crewId: crew.id,
        memberName: "docs",
        target: {
          role: "implementation",
          providerInstanceId: "opencode",
          model: "magpie/group/deepseek-v4.1-flash",
          options: [{ id: "variant", value: "high" }],
        } as never,
      });
      expect(sameProvider).toMatchObject({
        providerInstanceId: "opencode",
        model: "magpie/group/deepseek-v4.1-flash",
        options: [{ id: "variant", value: "high" }],
        status: "waiting",
      });
      expect(yield* Ref.get(fixture.dispatched)).toMatchObject([
        { type: "thread.model-selection.set", threadId: docs.childThreadId },
      ]);

      const crossProvider = yield* service.switchModel({
        caller,
        crewId: crew.id,
        memberName: "docs",
        target: {
          role: "design",
          providerInstanceId: "codex",
          model: "gpt-6.3-astra",
          options: [{ id: "reasoningEffort", value: "low" }],
        } as never,
      });
      expect(crossProvider).toMatchObject({
        providerInstanceId: "codex",
        model: "gpt-6.3-astra",
        status: "waiting",
      });
      expect(crossProvider.options).toEqual([{ id: "reasoningEffort", value: "low" }]);
      expect(yield* Ref.get(fixture.dispatched)).toMatchObject([
        { type: "thread.model-selection.set" },
        { type: "provider.switch" },
      ]);

      const sameModel = yield* failureOf(
        service.switchModel({
          caller,
          crewId: crew.id,
          memberName: "docs",
          target: {
            role: "design",
            providerInstanceId: "codex",
            model: "gpt-6.3-astra",
            options: [...crossProvider.options].reverse(),
          } as never,
        }),
      );
      expect(sameModel.code).toBe("invalid_request");
      expect(yield* Ref.get(fixture.dispatched)).toHaveLength(2);

      const beforeFailureMessages = yield* store.readMessages({
        crewId: crew.id,
        afterSeq: 0,
      });
      yield* Ref.set(fixture.failDispatch, true);
      const failed = yield* failureOf(
        service.switchModel({
          caller,
          crewId: crew.id,
          memberName: "docs",
          target: {
            role: "design",
            providerInstanceId: "opencode",
            model: "magpie/workbuddy/minimax-m4",
            options: [{ id: "variant", value: "high" }],
          } as never,
        }),
      );
      expect(failed.code).toBe("invalid_request");
      expect(failed.message).toContain("切换成员 docs 的模型失败");
      const afterFailure = yield* store.listMembers(crew.id);
      expect(afterFailure.find((member) => member.name === "docs")).toMatchObject({
        providerInstanceId: "codex",
        model: "gpt-6.3-astra",
        status: "waiting",
      });
      const afterFailureMessages = yield* store.readMessages({
        crewId: crew.id,
        afterSeq: 0,
      });
      expect(afterFailureMessages).toHaveLength(beforeFailureMessages.length);

      const modelMessages = afterFailureMessages.filter(
        (message) => message.kind === "system" && message.body.includes("的模型由"),
      );
      expect(modelMessages.map((message) => message.body)).toEqual([
        "成员 docs 的模型由 opencode/magpie/workbuddy/glm-5.4 切换为 opencode/magpie/group/deepseek-v4.1-flash。",
        "成员 docs 的模型由 opencode/magpie/group/deepseek-v4.1-flash 切换为 codex/gpt-6.3-astra。",
      ]);
      expect(fixture.registry.resolve(docs.childThreadId as ThreadId)).toMatchObject({
        kind: "member",
        member: { model: "gpt-6.3-astra" },
      });
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("合流闸门：第二个成员被拒，abort 后可再 begin，已合流成员免 force 结束", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const members = yield* service.addMembers({
        caller: { kind: "coordinator", crewId: crew.id },
        crewId: crew.id,
        members: [
          { name: "front", preset: "frontend", task: "前端" },
          { name: "back", preset: "backend", task: "后端" },
          { name: "docs", preset: "docs", task: "文档" },
        ],
      });
      const front = members[0] as CrewMember;
      const caller = { kind: "coordinator" as const, crewId: crew.id };

      const started = yield* service.mergeControl({
        caller,
        crewId: crew.id,
        memberName: "front",
        action: "begin",
      });
      const merging = started.find((member) => member.name === "front");
      expect(merging).toBeDefined();
      expect(merging?.mergeStartedAt).toBeTruthy();
      const second = yield* failureOf(
        service.mergeControl({
          caller,
          crewId: crew.id,
          memberName: "back",
          action: "begin",
        }),
      );
      expect(second.code).toBe("member_busy");

      const aborted = yield* service.mergeControl({
        caller,
        crewId: crew.id,
        memberName: "front",
        action: "abort",
      });
      expect(aborted.find((member) => member.name === "front")?.mergeStartedAt).toBeNull();
      yield* service.mergeControl({
        caller,
        crewId: crew.id,
        memberName: "back",
        action: "begin",
      });
      const finished = yield* service.mergeControl({
        caller,
        crewId: crew.id,
        memberName: "back",
        action: "done",
      });
      expect(finished.find((member) => member.name === "back")).toMatchObject({
        mergeStartedAt: null,
      });
      const merged = finished.find((member) => member.name === "back");
      expect(merged).toBeDefined();
      expect(merged?.mergedAt).toBeTruthy();

      const notMerging = yield* failureOf(
        service.mergeControl({
          caller,
          crewId: crew.id,
          memberName: "front",
          action: "done",
        }),
      );
      expect(notMerging.code).toBe("invalid_request");

      const killedMerged = yield* service.killMember({
        caller,
        crewId: crew.id,
        memberName: "back",
      });
      expect(killedMerged.find((member) => member.name === "back")?.status).toBe("killed");

      const unmerged = yield* failureOf(
        service.killMember({ caller, crewId: crew.id, memberName: "front" }),
      );
      expect(unmerged.code).toBe("member_unmerged");

      const inherit = yield* failureOf(
        service.mergeControl({
          caller,
          crewId: crew.id,
          memberName: "docs",
          action: "begin",
        }),
      );
      expect(inherit.code).toBe("invalid_request");

      yield* store.updateMember({ memberId: front.id, status: "working" });
      const busy = yield* failureOf(
        service.mergeControl({
          caller,
          crewId: crew.id,
          memberName: "front",
          action: "begin",
        }),
      );
      expect(busy.code).toBe("member_busy");

      const bodies = (yield* store.readMessages({ crewId: crew.id, afterSeq: 0 }))
        .filter((message) => message.kind === "system")
        .map((message) => message.body);
      expect(bodies).toEqual(
        expect.arrayContaining([
          "成员 front 开始合流。",
          "成员 front 已放弃合流。",
          "成员 back 开始合流。",
          "成员 back 已完成合流。",
          "成员 back 已被结束。",
        ]),
      );
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("memberDiff 返回完整文件清单与截断 20000 字符的补丁，并如实标注基线", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const crew = yield* initCoordinator(service);
      const members = yield* addTwoMembers(service, crew.id);
      const front = members[0] as CrewMember;
      const caller = { kind: "coordinator" as const, crewId: crew.id };
      expect(front.baseRef).toBe("main");

      const [working] = yield* Ref.get(fixture.diffSources);
      if (!working) return yield* Effect.die("缺少工作区预览");
      const branch = {
        ...working,
        id: "branch-range",
        kind: "branch-range" as const,
        mergeBase: "a".repeat(40),
        diff: "已提交\n" + working.diff,
        files: [
          { path: "commit.ts", previousPath: null, additions: 2, deletions: 1 },
          ...(working.files ?? []),
        ],
      };
      yield* Ref.set(fixture.diffSources, [{ ...working, truncated: true }, branch]);
      const small = yield* service.memberDiff({
        caller,
        crewId: crew.id,
        memberName: "front",
      });
      expect(small).toEqual({
        memberName: "front",
        baseRef: "main",
        files: [
          { path: "commit.ts", additions: 2, deletions: 1 },
          { path: "a.ts", additions: 1, deletions: 0 },
        ],
        patch: "已提交\ndiff --git a/a.ts b/a.ts",
        truncated: false,
      });

      const store = yield* CrewStore.CrewStore;
      for (const baseRef of ["HEAD", null]) {
        yield* store.updateMember({ memberId: front.id, baseRef });
        expect(
          yield* service.memberDiff({ caller, crewId: crew.id, memberName: "front" }),
        ).toMatchObject({
          baseRef,
          patch: working.diff,
          truncated: true,
          files: [{ path: "a.ts" }],
        });
      }
      yield* store.updateMember({ memberId: front.id, baseRef: "main" });
      const { files: omitted, ...incomplete } = branch;
      expect(omitted).toHaveLength(2);
      yield* Ref.set(fixture.diffSources, [working, incomplete]);
      const missing = yield* failureOf(
        service.memberDiff({ caller, crewId: crew.id, memberName: "front" }),
      );
      expect(missing.code).toBe("invalid_request");
      expect(missing.message).toContain("完整文件清单");
      const { mergeBase, ...unresolved } = branch;
      expect(mergeBase).toHaveLength(40);
      yield* Ref.set(fixture.diffSources, [working, unresolved]);
      expect(
        (yield* service.memberDiff({ caller, crewId: crew.id, memberName: "front" })).patch,
      ).toBe(working.diff);
      yield* Ref.set(fixture.diffSources, [
        {
          id: "working-tree",
          kind: "working-tree",
          title: "Working tree",
          baseRef: "main",
          headRef: null,
          diff: `diff ${"x".repeat(25000)}`,
          diffHash: "hash",
          truncated: false,
          files: [
            { path: "a.ts", previousPath: null, additions: 12, deletions: 3 },
            { path: "b.ts", previousPath: null, additions: 4, deletions: 0 },
          ],
        },
      ]);
      const large = yield* service.memberDiff({
        caller,
        crewId: crew.id,
        memberName: "front",
      });
      expect(large.patch).toHaveLength(20000);
      expect(large.truncated).toBe(true);
      expect(large.files).toEqual([
        { path: "a.ts", additions: 12, deletions: 3 },
        { path: "b.ts", additions: 4, deletions: 0 },
      ]);

      const inheritMember = members[1] as CrewMember;
      const noWorktree = yield* failureOf(
        service.memberDiff({
          caller,
          crewId: crew.id,
          memberName: inheritMember.name,
        }),
      );
      expect(noWorktree.code).toBe("invalid_request");
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("fork 继承成员摘要并写入简报与板面，支持 coordinator 来源并校验来源", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const store = yield* CrewStore.CrewStore;
      const crew = yield* initCoordinator(service);
      const caller = { kind: "coordinator" as const, crewId: crew.id };
      const [docs] = yield* service.addMembers({
        caller,
        crewId: crew.id,
        members: [{ name: "docs", preset: "docs", task: "编写契约文档" }],
      });
      if (!docs?.childThreadId) return yield* Effect.die("缺少来源成员线程");
      yield* Ref.set(
        fixture.assistantMessages,
        new Map([[docs.childThreadId, ["输出一", "输出二", "输出三", "输出四"]]]),
      );
      for (let i = 1; i <= 7; i++)
        yield* service.post({
          caller: service.resolveCaller(docs.childThreadId),
          crewId: crew.id,
          mentions: [],
          body: "进度" + i,
        });
      const [follow] = yield* service.addMembers({
        caller,
        crewId: crew.id,
        members: [
          {
            name: "follow",
            preset: "frontend",
            task: "接着补充文档",
            forkFrom: "docs",
          },
        ],
      });
      expect(follow).toMatchObject({ name: "follow", forkedFrom: "docs" });
      expect(docs.model).toBe("magpie/workbuddy/glm-5.4");
      expect(follow?.model).toBe("gpt-6.2-sol");
      const launches = yield* Ref.get(fixture.launches);
      const followLaunch = launches.find((launch) => launch.title.includes("接着补充文档"));
      const briefText = followLaunch?.initialMessage?.text ?? "";
      expect(briefText).toContain("以下是从成员 docs 继承的摘要，不是完整上下文。");
      expect(briefText).toContain("① 原任务：");
      expect(briefText).toContain("编写契约文档");
      expect(briefText).toContain("- 进度3\n- 进度4\n- 进度5\n- 进度6\n- 进度7");
      expect(briefText).not.toContain("进度2");
      expect(briefText).toContain("③ 最近输出：");
      expect(briefText).toContain("- 输出四");
      expect(briefText).toContain("- 输出二");
      expect(briefText).not.toContain("- 输出一");
      expect(briefText).toContain("④ 当前状态：");
      expect(briefText).toContain("状态：pending");

      const messages = yield* store.readMessages({ crewId: crew.id, afterSeq: 0 });
      expect(
        messages.some(
          (message) =>
            message.kind === "system" &&
            message.body === "成员 follow 继承了成员 docs 的上下文摘要。",
        ),
      ).toBe(true);

      const [cofollow] = yield* service.addMembers({
        caller,
        crewId: crew.id,
        members: [
          {
            name: "cofollow",
            preset: "docs",
            task: "继承 Coordinator",
            forkFrom: "coordinator",
          },
        ],
      });
      expect(cofollow?.forkedFrom).toBe("coordinator");
      const coLaunch = (yield* Ref.get(fixture.launches)).find((launch) =>
        launch.title.includes("继承 Coordinator"),
      );
      expect(coLaunch?.initialMessage?.text ?? "").toContain(
        "以下是从成员 coordinator 继承的摘要，不是完整上下文。",
      );
      expect(coLaunch?.initialMessage?.text ?? "").toContain("Coordinator 线程：");

      const self = yield* failureOf(
        service.addMembers({
          caller,
          crewId: crew.id,
          members: [{ name: "selfy", preset: "docs", task: "自我", forkFrom: "selfy" }],
        }),
      );
      expect(self.code).toBe("invalid_request");
      const missing = yield* failureOf(
        service.addMembers({
          caller,
          crewId: crew.id,
          members: [{ name: "missing", preset: "docs", task: "未知", forkFrom: "ghost" }],
        }),
      );
      expect(missing.code).toBe("not_found");
      yield* service.killMember({ caller, crewId: crew.id, memberName: "docs" });
      const killed = yield* failureOf(
        service.addMembers({
          caller,
          crewId: crew.id,
          members: [{ name: "after", preset: "docs", task: "已结束", forkFrom: "docs" }],
        }),
      );
      expect(killed.code).toBe("not_found");
    }).pipe(Effect.provide(fixture.layer));
  }),
);

const switchSetup = Effect.gen(function* () {
  const service = yield* CrewService.CrewService;
  const store = yield* CrewStore.CrewStore;
  const { id: crewId } = yield* initCoordinator(service);
  const [, docs] = yield* addTwoMembers(service, crewId);
  if (!docs) return yield* Effect.die("缺少成员");
  const caller = { kind: "coordinator" as const, crewId };
  const change = (effort: string) =>
    service.switchModel({
      caller,
      crewId,
      memberName: "docs",
      target: {
        role: "design",
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.3-astra",
        options: [{ id: "reasoningEffort", value: effort }],
      },
    });
  expect((yield* failureOf(change("low"))).code).toBe("member_busy");
  yield* store.updateMember({ memberId: docs.id, status: "stopped" });
  const entered = yield* Deferred.make<void>();
  const resume = yield* Deferred.make<void>();
  const hook = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(resume)));
  return { service, caller, crewId, change, entered, resume, hook, docs };
});

it.effect.each(["直接", "防抖"])("%s唤醒在投递中时切换模型等候记账并拒绝运行中成员", (mode) =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { service, caller, crewId, change, entered, resume, hook } = yield* switchSetup;
      yield* Ref.set(fixture.duringSend, hook);
      const wake =
        mode === "直接"
          ? yield* Effect.forkScoped(service.wake({ crewId, memberName: "docs", mode: "queue" }))
          : undefined;
      if (!wake) {
        yield* service.post({ caller, crewId, mentions: ["docs"], body: "启动" });
        yield* TestClock.adjust("2 seconds");
      }
      yield* Deferred.await(entered);
      const attempt = yield* Effect.forkScoped(failureOf(change("low")), {
        startImmediately: true,
      });
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(fixture.dispatched)).toHaveLength(0);
      yield* Deferred.succeed(resume, undefined);
      if (wake) yield* Fiber.join(wake);
      expect((yield* Fiber.join(attempt)).code).toBe("member_busy");
      expect(yield* Ref.get(fixture.dispatched)).toHaveLength(0);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("停驻成员并发切换模型时第二条命令依据首次切换后的提供方", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { change, entered, resume, hook } = yield* switchSetup;
      yield* Ref.set(fixture.duringDispatch, hook);
      const first = yield* Effect.forkScoped(change("low"));
      yield* Deferred.await(entered);
      const second = yield* Effect.forkScoped(change("medium"), { startImmediately: true });
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(fixture.dispatched)).toHaveLength(0);
      yield* Deferred.succeed(resume, undefined);
      expect((yield* Fiber.join(first)).status).toBe("stopped");
      expect((yield* Fiber.join(second)).options).toContainEqual({
        id: "reasoningEffort",
        value: "medium",
      });
      expect((yield* Ref.get(fixture.dispatched)).map((c) => c.type)).toEqual([
        "provider.switch",
        "thread.model-selection.set",
      ]);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect("并发开始合流只允许一名成员，强制结束后立即释放", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const service = yield* CrewService.CrewService;
      const { id: crewId } = yield* initCoordinator(service);
      const caller = { kind: "coordinator" as const, crewId };
      yield* service.addMembers({
        caller,
        crewId,
        members: [
          { name: "front", preset: "frontend", task: "页面" },
          { name: "back", preset: "backend", task: "接口" },
        ],
      });
      const begin = (memberName: string) =>
        service.mergeControl({ caller, crewId, memberName, action: "begin" });
      const results = yield* Effect.forEach(
        ["front", "back"],
        (name) =>
          begin(name).pipe(Effect.match({ onSuccess: () => name, onFailure: (e) => e.code })),
        { concurrency: "unbounded" },
      );
      expect(results.filter((r) => r === "member_busy")).toHaveLength(1);
      const winner = results.find((r) => r === "front" || r === "back");
      if (!winner) return yield* Effect.die("无人开始合流");
      const killed = yield* service.killMember({
        caller,
        crewId,
        memberName: winner,
        reason: "force",
      });
      expect(killed.find((m) => m.name === winner)?.mergeStartedAt).toBeNull();
      const next = winner === "front" ? "back" : "front";
      expect((yield* begin(next)).find((m) => m.name === next)?.mergeStartedAt).toBeTruthy();
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect.each(["换模", "直接唤醒", "防抖投递"])("%s成功后中断仍完成记账并释放成员锁", (mode) =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    yield* Effect.gen(function* () {
      const { service, caller, crewId, change, entered, resume, hook, docs } = yield* switchSetup;
      if (!docs.childThreadId) return yield* Effect.die("缺少线程");
      const store = yield* CrewStore.CrewStore;
      const wakes = yield* CrewWakes.CrewWakes;
      if (mode === "防抖投递")
        yield* service.post({ caller, crewId, mentions: ["docs"], body: "启动" });
      const update = store.updateMember;
      vi.spyOn(store, "updateMember").mockImplementationOnce((patch) =>
        hook.pipe(Effect.andThen(update(patch))),
      );
      const operation =
        mode === "换模"
          ? change("low").pipe(Effect.asVoid)
          : mode === "直接唤醒"
            ? service.wake({ crewId, memberName: "docs", mode: "queue" }).pipe(Effect.asVoid)
            : wakes.deliverWake({ crewId, memberName: "docs", commitTurn: () => {} });
      const worker = yield* Effect.forkScoped(operation);
      yield* Deferred.await(entered);
      const interrupt = yield* Effect.forkScoped(Fiber.interrupt(worker), {
        startImmediately: true,
      });
      yield* Deferred.succeed(resume, undefined);
      yield* Fiber.join(interrupt);
      const saved = (yield* store.listMembers(crewId)).find((m) => m.id === docs.id);
      if (mode === "换模") {
        expect(saved?.model).toBe("gpt-6.3-astra");
        expect(saved?.options).toContainEqual({ id: "reasoningEffort", value: "low" });
      } else {
        expect(saved?.status).toBe("working");
      }
      expect(fixture.registry.memberByThread(docs.childThreadId)?.member).toEqual(saved);
      yield* wakes.withMemberTurnLock(docs.id, Effect.void);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.effect.each(["stopped", "completed"] as const)(
  "终态 %s 拒绝切换模型和合流操作，暂停状态仍允许",
  (terminalStatus) =>
    Effect.gen(function* () {
      const fixture = yield* harness;
      yield* Effect.gen(function* () {
        const service = yield* CrewService.CrewService;
        const store = yield* CrewStore.CrewStore;
        const { id: crewId } = yield* initCoordinator(service);
        const caller = { kind: "coordinator" as const, crewId };
        const [front] = yield* service.addMembers({
          caller,
          crewId,
          members: [{ name: "front", preset: "frontend", task: "页面" }],
        });
        if (!front) return yield* Effect.die("缺少成员");
        yield* store.updateMember({ memberId: front.id, status: "waiting" });
        yield* service.mergeControl({ caller, crewId, memberName: "front", action: "begin" });
        yield* store.updateCrew({ crewId, status: "paused" });

        const switchedPaused = yield* service.switchModel({
          caller,
          crewId,
          memberName: "front",
          target: {
            role: "implementation",
            providerInstanceId: ProviderInstanceId.make("codex"),
            model: "gpt-6.3-astra",
            options: [{ id: "reasoningEffort", value: "low" }],
          },
        });
        expect(switchedPaused.model).toBe("gpt-6.3-astra");

        const abortedPaused = yield* service.mergeControl({
          caller,
          crewId,
          memberName: "front",
          action: "abort",
        });
        expect(abortedPaused.find((m) => m.id === front.id)?.mergeStartedAt).toBeNull();
        yield* service.mergeControl({ caller, crewId, memberName: "front", action: "begin" });

        const beforeDispatched = (yield* Ref.get(fixture.dispatched)).length;
        const beforeMerging = (yield* store.listMembers(crewId)).find(
          (m) => m.id === front.id,
        )?.mergeStartedAt;
        expect(beforeMerging).toBeTruthy();

        yield* store.updateCrew({ crewId, status: terminalStatus });

        const modelAttempt = yield* failureOf(
          service.switchModel({
            caller,
            crewId,
            memberName: "front",
            target: {
              role: "implementation",
              providerInstanceId: ProviderInstanceId.make("codex"),
              model: "gpt-6.2-sol",
              options: [{ id: "reasoningEffort", value: "high" }],
            },
          }),
        );
        expect(modelAttempt.code).toBe("crew_halted");
        expect(yield* Ref.get(fixture.dispatched)).toHaveLength(beforeDispatched);

        for (const action of ["begin", "done", "abort"] as const) {
          const mergeAttempt = yield* failureOf(
            service.mergeControl({ caller, crewId, memberName: "front", action }),
          );
          expect(mergeAttempt.code).toBe("crew_halted");
        }
        const afterMember = (yield* store.listMembers(crewId)).find((m) => m.id === front.id);
        expect(afterMember?.model).toBe("gpt-6.3-astra");
        expect(afterMember?.mergeStartedAt).toEqual(beforeMerging);
        expect(afterMember?.mergedAt).toBeNull();
      }).pipe(Effect.provide(fixture.layer));
    }),
);

it.effect("意图判断只采用配置内的成员模型，支持主会话判断、无匹配和无效结果", () =>
  Effect.gen(function* () {
    const h = yield* harness;
    const instanceId = ProviderInstanceId.make("codex");
    const parent = { instanceId, model: "parent" };
    yield* Ref.set(h.coordinatorModel, parent);
    yield* Effect.gen(function* () {
      const settings = yield* ServerSettingsService;
      const service = yield* CrewService.CrewService;
      const crew = yield* initCoordinator(service);
      const defaultModel = {
        instanceId,
        model: "gpt-6.2-sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      };
      const selection = {
        instanceId,
        model: "gpt-6.3-astra",
        options: [{ id: "reasoningEffort", value: "low" }],
      };
      const rules = [{ intent: "检查回归", selection }];
      const caller = { kind: "coordinator" as const, crewId: crew.id };
      const add = (task: string) =>
        service.addMembers({ caller, crewId: crew.id, members: [{ name: task, task }] });
      yield* settings.updateSettings({ crewRouting: { defaultModel, judge: null, rules } });
      yield* add("review");
      const judge = { instanceId, model: "judge" };
      yield* settings.updateSettings({ crewRouting: { defaultModel, judge, rules } });
      yield* add("other");
      const target = { role: "general" as const, providerInstanceId: instanceId, model: "ignored" };
      yield* service.addMembers({
        caller,
        crewId: crew.id,
        members: [{ name: "forced", task: "verify", target }],
      });
      expect(
        (yield* failureOf(
          service.switchModel({ caller, crewId: crew.id, memberName: "forced", target }),
        )).code,
      ).toBe("forbidden_model");
      expect((yield* failureOf(add("invalid"))).code).toBe("invalid_request");
      expect(h.judgments.map((item) => item.modelSelection.model)).toEqual([
        "parent",
        "judge",
        "judge",
        "judge",
      ]);
      expect((yield* Ref.get(h.launches)).map((item) => item.modelSelection?.model)).toEqual([
        selection.model,
        defaultModel.model,
        selection.model,
      ]);
    }).pipe(Effect.provide(h.layer));
  }),
);
