import { expect, it } from "@effect/vitest";
import { type BotStreamEvent, ThreadId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as BotEvents from "./BotEvents.ts";

import {
  createProjectBot,
  createSecretary,
  createSpecialist,
  PROVIDER,
  seedThread,
  withHarness,
} from "./testkit.ts";

it.effect("openHomeThread 预绑定后再 launch，幂等返回同一线程", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const first = yield* h.service.openHomeThread(secretary.id);
      expect(first.created).toBe(true);
      const checks = yield* Ref.get(h.preboundChecks);
      expect(checks).toEqual([true]);
      const second = yield* h.service.openHomeThread(secretary.id);
      expect(second).toEqual({ threadId: first.threadId, created: false });
      const launches = yield* Ref.get(h.launches);
      expect(launches).toHaveLength(1);
      expect(launches[0]?.threadId).toBe(first.threadId);
      const binding = h.registry.bindingByThread(first.threadId);
      expect(binding?.bindingKind).toBe("home");
      expect(binding?.callerTrust).toBe("owner_direct");
    }),
  ),
);

it.effect("launch 失败回滚绑定、标 run 失败并广播 binding.updated(null)", () =>
  withHarness((h) =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* createSecretary(h.service);
        const specialist = yield* createSpecialist(h.service, "colab");
        const ordinary = ThreadId.make("ordinary-thread");
        yield* Ref.set(h.failLaunch, true);
        const result = yield* h.service
          .ask({
            callerThreadId: ordinary,
            targetSlug: specialist.slug,
            task: "做点事",
            wait: false,
          })
          .pipe(Effect.result);
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") expect(result.failure.code).toBe("launch_failed");
        const launches = yield* Ref.get(h.launches);
        expect(launches).toHaveLength(0);
        const events = yield* Ref.get(h.captured);
        const bindingEvents = events.filter((event) => event.type === "binding.updated");
        expect(bindingEvents.some((event) => event.binding !== null)).toBe(true);
        expect(bindingEvents.some((event) => event.binding === null)).toBe(true);
        expect(
          events.some((event) => event.type === "run.updated" && event.run.status === "failed"),
        ).toBe(true);
        const runs = yield* h.store.listRuns({ botId: specialist.id });
        expect(runs.runs[0]?.status).toBe("failed");
        expect(h.registry.bindings()).toHaveLength(0);
      }),
    ),
  ),
);

it.effect("秘书可向项目 Bot 派活，普通会话不能委托项目 Bot", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const home = yield* h.service.openHomeThread(secretary.id);
      const projectBot = yield* createProjectBot(h.service, "project-demo");

      const delegated = yield* h.service.ask({
        callerThreadId: home.threadId,
        targetSlug: projectBot.slug,
        task: "整理项目待办",
        wait: false,
      });
      expect(delegated.threadId).toBeDefined();
      expect(delegated.run.callerKind).toBe("secretary");
      expect(delegated.run.callerBotId).toBe(secretary.id);
      const binding = h.registry.bindingByThread(delegated.threadId);
      expect(binding?.bindingKind).toBe("delegated_run");
      expect(binding?.callerTrust).toBe("delegated");
      expect(binding?.callerBotId).toBe(secretary.id);

      const fromOrdinary = yield* h.service
        .ask({
          callerThreadId: ThreadId.make("ordinary-thread"),
          targetSlug: projectBot.slug,
          task: "越权派活",
          wait: false,
        })
        .pipe(Effect.result);
      expect(fromOrdinary._tag).toBe("Failure");
      if (fromOrdinary._tag === "Failure") {
        expect(fromOrdinary.failure.code).toBe("permission_denied");
      }
    }),
  ),
);

