// oxlint-disable effecttsgo/node-builtin-import -- 测试检查头像文件落盘、权限与清理。
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";
import {
  BOT_AVATAR_MAX_BYTES,
  type BotAvatarWriteInput,
  BotSlug,
  type BotStreamEvent,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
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

const decodeServerProvider = Schema.decodeSync(ServerProvider);

const pngBytes = (width: number, height: number, size = 24): Uint8Array => {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};

const jpegBytes = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x02, 0x08, 0, 0, 0, 0]);
  const view = new DataView(bytes.buffer);
  view.setUint16(7, height);
  view.setUint16(9, width);
  return bytes;
};

const webpBytes = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(25);
  const write = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      bytes[offset + index] = text.charCodeAt(index);
    }
  };
  write(0, "RIFF");
  write(8, "WEBP");
  write(12, "VP8L");
  const packed = ((width - 1) | ((height - 1) << 14)) >>> 0;
  new DataView(bytes.buffer).setUint32(21, packed, true);
  return bytes;
};

const dataUrl = (mimeType: string, bytes: Uint8Array): string =>
  `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;

const avatarExtension = (mimeType: string): string =>
  mimeType === "image/png" ? "png" : mimeType === "image/jpeg" ? "jpg" : "webp";

const avatarFilePath = (
  stateDir: string,
  botId: string,
  avatar: { readonly revision: string; readonly mimeType: string },
): string =>
  NodePath.join(
    stateDir,
    "bots",
    botId,
    `avatar-${avatar.revision}.${avatarExtension(avatar.mimeType)}`,
  );

const pathExists = (filePath: string): Effect.Effect<boolean> =>
  Effect.promise(() =>
    NodeFSP.access(filePath).then(
      () => true,
      () => false,
    ),
  );

const listAvatarFiles = (stateDir: string): Effect.Effect<ReadonlyArray<string>> =>
  Effect.promise(async () => {
    const botsDir = NodePath.join(stateDir, "bots");
    const dirs = await NodeFSP.readdir(botsDir).catch(() => []);
    const files: Array<string> = [];
    for (const dir of dirs) {
      const entries = await NodeFSP.readdir(NodePath.join(botsDir, dir)).catch(() => []);
      for (const name of entries) files.push(`${dir}/${name}`);
    }
    return files;
  });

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

it.effect("ensureSecretary 未设置默认模型时回退到首个非 devReplay 就绪提供方的默认模型", () =>
  withHarness(
    (h) =>
      Effect.gen(function* () {
        const secretary = yield* h.service.ensureSecretary();
        expect(secretary.role).toBe("secretary");
        expect(secretary.providerInstanceId).toBe("codex-main");
        expect(secretary.model).toBe("gpt-6.3-astra");
      }),
    {
      defaultModelSelection: null,
      providers: [
        decodeServerProvider({
          instanceId: "devReplay",
          driver: "devReplay",
          enabled: true,
          installed: true,
          version: null,
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-12-16T00:00:00.000Z",
          models: [
            {
              slug: "showcase",
              name: "Showcase",
              isCustom: false,
              isDefault: true,
              capabilities: null,
            },
          ],
        }),
        decodeServerProvider({
          instanceId: "codex-main",
          driver: "codex",
          enabled: true,
          installed: true,
          version: null,
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-12-16T00:00:00.000Z",
          models: [
            {
              slug: "gpt-6.2-sol",
              name: "Sol",
              isCustom: false,
              isDefault: false,
              capabilities: null,
            },
            {
              slug: "gpt-6.3-astra",
              name: "Astra",
              isCustom: false,
              isDefault: true,
              capabilities: null,
            },
          ],
        }),
      ],
    },
  ),
);

it.effect("ensureSecretary 无默认模型且无就绪提供方模型时返回 not_available", () =>
  withHarness(
    (h) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(h.service.ensureSecretary());
        expect(error.code).toBe("not_available");
      }),
    {
      defaultModelSelection: null,
      providers: [
        decodeServerProvider({
          instanceId: "codex-offline",
          driver: "codex",
          enabled: true,
          installed: false,
          version: null,
          status: "disabled",
          auth: { status: "unauthenticated" },
          checkedAt: "2026-12-16T00:00:00.000Z",
          models: [
            {
              slug: "gpt-6.3-astra",
              name: "Astra",
              isCustom: false,
              isDefault: true,
              capabilities: null,
            },
          ],
        }),
      ],
    },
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

it.effect("P0-1：目标模式宽于调用方被拒，launch 透传 linkOrigin，受限链接不能管理 Bot", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const secretaryHome = yield* h.service.openHomeThread(secretary.id);
      const callerSpec = yield* createSpecialist(h.service, "caller-spec");
      const callerHome = yield* h.service.openHomeThread(callerSpec.id);
      const broadSpec = yield* h.service.create({
        role: "specialist",
        slug: "broad-spec" as never,
        name: "宽权限专家",
        providerInstanceId: PROVIDER,
        model: "claude-sonnet-5-5",
        runtimeMode: "full-access",
      });

      const escalated = yield* h.service
        .ask({
          callerThreadId: callerHome.threadId,
          targetSlug: broadSpec.slug,
          task: "越权升级",
          wait: false,
        })
        .pipe(Effect.result);
      expect(escalated._tag).toBe("Failure");
      if (escalated._tag === "Failure") {
        expect(escalated.failure.code).toBe("permission_denied");
      }

      // 带链接来源的调用会把 linkOrigin 透传给新线程。
      const linkOrigin = { sessionId: "link-1", label: "Laptop", access: "auto" as const };
      yield* Ref.update(h.threadModes, (map) =>
        new Map(map).set(callerHome.threadId, {
          runtimeMode: "approval-required",
          interactionMode: "default",
          linkOrigin,
        }),
      );
      const targetSpec = yield* createSpecialist(h.service, "link-target");
      yield* h.service.ask({
        callerThreadId: callerHome.threadId,
        targetSlug: targetSpec.slug,
        task: "带链接来源",
        wait: false,
      });
      const launches = yield* Ref.get(h.launches);
      expect(launches.at(-1)?.linkOrigin).toEqual(linkOrigin);

      // 受限链接即便在秘书直聊里也不能管理 Bot。
      yield* Ref.update(h.threadModes, (map) =>
        new Map(map).set(secretaryHome.threadId, {
          runtimeMode: "approval-required",
          interactionMode: "default",
          linkOrigin,
        }),
      );
      const createDenied = yield* h.service
        .createBySecretary({
          callerThreadId: secretaryHome.threadId,
          spec: {
            role: "specialist",
            slug: "linked-create" as never,
            name: "链接创建",
            providerInstanceId: PROVIDER,
            model: "claude-sonnet-5-5",
          },
        })
        .pipe(Effect.result);
      expect(createDenied._tag).toBe("Failure");
      if (createDenied._tag === "Failure") {
        expect(createDenied.failure.code).toBe("permission_denied");
      }
      const deleteDenied = yield* h.service
        .deleteRequestBySecretary({
          callerThreadId: secretaryHome.threadId,
          targetSlug: callerSpec.slug,
          reason: "越权",
        })
        .pipe(Effect.result);
      expect(deleteDenied._tag).toBe("Failure");
      if (deleteDenied._tag === "Failure") {
        expect(deleteDenied.failure.code).toBe("permission_denied");
      }

      // 恢复直聊后：秘书也不能配置比自身更宽的模式。
      yield* Ref.update(h.threadModes, (map) => {
        const next = new Map(map);
        next.delete(secretaryHome.threadId);
        return next;
      });
      const wideCreate = yield* h.service
        .createBySecretary({
          callerThreadId: secretaryHome.threadId,
          spec: {
            role: "specialist",
            slug: "wide-create" as never,
            name: "过宽配置",
            providerInstanceId: PROVIDER,
            model: "claude-sonnet-5-5",
            runtimeMode: "full-access",
          },
        })
        .pipe(Effect.result);
      expect(wideCreate._tag).toBe("Failure");
      if (wideCreate._tag === "Failure") {
        expect(wideCreate.failure.code).toBe("permission_denied");
      }
    }),
  ),
);

it.effect("P0-2：approve 与 reject 并发竞争只有一个赢家，已拒绝后绝不删 Bot", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const home = yield* h.service.openHomeThread(secretary.id);
      const target = yield* createSpecialist(h.service, "spec-race");
      const approval = yield* h.service.deleteRequestBySecretary({
        callerThreadId: home.threadId,
        targetSlug: target.slug,
        reason: "并发",
      });
      const results = yield* Effect.forEach(
        ["reject", "approve"] as const,
        (decision) =>
          h.service
            .resolveDeleteApproval({ approvalId: approval.id, decision })
            .pipe(Effect.result),
        { concurrency: "unbounded" },
      );
      const successes = results.filter((result) => result._tag === "Success");
      const failures = results.filter((result) => result._tag === "Failure");
      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      if (failures[0]?._tag === "Failure") {
        expect(failures[0].failure.code).toBe("invalid_request");
      }
      const rejectedWon =
        results[0]?._tag === "Success" && results[0].success.approval.status === "rejected";
      if (rejectedWon) {
        expect(yield* h.store.getBot(target.id)).not.toBeNull();
        const events = yield* Ref.get(h.captured);
        expect(events.some((event) => event.type === "bot.deleted")).toBe(false);
      } else {
        expect(yield* h.store.getBot(target.id)).toBeNull();
      }

      // 顺序场景：先拒绝后再批准也必须被拒，Bot 保留。
      const second = yield* createSpecialist(h.service, "spec-race-2");
      const secondApproval = yield* h.service.deleteRequestBySecretary({
        callerThreadId: home.threadId,
        targetSlug: second.slug,
        reason: "先拒后批",
      });
      yield* h.service.resolveDeleteApproval({
        approvalId: secondApproval.id,
        decision: "reject",
      });
      const lateApprove = yield* h.service
        .resolveDeleteApproval({ approvalId: secondApproval.id, decision: "approve" })
        .pipe(Effect.result);
      expect(lateApprove._tag).toBe("Failure");
      if (lateApprove._tag === "Failure") {
        expect(lateApprove.failure.code).toBe("invalid_request");
      }
      expect(yield* h.store.getBot(second.id)).not.toBeNull();
    }),
  ),
);

it.effect("P1-1：Home Chat 被非用户消息触发时降权为 delegated", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const home = yield* h.service.openHomeThread(secretary.id);
      const specialist = yield* createSpecialist(h.service, "spec-trigger");
      const specHome = yield* h.service.openHomeThread(specialist.id);

      yield* Ref.update(h.agentTriggeredThreads, (set) => new Set(set).add(specHome.threadId));

      const caller = yield* h.service.resolveCaller(specHome.threadId);
      expect(caller.trust).toBe("delegated");

      const lookup = yield* h.service.get({
        kind: "thread",
        threadId: specHome.threadId,
      });
      expect(lookup.kind).toBe("thread");
      if (lookup.kind === "thread") {
        expect(lookup.permissions?.canWriteCoreMemory).toBe(false);
      }

      const deniedCore = yield* h.service
        .memoryWriteCoreFor({ callerThreadId: specHome.threadId, content: "代理代写核心" })
        .pipe(Effect.result);
      expect(deniedCore._tag).toBe("Failure");
      if (deniedCore._tag === "Failure") {
        expect(deniedCore.failure.code).toBe("permission_denied");
      }
      const deniedSoul = yield* h.service
        .soulUpdateFor({ callerThreadId: specHome.threadId, content: "代理改人格" })
        .pipe(Effect.result);
      expect(deniedSoul._tag).toBe("Failure");

      // 普通人类直聊不受影响。
      const direct = yield* h.service.memoryWriteCoreFor({
        callerThreadId: home.threadId,
        content: "用户直写",
      });
      expect(direct.find((doc) => doc.file === "core_memory")?.content).toBe("用户直写");
    }),
  ),
);

it.effect("P1-3：同 Bot 并发追加不丢更新，删除与写入并发不复活目录", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const specialist = yield* createSpecialist(h.service, "spec-lock");
      const home = yield* h.service.openHomeThread(specialist.id);

      const writes = yield* Effect.all(
        Array.from({ length: 5 }, (_, index) =>
          h.service
            .appendLearningFor({
              callerThreadId: home.threadId,
              content: `并发经验-${index}`,
            })
            .pipe(Effect.result),
        ),
        { concurrency: "unbounded" },
      );
      expect(writes.every((result) => result._tag === "Success")).toBe(true);
      const learnings = yield* h.memory.read(specialist.id, "learnings", "owner_direct");
      const lines = (learnings?.content ?? "").split("\n").filter((line) => line.length > 0);
      expect(lines).toHaveLength(5);
      for (let index = 0; index < 5; index += 1) {
        expect(learnings?.content).toContain(`并发经验-${index}`);
      }

      // 删除与写入竞争：无论谁先拿到锁，删除完成后都不能留下记忆目录。
      yield* Effect.all(
        [
          h.service.delete(specialist.id).pipe(Effect.result),
          h.service
            .memoryWriteCoreFor({
              callerThreadId: home.threadId,
              content: "删除竞争写入",
            })
            .pipe(Effect.result),
        ],
        { concurrency: "unbounded" },
      );
      expect(yield* h.store.getBot(specialist.id)).toBeNull();
      expect(yield* h.memory.read(specialist.id, "core_memory", "owner_direct")).toBeNull();
    }),
  ),
);

it.effect("P1-4：project_task 线程禁止再开项目线程，权限投影也为 false", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const secretaryHome = yield* h.service.openHomeThread(secretary.id);
      const projectBot = yield* createProjectBot(h.service, "project-nested");
      const delegated = yield* h.service.ask({
        callerThreadId: secretaryHome.threadId,
        targetSlug: projectBot.slug,
        task: "项目任务委派",
        wait: false,
      });
      const taskThread = yield* h.service.projectLaunchThread({
        callerThreadId: delegated.threadId,
        task: "真实项目任务",
      });
      const lookup = yield* h.service.get({
        kind: "thread",
        threadId: taskThread.threadId,
      });
      expect(lookup.kind).toBe("thread");
      if (lookup.kind === "thread") {
        expect(lookup.permissions?.canLaunchProjectThread).toBe(false);
      }
      const nested = yield* h.service
        .projectLaunchThread({
          callerThreadId: taskThread.threadId,
          task: "无限自派",
        })
        .pipe(Effect.result);
      expect(nested._tag).toBe("Failure");
      if (nested._tag === "Failure") {
        expect(nested.failure.code).toBe("permission_denied");
      }
    }),
  ),
);

it.effect("P1-6：并发 openHomeThread 合并为同一线程", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const [first, second] = yield* Effect.all(
        [h.service.openHomeThread(secretary.id), h.service.openHomeThread(secretary.id)],
        { concurrency: "unbounded" },
      );
      expect(first.threadId).toBe(second.threadId);
      expect([first.created, second.created].filter(Boolean)).toHaveLength(1);
      expect(yield* Ref.get(h.launches)).toHaveLength(1);
    }),
  ),
);

it.effect("P1-9：listRuns 拒绝非法 limit 与 before 游标", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const badLimit = yield* h.service.listRuns({ limit: 0 }).pipe(Effect.result);
      expect(badLimit._tag).toBe("Failure");
      if (badLimit._tag === "Failure") expect(badLimit.failure.code).toBe("invalid_request");
      const tooLarge = yield* h.service.listRuns({ limit: 101 }).pipe(Effect.result);
      expect(tooLarge._tag).toBe("Failure");

      const badCursor = yield* h.service.listRuns({ before: "not-a-cursor" }).pipe(Effect.result);
      expect(badCursor._tag).toBe("Failure");
      if (badCursor._tag === "Failure") expect(badCursor.failure.code).toBe("invalid_request");

      const valid = yield* h.service
        .listRuns({ before: "2026-12-16T00:00:00.000Z|run-1" })
        .pipe(Effect.result);
      expect(valid._tag).toBe("Success");
    }),
  ),
);

it.effect("P1-5：并发 publish 下订阅首帧后按 revision 严格递增重放且不丢帧", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const events = yield* BotEvents.BotEvents;
      const secretary = yield* createSecretary(h.service);
      const collected = yield* Deferred.make<ReadonlyArray<BotStreamEvent>>();
      const snapshotSeen = yield* Deferred.make<void>();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const fiber = yield* h.service.subscribe().pipe(
            Stream.tap((event) =>
              event.type === "snapshot"
                ? Deferred.succeed(snapshotSeen, undefined).pipe(Effect.asVoid)
                : Effect.void,
            ),
            Stream.take(21),
            Stream.runCollect,
            Effect.flatMap((chunk) =>
              Deferred.succeed(collected, Array.from(chunk)).pipe(Effect.asVoid),
            ),
            Effect.forkScoped,
          );
          yield* Deferred.await(snapshotSeen);
          yield* Effect.forEach(
            Array.from({ length: 20 }),
            () => events.publish({ type: "bot.deleted", botId: secretary.id }),
            { concurrency: "unbounded" },
          );
          const all = yield* Deferred.await(collected);
          expect(all).toHaveLength(21);
          expect(all[0]?.type).toBe("snapshot");
          const revisions = all.map((event) => event.revision);
          for (let index = 1; index < revisions.length; index += 1) {
            expect(revisions[index]).toBe((revisions[index - 1] ?? 0) + 1);
          }
          yield* Fiber.interrupt(fiber);
        }),
      );
    }),
  ),
);

it.effect("create 支持预设头像，缺省时落回默认态", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const presetBot = yield* h.service.create({
        role: "specialist",
        slug: BotSlug.make("avatar-preset"),
        name: "预设头像",
        providerInstanceId: PROVIDER,
        model: "claude-sonnet-5-5",
        avatar: { kind: "preset", mascot: "owl", accent: "warning" },
      });
      expect(presetBot.avatar).toEqual({ kind: "preset", mascot: "owl", accent: "warning" });
      expect((yield* h.store.getBot(presetBot.id))?.avatar).toEqual({
        kind: "preset",
        mascot: "owl",
        accent: "warning",
      });
      const defaultBot = yield* createSpecialist(h.service, "avatar-default");
      expect(defaultBot.avatar).toEqual({ kind: "default" });
    }),
  ),
);

it.effect("update 支持 PNG/JPEG/WebP 上传并清理旧文件，广播不含 base64", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const bot = yield* createSpecialist(h.service, "avatar-upload");
      const uploads = [
        { mimeType: "image/png", bytes: pngBytes(64, 48, 2048) },
        { mimeType: "image/jpeg", bytes: jpegBytes(100, 80) },
        { mimeType: "image/webp", bytes: webpBytes(48, 64) },
      ] as const;
      let previousPath: string | null = null;
      for (const upload of uploads) {
        const updated = yield* h.service.update({
          botId: bot.id,
          avatar: { kind: "custom", dataUrl: dataUrl(upload.mimeType, upload.bytes) },
        });
        expect(updated.avatar.kind).toBe("custom");
        if (updated.avatar.kind !== "custom") continue;
        expect(updated.avatar.mimeType).toBe(upload.mimeType);
        expect(updated.avatar.revision).toMatch(/^[0-9a-f]{16}$/);
        const currentPath = avatarFilePath(h.stateDir, bot.id, updated.avatar);
        expect(yield* pathExists(currentPath)).toBe(true);
        const info = yield* Effect.promise(() => NodeFSP.stat(currentPath));
        expect(info.mode & 0o777).toBe(0o600);
        if (previousPath !== null) {
          expect(yield* pathExists(previousPath)).toBe(false);
        }
        previousPath = currentPath;
      }

      const spoofed = yield* h.service.update({
        botId: bot.id,
        avatar: {
          kind: "custom",
          dataUrl: dataUrl("text/plain", pngBytes(20, 20)),
        },
      });
      expect(spoofed.avatar).toMatchObject({ kind: "custom", mimeType: "image/png" });
      if (spoofed.avatar.kind !== "custom") throw new Error("Expected custom avatar");
      if (previousPath !== null) expect(yield* pathExists(previousPath)).toBe(false);
      const spoofedPath = avatarFilePath(h.stateDir, bot.id, spoofed.avatar);

      const preset = yield* h.service.update({
        botId: bot.id,
        avatar: { kind: "preset", mascot: "penguin", accent: "guest" },
      });
      expect(preset.avatar).toEqual({ kind: "preset", mascot: "penguin", accent: "guest" });
      expect(yield* pathExists(spoofedPath)).toBe(false);

      const uploadedAgain = yield* h.service.update({
        botId: bot.id,
        avatar: {
          kind: "custom",
          dataUrl: dataUrl("image/png", pngBytes(30, 30)),
        },
      });
      if (uploadedAgain.avatar.kind !== "custom") throw new Error("Expected custom avatar");
      const againPath = avatarFilePath(h.stateDir, bot.id, uploadedAgain.avatar);
      expect(yield* pathExists(againPath)).toBe(true);
      const reset = yield* h.service.update({
        botId: bot.id,
        avatar: { kind: "default" },
      });
      expect(reset.avatar).toEqual({ kind: "default" });
      expect(yield* pathExists(againPath)).toBe(false);

      const events = yield* Ref.get(h.captured);
      const updatedEvents = events.filter(
        (event) => event.type === "bot.updated" && event.bot.id === bot.id,
      );
      expect(updatedEvents.length).toBeGreaterThanOrEqual(uploads.length);
      const firstBase64 = Buffer.from(uploads[0].bytes).toString("base64");
      for (const event of updatedEvents) {
        const serialized = JSON.stringify(event);
        expect(serialized).not.toContain("data:");
        expect(serialized).not.toContain(firstBase64);
        if (event.type === "bot.updated") {
          expect(JSON.stringify(event.bot.avatar)).not.toContain("dataUrl");
        }
      }
    }),
  ),
);

it.effect("update 拒绝 SVG、GIF、超大字节、超 2048 尺寸与畸形头像", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const bot = yield* createSpecialist(h.service, "avatar-invalid");
      const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
      const gif = new TextEncoder().encode("GIF89a\u0001\u0000\u0001\u0000");
      const invalidInputs: ReadonlyArray<BotAvatarWriteInput> = [
        { kind: "custom", dataUrl: dataUrl("image/svg+xml", svg) },
        { kind: "custom", dataUrl: dataUrl("image/png", svg) },
        { kind: "custom", dataUrl: dataUrl("image/gif", gif) },
        {
          kind: "custom",
          dataUrl: dataUrl("image/png", pngBytes(16, 16, BOT_AVATAR_MAX_BYTES + 1)),
        },
        { kind: "custom", dataUrl: dataUrl("image/png", pngBytes(2049, 16)) },
        { kind: "custom", dataUrl: dataUrl("image/png", pngBytes(16, 2049)) },
        { kind: "custom", dataUrl: "data:image/png;base64," },
        { kind: "custom", dataUrl: "not-a-data-url" },
      ];
      for (const avatar of invalidInputs) {
        const result = yield* h.service.update({ botId: bot.id, avatar }).pipe(Effect.result);
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") {
          expect(result.failure.code).toBe("invalid_request");
          expect(result.failure.message.length).toBeGreaterThan(0);
        }
      }
      expect((yield* h.store.getBot(bot.id))?.avatar).toEqual({ kind: "default" });
      const directory = NodePath.join(h.stateDir, "bots", bot.id);
      const entries = yield* Effect.promise(() => NodeFSP.readdir(directory).catch(() => []));
      expect(entries).toEqual([]);
    }),
  ),
);

it.effect("删除 Bot 与删除审批通过时一并清理头像目录", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const secretary = yield* createSecretary(h.service);
      const secretaryHome = yield* h.service.openHomeThread(secretary.id);
      const direct = yield* createSpecialist(h.service, "avatar-delete");
      const directUpdated = yield* h.service.update({
        botId: direct.id,
        avatar: { kind: "custom", dataUrl: dataUrl("image/png", pngBytes(24, 24)) },
      });
      if (directUpdated.avatar.kind !== "custom") throw new Error("Expected custom avatar");
      const directPath = avatarFilePath(h.stateDir, direct.id, directUpdated.avatar);
      expect(yield* pathExists(directPath)).toBe(true);
      yield* h.service.delete(direct.id);
      expect(yield* pathExists(directPath)).toBe(false);
      expect(yield* pathExists(NodePath.join(h.stateDir, "bots", direct.id))).toBe(false);

      const target = yield* createSpecialist(h.service, "avatar-approval-delete");
      const approved = yield* h.service.update({
        botId: target.id,
        avatar: { kind: "custom", dataUrl: dataUrl("image/webp", webpBytes(40, 40)) },
      });
      if (approved.avatar.kind !== "custom") throw new Error("Expected custom avatar");
      const approvedPath = avatarFilePath(h.stateDir, target.id, approved.avatar);
      expect(yield* pathExists(approvedPath)).toBe(true);
      const approval = yield* h.service.deleteRequestBySecretary({
        callerThreadId: secretaryHome.threadId,
        targetSlug: target.slug,
        reason: "清理头像",
      });
      const resolved = yield* h.service.resolveDeleteApproval({
        approvalId: approval.id,
        decision: "approve",
      });
      expect(resolved.directoryCleaned).toBe(true);
      expect(yield* pathExists(approvedPath)).toBe(false);
      expect(yield* pathExists(NodePath.join(h.stateDir, "bots", target.id))).toBe(false);
    }),
  ),
);

it.effect("ensureSecretary 仅在新建时应用 initialAvatar，复用既有秘书时保持原头像", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const first = yield* h.service.ensureSecretary({
        initialAvatar: { kind: "preset", mascot: "beaver", accent: "success" },
      });
      expect(first.role).toBe("secretary");
      expect(first.avatar).toEqual({ kind: "preset", mascot: "beaver", accent: "success" });
      const second = yield* h.service.ensureSecretary({
        initialAvatar: { kind: "preset", mascot: "owl", accent: "info" },
      });
      expect(second.id).toBe(first.id);
      expect(second.avatar).toEqual({ kind: "preset", mascot: "beaver", accent: "success" });
      expect((yield* h.store.getBot(first.id))?.avatar).toEqual({
        kind: "preset",
        mascot: "beaver",
        accent: "success",
      });
      const third = yield* h.service.ensureSecretary();
      expect(third.id).toBe(first.id);
      expect(third.avatar).toEqual({ kind: "preset", mascot: "beaver", accent: "success" });
    }),
  ),
);

it.effect("ensureSecretary 新建秘书带自定义头像，已存在秘书再次调用不会覆盖原头像", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      const first = yield* h.service.ensureSecretary({
        initialAvatar: {
          kind: "custom",
          dataUrl: dataUrl("image/png", pngBytes(24, 24, 512)),
        },
      });
      expect(first.role).toBe("secretary");
      expect(first.avatar.kind).toBe("custom");
      if (first.avatar.kind !== "custom") throw new Error("Expected custom avatar");
      const originalAvatar = first.avatar;
      const originalPath = avatarFilePath(h.stateDir, first.id, originalAvatar);
      expect(yield* pathExists(originalPath)).toBe(true);

      const second = yield* h.service.ensureSecretary({
        initialAvatar: {
          kind: "custom",
          dataUrl: dataUrl("image/png", pngBytes(32, 32, 640)),
        },
      });
      expect(second.id).toBe(first.id);
      expect(second.avatar).toEqual(originalAvatar);
      expect((yield* h.store.getBot(first.id))?.avatar).toEqual(originalAvatar);
      expect(yield* pathExists(originalPath)).toBe(true);
      const botsDir = NodePath.join(h.stateDir, "bots");
      const botDirs = yield* Effect.promise(() => NodeFSP.readdir(botsDir));
      expect(botDirs).toEqual([first.id]);
      const files = yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(botsDir, first.id)));
      expect(files).toEqual([NodePath.basename(originalPath)]);
    }),
  ),
);

it.effect("P1-1：并发更新头像与绑定 Home 时两者都保留", () =>
  withHarness((h) =>
    Effect.gen(function* () {
      for (const index of [0, 1, 2]) {
        const bot = yield* createSpecialist(h.service, `avatar-home-race-${index}`);
        const [updated, home] = yield* Effect.all(
          [
            h.service.update({
              botId: bot.id,
              avatar: {
                kind: "custom",
                dataUrl: dataUrl("image/png", pngBytes(40 + index, 40, 256 + index * 8)),
              },
            }),
            h.service.openHomeThread(bot.id),
          ],
          { concurrency: "unbounded" },
        );
        expect(updated.avatar.kind).toBe("custom");
        if (updated.avatar.kind !== "custom") continue;
        const stored = yield* h.store.getBot(bot.id);
        expect(stored?.avatar).toEqual(updated.avatar);
        expect(stored?.homeThreadId).toBe(home.threadId);
        expect(h.registry.botById(bot.id)?.avatar).toEqual(updated.avatar);
        expect(h.registry.botById(bot.id)?.homeThreadId).toBe(home.threadId);
        expect(yield* pathExists(avatarFilePath(h.stateDir, bot.id, updated.avatar))).toBe(true);
      }
    }),
  ),
);

it.effect("P2-2：update 写库失败清理本次新建头像文件且不误删既有文件", () => {
  let failUpdate = false;
  return withHarness(
    (h) =>
      Effect.gen(function* () {
        const bot = yield* createSpecialist(h.service, "avatar-db-fail");
        const originalBytes = pngBytes(40, 40, 256);
        const original = yield* h.service.update({
          botId: bot.id,
          avatar: { kind: "custom", dataUrl: dataUrl("image/png", originalBytes) },
        });
        if (original.avatar.kind !== "custom") throw new Error("Expected custom avatar");
        const originalPath = avatarFilePath(h.stateDir, bot.id, original.avatar);
        const expectedFiles = [`${bot.id}/${NodePath.basename(originalPath)}`];
        expect(yield* pathExists(originalPath)).toBe(true);

        failUpdate = true;
        const failedNew = yield* Effect.exit(
          h.service.update({
            botId: bot.id,
            avatar: {
              kind: "custom",
              dataUrl: dataUrl("image/png", pngBytes(48, 48, 320)),
            },
          }),
        );
        expect(Exit.isFailure(failedNew)).toBe(true);
        expect(yield* pathExists(originalPath)).toBe(true);
        expect(yield* listAvatarFiles(h.stateDir)).toEqual(expectedFiles);
        expect((yield* h.store.getBot(bot.id))?.avatar).toEqual(original.avatar);
        expect(h.registry.botById(bot.id)?.avatar).toEqual(original.avatar);

        const failedSameRevision = yield* Effect.exit(
          h.service.update({
            botId: bot.id,
            avatar: { kind: "custom", dataUrl: dataUrl("image/png", originalBytes) },
          }),
        );
        expect(Exit.isFailure(failedSameRevision)).toBe(true);
        expect(yield* pathExists(originalPath)).toBe(true);
        expect(yield* listAvatarFiles(h.stateDir)).toEqual(expectedFiles);
      }),
    {
      decorateStore: (store) => ({
        ...store,
        updateBot: (bot) =>
          failUpdate ? Effect.die(new Error("模拟更新写库失败")) : store.updateBot(bot),
      }),
    },
  );
});

it.effect("P2-2：ensureSecretary 写库异常清理本次新建头像文件", () => {
  let failInsert = false;
  return withHarness(
    (h) =>
      Effect.gen(function* () {
        failInsert = true;
        const failed = yield* Effect.exit(
          h.service.ensureSecretary({
            initialAvatar: {
              kind: "custom",
              dataUrl: dataUrl("image/png", pngBytes(24, 24, 384)),
            },
          }),
        );
        expect(Exit.isFailure(failed)).toBe(true);
        expect(yield* listAvatarFiles(h.stateDir)).toEqual([]);
        failInsert = false;
        const secretary = yield* h.service.ensureSecretary();
        expect(secretary.role).toBe("secretary");
      }),
    {
      decorateStore: (store) => ({
        ...store,
        insertBot: (bot) =>
          failInsert ? Effect.die(new Error("模拟插入失败")) : store.insertBot(bot),
      }),
    },
  );
});

it.effect("P2-3：并发 ensureSecretary 唯一冲突后复用已有秘书并清理败者临时头像", () => {
  const topGate = Deferred.makeUnsafe<void>();
  const createGate = Deferred.makeUnsafe<void>();
  const slugGate = Deferred.makeUnsafe<void>();
  let secretaryChecks = 0;
  let slugChecks = 0;
  return withHarness(
    (h) =>
      Effect.gen(function* () {
        const [first, second] = yield* Effect.all(
          [
            h.service.ensureSecretary({
              initialAvatar: {
                kind: "custom",
                dataUrl: dataUrl("image/png", pngBytes(24, 24, 512)),
              },
            }),
            h.service.ensureSecretary({
              initialAvatar: {
                kind: "custom",
                dataUrl: dataUrl("image/png", pngBytes(32, 32, 640)),
              },
            }),
          ],
          { concurrency: "unbounded" },
        );
        expect(first.id).toBe(second.id);
        expect(first.avatar).toEqual(second.avatar);
        expect(first.avatar.kind).toBe("custom");
        if (first.avatar.kind !== "custom") return;
        expect((yield* h.store.getBot(first.id))?.avatar).toEqual(first.avatar);
        const expectedPath = avatarFilePath(h.stateDir, first.id, first.avatar);
        expect(yield* pathExists(expectedPath)).toBe(true);
        expect(yield* listAvatarFiles(h.stateDir)).toEqual([
          `${first.id}/${NodePath.basename(expectedPath)}`,
        ]);
        expect(h.registry.botById(first.id)?.avatar).toEqual(first.avatar);
        expect(h.registry.bots()).toHaveLength(1);
      }),
    {
      decorateStore: (store) => ({
        ...store,
        listBots: (input) => {
          if (input.role === "secretary") {
            secretaryChecks += 1;
            if (secretaryChecks <= 2) {
              if (secretaryChecks === 2) Deferred.doneUnsafe(topGate, Effect.void);
              return Deferred.await(topGate).pipe(Effect.andThen(store.listBots(input)));
            }
            if (secretaryChecks <= 4) {
              if (secretaryChecks === 4) Deferred.doneUnsafe(createGate, Effect.void);
              return Deferred.await(createGate).pipe(Effect.andThen(store.listBots(input)));
            }
          }
          return store.listBots(input);
        },
        getBotBySlug: (slug) => {
          slugChecks += 1;
          if (slugChecks <= 2) {
            if (slugChecks === 2) Deferred.doneUnsafe(slugGate, Effect.void);
            return Deferred.await(slugGate).pipe(Effect.andThen(store.getBotBySlug(slug)));
          }
          return store.getBotBySlug(slug);
        },
      }),
    },
  );
});
