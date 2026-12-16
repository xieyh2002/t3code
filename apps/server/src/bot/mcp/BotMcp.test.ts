import { expect, it } from "@effect/vitest";
import {
  type BotMcpInput,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as BotService from "../BotService.ts";
import {
  type BotHarness,
  createProjectBot,
  createSecretary,
  createSpecialist,
  seedThread,
  withHarness,
} from "../testkit.ts";
import * as BotHandlers from "./handlers.ts";
import { dispatch } from "./handlers.ts";
import { BotToolkit } from "./tools.ts";

const scopeFor = (threadId: string): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("env:test"),
  requestNamespace: `provider:${threadId}`,
  thread: {
    threadId: ThreadId.make(threadId),
    providerSessionId: `provider:${threadId}`,
    providerInstanceId: ProviderInstanceId.make("claude"),
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
});

const call = (threadId: string, input: BotMcpInput) =>
  dispatch(input).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, scopeFor(threadId)),
    Effect.provideService(
      ThreadManagement.ThreadManagementService,
      {} as ThreadManagement.ThreadManagementService["Service"],
    ),
  );

const makeSetup = (h: BotHarness) =>
  Effect.gen(function* () {
    const secretary = yield* createSecretary(h.service);
    const secretaryHome = yield* h.service.openHomeThread(secretary.id);
    const specialist = yield* createSpecialist(h.service, "colab");
    const specialistHome = yield* h.service.openHomeThread(specialist.id);
    const projectBot = yield* createProjectBot(h.service, "project-x");
    const projectHome = yield* h.service.openHomeThread(projectBot.id);
    const otherSpecialist = yield* createSpecialist(h.service, "drive");
    const otherHome = yield* h.service.openHomeThread(otherSpecialist.id);

    const delegatedSpec = yield* h.service.ask({
      callerThreadId: ThreadId.make("ordinary-thread"),
      targetSlug: specialist.slug,
      task: "委托任务",
      wait: false,
    });
    const delegatedProject = yield* h.service.ask({
      callerThreadId: secretaryHome.threadId,
      targetSlug: projectBot.slug,
      task: "秘书派活给项目 Bot",
      wait: false,
    });
    yield* seedThread(h.store, h.registry, {
      threadId: "secretary-delegated",
      botId: secretary.id,
      bindingKind: "delegated_run",
      callerTrust: "delegated",
      callerThreadId: "ordinary-thread",
      callerBotId: null,
    });
    return {
      h,
      secretary,
      secretaryHome: secretaryHome.threadId,
      secretaryDelegated: ThreadId.make("secretary-delegated"),
      specialist,
      specialistHome: specialistHome.threadId,
      projectBot,
      projectHome: projectHome.threadId,
      otherSpecialist,
      otherHome: otherHome.threadId,
      delegatedSpec,
      delegatedProject,
      ordinary: ThreadId.make("ordinary-thread"),
    };
  });

type Setup = Effect.Success<ReturnType<typeof makeSetup>>;

const withSetup = <A, E>(body: (s: Setup) => Effect.Effect<A, E, BotService.BotService>) =>
  withHarness((h) =>
    Effect.gen(function* () {
      const built = yield* makeSetup(h);
      return yield* body(built);
    }),
  );

const identities = (s: Setup) =>
  [
    { name: "ordinary", threadId: s.ordinary },
    { name: "secretary owner", threadId: s.secretaryHome },
    { name: "secretary delegated", threadId: s.secretaryDelegated },
    { name: "project owner", threadId: s.projectHome },
    { name: "project delegated", threadId: s.delegatedProject.threadId },
    { name: "specialist owner", threadId: s.specialistHome },
    { name: "specialist delegated", threadId: s.delegatedSpec.threadId },
  ] as const;

const botIdentities = (s: Setup) => identities(s).filter((entry) => entry.name !== "ordinary");

it.effect("catalog：所有身份都可调用", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      for (const identity of identities(s)) {
        const result = yield* call(identity.threadId, { action: "catalog" });
        expect(result.action).toBe("catalog");
        expect(result.bots?.length).toBeGreaterThanOrEqual(4);
      }
    }),
  ),
);