it.effect("专业 Bot 委托运行禁止 ask；检测到调用环与链深超限", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const a = yield* createSpecialist(h.service, "spec-a");
      const b = yield* createSpecialist(h.service, "spec-b");
      const projectBot = yield* createProjectBot(h.service, "project-loop");

      const delegated = yield* h.service.ask({
        callerThreadId: ThreadId.make("ordinary-thread"),
        targetSlug: a.slug,
        task: "任务一",
        wait: false,
      });
      const specialistAgain = yield* h.service
        .ask({
          callerThreadId: delegated.threadId,
          targetSlug: b.slug,
          task: "再委托",
          wait: false,
        })
        .pipe(Effect.result);
      expect(specialistAgain._tag).toBe("Failure");
      if (specialistAgain._tag === "Failure") {
        expect(specialistAgain.failure.code).toBe("permission_denied");
      }

      // 人为构造 A -> B -> A 调用环：项目 Bot 的调用链里已有 spec-b。
      yield* seedThread(h.store, h.registry, {
        threadId: "loop-b",
        botId: b.id,
        bindingKind: "home",
        callerTrust: "owner_direct",
      });
      yield* seedThread(h.store, h.registry, {
        threadId: "loop-project",
        botId: projectBot.id,
        bindingKind: "delegated_run",
        callerTrust: "delegated",
        callerThreadId: "loop-b",
        callerBotId: b.id,
      });
      const looped = yield* h.service
        .ask({
          callerThreadId: ThreadId.make("loop-project"),
          targetSlug: b.slug,
          task: "回到起点",
          wait: false,
        })
        .pipe(Effect.result);
      expect(looped._tag).toBe("Failure");
      if (looped._tag === "Failure") expect(looped.failure.code).toBe("recursion_denied");

      // 链深 3：t3 -> t2 -> t1。
      yield* seedThread(h.store, h.registry, {
        threadId: "depth-1",
        botId: a.id,
        bindingKind: "home",
        callerTrust: "owner_direct",
      });
      yield* seedThread(h.store, h.registry, {
        threadId: "depth-2",
        botId: projectBot.id,
        bindingKind: "delegated_run",
        callerTrust: "delegated",
        callerThreadId: "depth-1",
        callerBotId: a.id,
      });
      yield* seedThread(h.store, h.registry, {
        threadId: "depth-3",
        botId: projectBot.id,
        bindingKind: "delegated_run",
        callerTrust: "delegated",
        callerThreadId: "depth-2",
        callerBotId: projectBot.id,
      });
      const tooDeep = yield* h.service
        .ask({
          callerThreadId: ThreadId.make("depth-3"),
          targetSlug: b.slug,
          task: "太深了",
          wait: false,
        })
        .pipe(Effect.result);
      expect(tooDeep._tag).toBe("Failure");
      if (tooDeep._tag === "Failure") expect(tooDeep.failure.code).toBe("recursion_denied");
    }),
  ),
);

it.effect("项目 Bot 运行 project_launch_thread，worktree 非仓库时降级 root", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const home = yield* h.service.openHomeThread(secretary.id);
      const projectBot = yield* createProjectBot(h.service, "project-work");
      const delegated = yield* h.service.ask({
        callerThreadId: home.threadId,
        targetSlug: projectBot.slug,
        task: "初始任务",
        wait: false,
      });

      const runWorktree = yield* h.service.projectLaunchThread({
        callerThreadId: delegated.threadId,
        task: "修一个 bug",
        workspace: "worktree",
        baseRef: "main",
      });
      expect(runWorktree.threadId).toBeDefined();
      const launches = yield* Ref.get(h.launches);
      const launched = launches.at(-1);
      expect(launched?.workspaceStrategy).toEqual({
        type: "worktree",
        baseRef: "main",
        startFromOrigin: false,
      });

      yield* Ref.set(h.notRepository, true);
      const downgraded = yield* h.service.projectLaunchThread({
        callerThreadId: delegated.threadId,
        task: "降级任务",
        workspace: "worktree",
      });
      const downgradedLaunch = (yield* Ref.get(h.launches)).at(-1);
      expect(downgradedLaunch?.workspaceStrategy).toEqual({ type: "root" });
      expect(downgradedLaunch?.initialMessage?.text).toContain("工作区降级");
      expect(downgraded.run.botId).toBe(projectBot.id);
      expect(downgraded.threadId).not.toBe(runWorktree.threadId);

      const specialist = yield* createSpecialist(h.service, "spec-denied");
      const specialistHome = yield* h.service.openHomeThread(specialist.id);
      const denied = yield* h.service
        .projectLaunchThread({
          callerThreadId: specialistHome.threadId,
          task: "越权开线程",
        })
        .pipe(Effect.result);
      expect(denied._tag).toBe("Failure");
      if (denied._tag === "Failure") expect(denied.failure.code).toBe("permission_denied");
    }),
  ),
);

