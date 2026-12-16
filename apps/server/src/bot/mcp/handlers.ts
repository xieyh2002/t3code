import { type BotCreateInput, type BotUpdateInput } from "../BotService.ts";
import {
  type BotMcpInput,
  type BotMcpResult,
  BotFailure,
  type BotMemoryDocument,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { fencingLinkOrigin } from "../../mcp/linkOrigin.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as BotService from "../BotService.ts";
import { BotToolkit } from "./tools.ts";

const invalid = (message: string) => new BotFailure({ code: "invalid_request", message });

const assertSecretaryCaller = (
  caller: BotService.ResolvedBotCaller,
): Effect.Effect<void, BotFailure> =>
  caller.bot?.role === "secretary" && caller.trust === "owner_direct"
    ? Effect.void
    : Effect.fail(
        new BotFailure({
          code: "permission_denied",
          message: "该操作仅秘书 Bot 的直聊会话可执行。",
        }),
      );

const assertUnfencedLink = (
  scope: McpInvocationContext.McpInvocationScope,
): Effect.Effect<void, BotFailure> =>
  fencingLinkOrigin({ scope, caller: undefined }) === undefined
    ? Effect.void
    : Effect.fail(
        new BotFailure({
          code: "permission_denied",
          message: "受限的跨环境链接会话不能管理 Bot。",
        }),
      );

const summarizeMemory = (documents: ReadonlyArray<BotMemoryDocument>): string =>
  documents.map((document) => `${document.file}=${document.bytes}B`).join("，");

export const dispatch = Effect.fn("BotMcp.dispatch")(function* (input: BotMcpInput) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread = scope.thread;
  if (thread === undefined) {
    return yield* new BotFailure({ code: "not_found", message: "bot 工具需要线程身份。" });
  }
  const service = yield* BotService.BotService;
  const callerThreadId = thread.threadId;
  const caller = yield* service.resolveCaller(callerThreadId);
  const callerTrust = caller.bot === null ? undefined : caller.trust;

  switch (input.action) {
    case "catalog": {
      const bots = yield* service.catalog();
      return {
        action: "catalog",
        summary: `共 ${bots.length} 个已启用的 Bot。`,
        bots,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "ask": {
      if (input.bot === undefined) return yield* invalid("缺少 bot。");
      if (input.task === undefined || input.task.trim().length === 0) {
        return yield* invalid("缺少 task。");
      }
      const result = yield* service.ask({
        callerThreadId,
        targetSlug: input.bot,
        task: input.task,
        wait: input.wait ?? true,
      });
      return {
        action: "ask",
        summary: `已委托 ${input.bot}，运行 ${result.run.id}（${result.run.status}）。`,
        run: result.run,
        threadId: result.threadId,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "run_status": {
      if (input.runId === undefined) return yield* invalid("缺少 runId。");
      const run = yield* service.runStatus({ callerThreadId, runId: input.runId });
      return {
        action: "run_status",
        summary: `运行 ${run.id} 状态：${run.status}。`,
        run,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "memory_read": {
      const memory = yield* service.memoryReadFor({
        callerThreadId,
        ...(input.bot === undefined ? {} : { botSlug: input.bot }),
        ...(input.memoryFile === undefined ? {} : { file: input.memoryFile }),
      });
      return {
        action: "memory_read",
        summary: `读取记忆：${summarizeMemory(memory)}。`,
        memory,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "memory_write_core": {
      if (input.content === undefined) return yield* invalid("缺少 content。");
      const memory = yield* service.memoryWriteCoreFor({
        callerThreadId,
        content: input.content,
        ...(input.bot === undefined ? {} : { botSlug: input.bot }),
      });
      return {
        action: "memory_write_core",
        summary: `核心记忆已更新：${summarizeMemory(memory)}。`,
        memory,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "memory_append_learning": {
      if (input.content === undefined) return yield* invalid("缺少 content。");
      const memory = yield* service.appendLearningFor({
        callerThreadId,
        content: input.content,
        ...(input.bot === undefined ? {} : { botSlug: input.bot }),
      });
      return {
        action: "memory_append_learning",
        summary: "已追加一条实用经验。",
        memory,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "soul_update": {
      if (input.content === undefined) return yield* invalid("缺少 content。");
      const memory = yield* service.soulUpdateFor({
        callerThreadId,
        content: input.content,
        ...(input.bot === undefined ? {} : { botSlug: input.bot }),
      });
      return {
        action: "soul_update",
        summary: "人格与身份边界已更新。",
        memory,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "project_launch_thread": {
      if (input.task === undefined || input.task.trim().length === 0) {
        return yield* invalid("缺少 task。");
      }
      const result = yield* service.projectLaunchThread({
        callerThreadId,
        task: input.task,
        ...(input.workspace === undefined ? {} : { workspace: input.workspace }),
        ...(input.baseRef === undefined ? {} : { baseRef: input.baseRef }),
        ...(input.branch === undefined ? {} : { branch: input.branch }),
      });
      return {
        action: "project_launch_thread",
        summary: `已在所属项目内开线程 ${result.threadId}。`,
        run: result.run,
        threadId: result.threadId,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "bot_create": {
      yield* assertSecretaryCaller(caller);
      yield* assertUnfencedLink(scope);
      if (input.role === undefined) return yield* invalid("缺少 role。");
      if (input.slug === undefined) return yield* invalid("缺少 slug。");
      if (input.name === undefined) return yield* invalid("缺少 name。");
      if (input.model === undefined) return yield* invalid("缺少 model。");
      const providerInstanceId = input.providerInstanceId ?? caller.bot?.providerInstanceId;
      if (providerInstanceId === undefined) return yield* invalid("缺少 providerInstanceId。");
      const spec: BotCreateInput = {
        role: input.role,
        slug: input.slug,
        name: input.name,
        providerInstanceId,
        model: input.model,
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.options === undefined ? {} : { options: input.options }),
        ...(input.runtimeMode === undefined ? {} : { runtimeMode: input.runtimeMode }),
        ...(input.interactionMode === undefined ? {} : { interactionMode: input.interactionMode }),
        ...(input.mcpServers === undefined ? {} : { mcpServers: input.mcpServers }),
        ...(input.exclusiveMcpServers === undefined
          ? {}
          : { exclusiveMcpServers: input.exclusiveMcpServers }),
      };
      const bot = yield* service.createBySecretary({ callerThreadId, spec });
      return {
        action: "bot_create",
        summary: `已创建 Bot「${bot.name}」（${bot.slug}）。`,
        bot,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "bot_update": {
      yield* assertSecretaryCaller(caller);
      yield* assertUnfencedLink(scope);
      if (input.bot === undefined) return yield* invalid("缺少 bot。");
      const patch: Omit<BotUpdateInput, "botId"> = {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
        ...(input.providerInstanceId === undefined
          ? {}
          : { providerInstanceId: input.providerInstanceId }),
        ...(input.model === undefined ? {} : { model: input.model }),
        ...(input.options === undefined ? {} : { options: input.options }),
        ...(input.runtimeMode === undefined ? {} : { runtimeMode: input.runtimeMode }),
        ...(input.interactionMode === undefined ? {} : { interactionMode: input.interactionMode }),
        ...(input.mcpServers === undefined ? {} : { mcpServers: input.mcpServers }),
        ...(input.exclusiveMcpServers === undefined
          ? {}
          : { exclusiveMcpServers: input.exclusiveMcpServers }),
      };
      const bot = yield* service.updateBySecretary({
        callerThreadId,
        botSlug: input.bot,
        patch,
      });
      return {
        action: "bot_update",
        summary: `已更新 Bot「${bot.name}」。`,
        bot,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
    case "bot_delete_request": {
      yield* assertSecretaryCaller(caller);
      yield* assertUnfencedLink(scope);
      if (input.bot === undefined) return yield* invalid("缺少 bot。");
      const approval = yield* service.deleteRequestBySecretary({
        callerThreadId,
        targetSlug: input.bot,
        reason: input.reason ?? "",
      });
      return {
        action: "bot_delete_request",
        summary: `已创建删除审批 ${approval.id}，等待人类在 UI 确认。`,
        approval,
        ...(callerTrust === undefined ? {} : { callerTrust }),
      } as BotMcpResult;
    }
  }
});

export const layer = McpToolAccess.toLayer(BotToolkit, {
  bot: McpToolAccess.actsAsCaller(dispatch),
});