it.effect("ask：按身份矩阵校验目标角色与递归限制", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      // 允许：普通会话 / 各 Bot 直聊与非委托态 -> 专业 Bot。
      const allowed: Array<readonly [string, string]> = [
        [s.ordinary, s.otherSpecialist.slug],
        [s.secretaryHome, s.otherSpecialist.slug],
        [s.secretaryHome, s.projectBot.slug],
        [s.secretaryDelegated, s.otherSpecialist.slug],
        [s.projectHome, s.otherSpecialist.slug],
        [s.delegatedProject.threadId, s.otherSpecialist.slug],
        [s.specialistHome, s.otherSpecialist.slug],
      ];
      for (const [threadId, target] of allowed) {
        const result = yield* call(threadId, {
          action: "ask",
          bot: target,
          task: "任务",
          wait: false,
        });
        expect(result.action).toBe("ask");
        expect(result.run?.status).toBe("queued");
      }

      // 专业 Bot 的委托运行禁止 ask。
      const denied = yield* call(s.delegatedSpec.threadId, {
        action: "ask",
        bot: s.otherSpecialist.slug,
        task: "递归",
        wait: false,
      }).pipe(Effect.result);
      expect(denied._tag).toBe("Failure");
      if (denied._tag === "Failure") expect(denied.failure.code).toBe("permission_denied");

      // 普通会话不能委托项目 Bot。
      const wrongTarget = yield* call(s.ordinary, {
        action: "ask",
        bot: s.projectBot.slug,
        task: "越权",
        wait: false,
      }).pipe(Effect.result);
      expect(wrongTarget._tag).toBe("Failure");
      if (wrongTarget._tag === "Failure") {
        expect(wrongTarget.failure.code).toBe("permission_denied");
      }
    }),
  ),
);

it.effect("run_status：普通会话只能查自己发起的运行，秘书可查全部", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      const own = yield* call(s.ordinary, {
        action: "run_status",
        runId: s.delegatedSpec.run.id,
      });
      expect(own.run?.id).toBe(s.delegatedSpec.run.id);
      const other = yield* call(s.otherHome, {
        action: "run_status",
        runId: s.delegatedSpec.run.id,
      }).pipe(Effect.result);
      expect(other._tag).toBe("Failure");
      if (other._tag === "Failure") expect(other.failure.code).toBe("permission_denied");
      const asSecretary = yield* call(s.secretaryHome, {
        action: "run_status",
        runId: s.delegatedSpec.run.id,
      });
      expect(asSecretary.run?.id).toBe(s.delegatedSpec.run.id);
      const asDelegated = yield* call(s.delegatedSpec.threadId, {
        action: "run_status",
        runId: s.delegatedSpec.run.id,
      });
      expect(asDelegated.run?.id).toBe(s.delegatedSpec.run.id);
    }),
  ),
);

it.effect("memory_read：普通会话被拒，所有 Bot 身份可读", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      const denied = yield* call(s.ordinary, { action: "memory_read" }).pipe(Effect.result);
      expect(denied._tag).toBe("Failure");
      if (denied._tag === "Failure") expect(denied.failure.code).toBe("permission_denied");
      for (const identity of botIdentities(s)) {
        const result = yield* call(identity.threadId, { action: "memory_read" });
        expect(result.action).toBe("memory_read");
        expect(result.memory).toHaveLength(3);
      }
    }),
  ),
);

it.effect("memory_write_core / soul_update：仅用户直聊可写，委托运行硬拒", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      const deniedOrdinary = yield* call(s.ordinary, {
        action: "memory_write_core",
        content: "x",
      }).pipe(Effect.result);
      expect(deniedOrdinary._tag).toBe("Failure");

      const allowed = [s.secretaryHome, s.projectHome, s.specialistHome];
      for (const threadId of allowed) {
        const core = yield* call(threadId, {
          action: "memory_write_core",
          content: "直聊写入核心",
        });
        expect(core.memory?.find((doc) => doc.file === "core_memory")?.content).toBe(
          "直聊写入核心",
        );
        const soul = yield* call(threadId, { action: "soul_update", content: "直聊更新人格" });
        expect(soul.memory?.find((doc) => doc.file === "soul")?.content).toBe("直聊更新人格");
      }

      const deniedDelegated = [
        s.secretaryDelegated,
        s.delegatedProject.threadId,
        s.delegatedSpec.threadId,
      ];
      for (const threadId of deniedDelegated) {
        const core = yield* call(threadId, {
          action: "memory_write_core",
          content: "委托偷写",
        }).pipe(Effect.result);
        expect(core._tag).toBe("Failure");
        if (core._tag === "Failure") expect(core.failure.code).toBe("permission_denied");
        const soul = yield* call(threadId, {
          action: "soul_update",
          content: "委托改人格",
        }).pipe(Effect.result);
        expect(soul._tag).toBe("Failure");
        if (soul._tag === "Failure") expect(soul.failure.code).toBe("permission_denied");
      }
    }),
  ),
);

it.effect("memory_append_learning：所有 Bot 身份可追加，普通会话被拒", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      const denied = yield* call(s.ordinary, {
        action: "memory_append_learning",
        content: "x",
      }).pipe(Effect.result);
      expect(denied._tag).toBe("Failure");
      for (const identity of botIdentities(s)) {
        const result = yield* call(identity.threadId, {
          action: "memory_append_learning",
          content: "跨任务通用经验",
        });
        expect(result.action).toBe("memory_append_learning");
        expect(result.memory?.find((doc) => doc.file === "learnings")?.content).toContain(
          "跨任务通用经验",
        );
      }
    }),
  ),
);