it.effect("方案 A 记忆隔离：直聊可写核心/人格，委托追加经验但写核心被拒", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const specialist = yield* createSpecialist(h.service, "spec-mem");
      const home = yield* h.service.openHomeThread(specialist.id);

      const coreWritten = yield* h.service.memoryWriteCoreFor({
        callerThreadId: home.threadId,
        content: "用户长期偏好：简洁",
      });
      expect(coreWritten.find((doc) => doc.file === "core_memory")?.content).toBe(
        "用户长期偏好：简洁",
      );
      yield* h.service.soulUpdateFor({ callerThreadId: home.threadId, content: "我是专业 Bot" });

      const delegated = yield* h.service.ask({
        callerThreadId: ThreadId.make("ordinary-thread"),
        targetSlug: specialist.slug,
        task: "委托任务",
        wait: false,
      });
      const deniedCore = yield* h.service
        .memoryWriteCoreFor({ callerThreadId: delegated.threadId, content: "偷写核心" })
        .pipe(Effect.result);
      expect(deniedCore._tag).toBe("Failure");
      if (deniedCore._tag === "Failure") expect(deniedCore.failure.code).toBe("permission_denied");
      const deniedSoul = yield* h.service
        .soulUpdateFor({ callerThreadId: delegated.threadId, content: "改人格" })
        .pipe(Effect.result);
      expect(deniedSoul._tag).toBe("Failure");
      if (deniedSoul._tag === "Failure") expect(deniedSoul.failure.code).toBe("permission_denied");
      const learning = yield* h.service.appendLearningFor({
        callerThreadId: delegated.threadId,
        content: "可跨任务复用的小技巧",
      });
      expect(learning.find((doc) => doc.file === "learnings")?.content).toContain(
        "可跨任务复用的小技巧",
      );
      const files = yield* h.memory.readAll(specialist.id, "owner_direct");
      expect(files.map((doc) => doc.file).sort()).toEqual(["core_memory", "learnings", "soul"]);
    }),
  ),
);

it.effect("删除审批：pending→approve 清理库与目录并通知秘书，reject 保留", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const home = yield* h.service.openHomeThread(secretary.id);
      const target = yield* createSpecialist(h.service, "spec-del");
      const targetHome = yield* h.service.openHomeThread(target.id);
      yield* h.service.memoryWriteCoreFor({
        callerThreadId: targetHome.threadId,
        content: "将被删除的记忆",
      });

      const selfDelete = yield* h.service
        .deleteRequestBySecretary({
          callerThreadId: home.threadId,
          targetSlug: secretary.slug,
          reason: "删自己",
        })
        .pipe(Effect.result);
      expect(selfDelete._tag).toBe("Failure");
      if (selfDelete._tag === "Failure") {
        expect(selfDelete.failure.code).toBe("self_delete_forbidden");
      }

      const approval = yield* h.service.deleteRequestBySecretary({
        callerThreadId: home.threadId,
        targetSlug: target.slug,
        reason: "不再需要",
      });
      expect(approval.status).toBe("pending");
      expect((yield* h.store.getBot(target.id)) !== null).toBe(true);

      const duplicate = yield* h.service
        .deleteRequestBySecretary({
          callerThreadId: home.threadId,
          targetSlug: target.slug,
          reason: "重复",
        })
        .pipe(Effect.result);
      expect(duplicate._tag).toBe("Failure");
      if (duplicate._tag === "Failure") expect(duplicate.failure.code).toBe("approval_pending");

      const resolved = yield* h.service.resolveDeleteApproval({
        approvalId: approval.id,
        decision: "approve",
      });
      expect(resolved.deletedBotId).toBe(target.id);
      expect(resolved.directoryCleaned).toBe(true);
      expect(resolved.approval.status).toBe("approved");
      expect(yield* h.store.getBot(target.id)).toBeNull();
      expect(yield* h.memory.read(target.id, "core_memory", "owner_direct")).toBeNull();
      const events = yield* Ref.get(h.captured);
      expect(
        events.some((event) => event.type === "bot.deleted" && event.botId === target.id),
      ).toBe(true);
      expect(
        events.some(
          (event) =>
            event.type === "deleteApproval.updated" && event.approval.status === "approved",
        ),
      ).toBe(true);
      const notices = yield* Ref.get(h.dispatched);
      expect(notices.some((text) => text.includes("已批准删除"))).toBe(true);

      const second = yield* createSpecialist(h.service, "spec-keep");
      const rejectedApproval = yield* h.service.deleteRequestBySecretary({
        callerThreadId: home.threadId,
        targetSlug: second.slug,
        reason: "先试试",
      });
      const rejected = yield* h.service.resolveDeleteApproval({
        approvalId: rejectedApproval.id,
        decision: "reject",
      });
      expect(rejected.deletedBotId).toBeNull();
      expect(rejected.directoryCleaned).toBeNull();
      expect(rejected.approval.status).toBe("rejected");
      expect(yield* h.store.getBot(second.id)).not.toBeNull();
    }),
  ),
);

it.effect("bot.get 判别联合与权限投影", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const secretaryHome = yield* h.service.openHomeThread(secretary.id);
      const specialist = yield* createSpecialist(h.service, "spec-get");

      const ordinary = yield* h.service.get({
        kind: "thread",
        threadId: ThreadId.make("ordinary-thread"),
      });
      expect(ordinary.kind).toBe("thread");
      if (ordinary.kind === "thread") {
        expect(ordinary.binding).toBeNull();
        expect(ordinary.bot).toBeNull();
        expect(ordinary.permissions).toBeNull();
      }

      const homeLookup = yield* h.service.get({
        kind: "thread",
        threadId: secretaryHome.threadId,
      });
      expect(homeLookup.kind).toBe("thread");
      if (homeLookup.kind === "thread") {
        expect(homeLookup.binding?.bindingKind).toBe("home");
        expect(homeLookup.permissions?.canWriteCoreMemory).toBe(true);
        expect(homeLookup.permissions?.canManageBots).toBe(true);
        expect(homeLookup.permissions?.canLaunchProjectThread).toBe(false);
      }

      const delegated = yield* h.service.ask({
        callerThreadId: ThreadId.make("ordinary-thread"),
        targetSlug: specialist.slug,
        task: "一次委托",
        wait: false,
      });
      const delegatedLookup = yield* h.service.get({
        kind: "thread",
        threadId: delegated.threadId,
      });
      expect(delegatedLookup.kind).toBe("thread");
      if (delegatedLookup.kind === "thread") {
        expect(delegatedLookup.binding?.callerTrust).toBe("delegated");
        expect(delegatedLookup.permissions).toEqual({
          canAsk: false,
          canWriteCoreMemory: false,
          canWriteSoul: false,
          canAppendLearning: true,
          canLaunchProjectThread: false,
          canManageBots: false,
          canRequestDelete: false,
        });
      }

      const detail = yield* h.service.get({ kind: "bot", botId: specialist.id });
      expect(detail.kind).toBe("bot");
      if (detail.kind === "bot") {
        expect(detail.bot.id).toBe(specialist.id);
        expect(detail.bindings.length).toBeGreaterThanOrEqual(1);
        expect(detail.deleteImpact.botId).toBe(specialist.id);
        expect(detail.deleteImpact.threadCount).toBe(detail.bindings.length);
        expect(detail.deleteImpact.runCount).toBe(1);
        expect(detail.memoryRevisions.soul).toBeNull();
      }
    }),
  ),
);