it.effect("project_launch_thread：仅项目 Bot（直聊与委托）可开项目线程", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      const projectResult = yield* call(s.projectHome, {
        action: "project_launch_thread",
        task: "项目内开工",
        workspace: "root",
      });
      expect(projectResult.threadId).toBeDefined();
      const delegatedResult = yield* call(s.delegatedProject.threadId, {
        action: "project_launch_thread",
        task: "委托态开项目线程",
      });
      expect(delegatedResult.threadId).toBeDefined();

      const denied = [
        s.ordinary,
        s.secretaryHome,
        s.secretaryDelegated,
        s.specialistHome,
        s.delegatedSpec.threadId,
      ];
      for (const threadId of denied) {
        const result = yield* call(threadId, {
          action: "project_launch_thread",
          task: "越权",
        }).pipe(Effect.result);
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") expect(result.failure.code).toBe("permission_denied");
      }
    }),
  ),
);

it.effect("bot_create / bot_update：仅秘书 Bot 的直聊会话可执行", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      const created = yield* call(s.secretaryHome, {
        action: "bot_create",
        role: "specialist",
        slug: "new-bot" as never,
        name: "新专家",
        description: "由秘书创建",
        model: "claude-sonnet-5-5",
      });
      expect(created.bot?.slug).toBe("new-bot");
      expect(created.bot?.createdBy).toBe("secretary");

      const updated = yield* call(s.secretaryHome, {
        action: "bot_update",
        bot: created.bot?.slug,
        name: "改名后的专家",
      });
      expect(updated.bot?.name).toBe("改名后的专家");

      const disabled = yield* call(s.secretaryHome, {
        action: "bot_update",
        bot: created.bot?.slug,
        enabled: false,
      });
      expect(disabled.bot?.enabled).toBe(false);
      const reEnabled = yield* call(s.secretaryHome, {
        action: "bot_update",
        bot: created.bot?.slug,
        enabled: true,
      });
      expect(reEnabled.bot?.enabled).toBe(true);

      const deniedCreate = [
        s.ordinary,
        s.secretaryDelegated,
        s.projectHome,
        s.delegatedProject.threadId,
        s.specialistHome,
        s.delegatedSpec.threadId,
      ];
      for (const threadId of deniedCreate) {
        const result = yield* call(threadId, {
          action: "bot_create",
          role: "specialist",
          slug: "forbidden-bot" as never,
          name: "越权",
          model: "claude-sonnet-5-5",
        }).pipe(Effect.result);
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") expect(result.failure.code).toBe("permission_denied");
      }
      for (const threadId of deniedCreate) {
        const result = yield* call(threadId, {
          action: "bot_update",
          bot: s.otherSpecialist.slug,
          name: "越权改名",
        }).pipe(Effect.result);
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") expect(result.failure.code).toBe("permission_denied");
      }
    }),
  ),
);

it.effect("bot_delete_request：仅秘书直聊可发起，不得自删、不得重复挂起", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      const self = yield* call(s.secretaryHome, {
        action: "bot_delete_request",
        bot: s.secretary.slug,
        reason: "自删",
      }).pipe(Effect.result);
      expect(self._tag).toBe("Failure");
      if (self._tag === "Failure") expect(self.failure.code).toBe("self_delete_forbidden");

      const request = yield* call(s.secretaryHome, {
        action: "bot_delete_request",
        bot: s.otherSpecialist.slug,
        reason: "不再需要",
      });
      expect(request.approval?.status).toBe("pending");
      // 审批门禁：只创建记录，绝不立即删除。
      expect(yield* s.h.store.getBot(s.otherSpecialist.id)).not.toBeNull();

      const duplicate = yield* call(s.secretaryHome, {
        action: "bot_delete_request",
        bot: s.otherSpecialist.slug,
        reason: "重复",
      }).pipe(Effect.result);
      expect(duplicate._tag).toBe("Failure");
      if (duplicate._tag === "Failure") expect(duplicate.failure.code).toBe("approval_pending");

      const denied = [
        s.ordinary,
        s.secretaryDelegated,
        s.projectHome,
        s.delegatedProject.threadId,
        s.specialistHome,
        s.delegatedSpec.threadId,
      ];
      for (const threadId of denied) {
        const result = yield* call(threadId, {
          action: "bot_delete_request",
          bot: s.otherSpecialist.slug,
          reason: "越权",
        }).pipe(Effect.result);
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") expect(result.failure.code).toBe("permission_denied");
      }
    }),
  ),
);

interface ShellModes {
  readonly runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
  readonly interactionMode: "default" | "plan";
  readonly linkOrigin?: {
    readonly sessionId: string;
    readonly label: string;
    readonly access?: string;
  };
}

const liveShell = (threadId: string, modes: ShellModes) =>
  ({
    id: ThreadId.make(threadId),
    projectId: ProjectId.make("project:1"),
    runtimeMode: modes.runtimeMode,
    interactionMode: modes.interactionMode,
    archivedAt: null,
    deletedAt: null,
    activeRunId: "run-live",
    providerInstanceId: ProviderInstanceId.make("claude"),
    pendingBackgroundTasks: [],
    ...(modes.linkOrigin === undefined ? {} : { linkOrigin: modes.linkOrigin }),
  }) as never;

const layerCall = (
  threadId: string,
  input: BotMcpInput,
  shells: ReadonlyMap<string, ShellModes>,
  client?: McpInvocationContext.McpClientCaller,
) =>
  Effect.gen(function* () {
    const built = yield* BotToolkit.pipe(
      Effect.provide(McpToolAccess.HandlersLayer.layer(BotHandlers.layer)),
    );
    const last = yield* built
      .handle("bot", input as never)
      .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption));
    return last.result;
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, {
      ...scopeFor(threadId),
      ...(client === undefined ? {} : { client }),
    }),
    Effect.provideService(ThreadManagement.ThreadManagementService, {
      getThreadShell: (id: ThreadId) => {
        const modes = shells.get(id);
        return Effect.succeed(modes === undefined ? null : liveShell(id, modes));
      },
    } as never),
  );

it.effect("真实 BotHandlers.layer：拒绝越权模式升级与受限链接的秘书管理动作", () =>
  withSetup((s) =>
    Effect.gen(function* () {
      const broadSpec = yield* s.h.service.create({
        role: "specialist",
        slug: "layer-broad" as never,
        name: "宽权限专家",
        providerInstanceId: "claude" as never,
        model: "claude-sonnet-5-5",
        runtimeMode: "full-access",
      });

      const shells = new Map<string, ShellModes>([
        [s.secretaryHome, { runtimeMode: "approval-required", interactionMode: "default" }],
        [s.otherHome, { runtimeMode: "approval-required", interactionMode: "default" }],
      ]);

      // 秘书直聊（approval-required）委托 full-access 专业 Bot：真实层上必须拒绝。
      const escalated = yield* layerCall(
        s.secretaryHome,
        {
          action: "ask",
          bot: broadSpec.slug,
          task: "越权升级",
          wait: false,
        },
        shells,
      );
      expect(escalated).toMatchObject({ code: "permission_denied" });

      // 受限跨环境链接的秘书直聊不能创建/修改/请求删除 Bot。
      shells.set(s.secretaryHome, {
        runtimeMode: "approval-required",
        interactionMode: "default",
        linkOrigin: { sessionId: "link-sec", label: "Remote", access: "auto" },
      });
      yield* Ref.update(s.h.threadModes, (map) =>
        new Map(map).set(s.secretaryHome, {
          runtimeMode: "approval-required",
          interactionMode: "default",
          linkOrigin: { sessionId: "link-sec", label: "Remote", access: "auto" },
        }),
      );
      const createDenied = yield* layerCall(
        s.secretaryHome,
        {
          action: "bot_create",
          role: "specialist",
          slug: "layer-linked" as never,
          name: "链接创建",
          model: "claude-sonnet-5-5",
        },
        shells,
      );
      expect(createDenied).toMatchObject({ code: "permission_denied" });
      const updateDenied = yield* layerCall(
        s.secretaryHome,
        {
          action: "bot_update",
          bot: s.otherSpecialist.slug,
          name: "链接改名",
        },
        shells,
      );
      expect(updateDenied).toMatchObject({ code: "permission_denied" });
      const deleteDenied = yield* layerCall(
        s.secretaryHome,
        {
          action: "bot_delete_request",
          bot: s.otherSpecialist.slug,
          reason: "链接删除",
        },
        shells,
      );
      expect(deleteDenied).toMatchObject({ code: "permission_denied" });

      // 无链接来源的线程，但调用来自受限跨环境链接客户端：同样拒绝。
      shells.set(s.secretaryHome, {
        runtimeMode: "approval-required",
        interactionMode: "default",
      });
      yield* Ref.update(s.h.threadModes, (map) => {
        const next = new Map(map);
        next.delete(s.secretaryHome);
        return next;
      });
      const clientDenied = yield* layerCall(
        s.secretaryHome,
        {
          action: "bot_create",
          role: "specialist",
          slug: "layer-client" as never,
          name: "链接客户端创建",
          model: "claude-sonnet-5-5",
        },
        shells,
        { sessionId: "link-client", label: "Remote", access: "auto", linked: true },
      );
      expect(clientDenied).toMatchObject({ code: "permission_denied" });
    }),
  ),
);