it.effect("列表与订阅快照包含 bots、bindings、runs 与 revision", () =>
  withHarness((h) =>
    Effect.scoped(
      Effect.gen(function* () {
        const secretary = yield* createSecretary(h.service);
        const home = yield* h.service.openHomeThread(secretary.id);
        const specialist = yield* createSpecialist(h.service, "spec-sub");
        const delegated = yield* h.service.ask({
          callerThreadId: home.threadId,
          targetSlug: specialist.slug,
          task: "订阅测试",
          wait: false,
        });
        const list = yield* h.service.list({ includeDisabled: true });
        expect(list.map((entry) => entry.bot.slug).sort()).toEqual(["secretary", "spec-sub"]);

        const stream = h.service.subscribe();
        const collected = Array.from(yield* Stream.runCollect(Stream.take(stream, 1)));
        const snapshotEvent = collected[0];
        expect(snapshotEvent?.type).toBe("snapshot");
        if (snapshotEvent?.type === "snapshot") {
          expect(snapshotEvent.snapshot.bindings.length).toBeGreaterThanOrEqual(2);
          expect(snapshotEvent.snapshot.bots.map((entry) => entry.bot.slug)).toContain("spec-sub");
          expect(snapshotEvent.snapshot.runs.length).toBeLessThanOrEqual(20);
          expect(snapshotEvent.snapshot.runs[0]?.threadId).toBe(delegated.threadId);
          expect(snapshotEvent.revision).toBeGreaterThan(0);
        }
      }),
    ),
  ),
);

it.effect("ensureSecretary 使用设置默认模型创建且幂等", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const first = yield* h.service.ensureSecretary();
      expect(first.role).toBe("secretary");
      expect(first.providerInstanceId).toBe(PROVIDER);
      const second = yield* h.service.ensureSecretary();
      expect(second.id).toBe(first.id);
    }),
  ),
);

it.effect("bot.subscribe 实时接收增量推送并在退订后清理队列", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const botEvents = yield* BotEvents.BotEvents;
      const received = yield* Queue.unbounded<BotStreamEvent>();
      const snapshotReady = yield* Deferred.make<void>();
      const bindingReady = yield* Deferred.make<void>();

      yield* Effect.scoped(
        Effect.gen(function* () {
          const fiber = yield* h.service.subscribe().pipe(
            Stream.runForEach((event) =>
              Effect.gen(function* () {
                yield* Queue.offer(received, event);
                if (event.type === "snapshot") {
                  yield* Deferred.succeed(snapshotReady, undefined).pipe(Effect.ignore);
                }
                if (event.type === "binding.updated" && event.binding !== null) {
                  yield* Deferred.succeed(bindingReady, undefined).pipe(Effect.ignore);
                }
              }),
            ),
            Effect.forkScoped,
          );
          yield* Deferred.await(snapshotReady);
          expect(yield* botEvents.subscriberCount).toBe(1);

          const secretary = yield* h.service.ensureSecretary();
          const home = yield* h.service.openHomeThread(secretary.id);
          yield* Deferred.await(bindingReady);

          const events = Array.from(yield* Queue.takeAll(received));
          const snapshot = events.find((event) => event.type === "snapshot");
          const botUpdated = events.find(
            (event) => event.type === "bot.updated" && event.bot.id === secretary.id,
          );
          const bindingUpdated = events.find(
            (event) =>
              event.type === "binding.updated" &&
              event.threadId === home.threadId &&
              event.binding?.botId === secretary.id,
          );

          expect(snapshot).toBeDefined();
          expect(botUpdated).toBeDefined();
          expect(bindingUpdated).toBeDefined();
          expect(botUpdated!.revision).toBeGreaterThan(snapshot!.revision);
          expect(bindingUpdated!.revision).toBeGreaterThan(botUpdated!.revision);

          yield* Fiber.interrupt(fiber);
        }),
      );

      expect(yield* botEvents.subscriberCount).toBe(0);
    }),
  ),
);
