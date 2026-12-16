import type {
  AgentToolsList,
  ProjectId,
  ResolvedMcpServer,
  ServerSettings,
  ThreadId,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { agentTools, resolveAgentTools } from "../mcp/resolveAgentTools.ts";
import * as BotRegistry from "./BotRegistry.ts";
import * as BotStore from "./BotStore.ts";

export interface BotMcpFilterInput {
  readonly threadId: ThreadId;
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly toolOverrides?: ThreadToolOverrides | undefined;
  readonly tools: McpProviderSessionTools;
}

/**
 * 独占 MCP 过滤（§12）：专业 Bot 的 `exclusiveMcpServers` 默认不在普通会话里出现，
 * 只有它自己的会话、或用户在线程 `toolOverrides.mcpServers[name] === true` 时可见。
 * 过滤后用 `agentTools` 重算 `fingerprint`，绝不手写。
 */
export class BotMcpFilter extends Context.Service<
  BotMcpFilter,
  {
    readonly apply: (input: BotMcpFilterInput) => Effect.Effect<McpProviderSessionTools>;
  }
>()("t3/bot/BotMcpFilter") {}

const make = Effect.gen(function* () {
  const store = yield* BotStore.BotStore;
  const registry = yield* BotRegistry.BotRegistry;

  const apply: BotMcpFilter["Service"]["apply"] = Effect.fn("BotMcpFilter.apply")(
    function* (input) {
      const enabled = yield* store.listBots({});
      const specialists = enabled.filter((bot) => bot.role === "specialist");
      const hidden = new Set(specialists.flatMap((bot) => bot.exclusiveMcpServers));

      const binding = registry.bindingByThread(input.threadId);
      const boundBot = binding === null ? null : (registry.botById(binding.botId) ?? null);
      const own = new Set(boundBot?.mcpServers ?? []);
      // 普通会话且全局没有独占 MCP：工具面天然一致，零分配直接返回。
      if (binding === null && hidden.size === 0) return input.tools;

      const forceOn = (name: string): boolean => input.toolOverrides?.mcpServers?.[name] === true;
      // 用户在线程里显式关掉的服务器，任何补齐都不能把它重新强加回来。
      const explicitOff = (name: string): boolean =>
        input.toolOverrides?.mcpServers?.[name] === false;

      let changed = false;
      const kept: Array<ResolvedMcpServer> = [];
      for (const server of input.tools.servers) {
        const isOwn = binding !== null && own.has(server.name);
        if (explicitOff(server.name)) {
          if (!forceOn(server.name)) {
            changed = true;
            continue;
          }
        }
        if (isOwn || !hidden.has(server.name) || forceOn(server.name)) {
          kept.push(server);
        } else {
          changed = true;
        }
      }

      if (boundBot !== null) {
        const configured = resolveProjectSettings(input.settings, input.projectId).settings
          .mcpServers;
        const present = new Set(kept.map((server) => server.name));
        for (const name of own) {
          if (present.has(name) || explicitOff(name)) continue;
          const server = configured[name];
          if (server?.transport === undefined) continue;
          kept.push({ name, transport: server.transport });
          present.add(name);
          changed = true;
        }
      }

      if (!changed) return input.tools;
      const servers = kept.toSorted((left, right) => left.name.localeCompare(right.name));
      return agentTools(servers, input.tools.disabledSkills, input.tools.disabledAgentMcpServers);
    },
  );

  return BotMcpFilter.of({ apply });
});

export const layer = Layer.effect(BotMcpFilter, make);

/** 未提供 Bot layer 时原样返回（0 行为变化）。 */
export const applyOptional = (
  filter: Option.Option<BotMcpFilter["Service"]>,
  input: BotMcpFilterInput,
): Effect.Effect<McpProviderSessionTools> =>
  Option.isNone(filter)
    ? Effect.succeed(input.tools)
    : filter.value.apply(input).pipe(Effect.orElseSucceed(() => input.tools));

/**
 * 供 `McpGatewayHttp` 使用：按当前线程重算过滤后的工具面。
 * 未提供 Bot layer 时返回 `undefined`，网关继续走原有 `resolveAgentTools` 校验。
 */
export const gatewayTools = (
  filter: Option.Option<BotMcpFilter["Service"]>,
  input: {
    readonly threadId: ThreadId;
    readonly settings: ServerSettings;
    readonly thread: {
      readonly projectId: ProjectId | null;
      readonly toolOverrides?: ThreadToolOverrides | undefined;
    } | null;
  },
): Effect.Effect<McpProviderSessionTools | undefined> => {
  if (Option.isNone(filter) || input.thread === null) return Effect.undefined;
  const tools = resolveAgentTools(
    input.settings,
    input.thread.projectId,
    input.thread.toolOverrides,
  );
  return filter.value
    .apply({
      threadId: input.threadId,
      settings: input.settings,
      projectId: input.thread.projectId,
      ...(input.thread.toolOverrides === undefined
        ? {}
        : { toolOverrides: input.thread.toolOverrides }),
      tools,
    })
    .pipe(Effect.orElseSucceed(() => undefined));
};

/** 供 `ws` 工具清单查询使用：将独占隐藏与 Bot 声明挂载结果同步到界面可见列表的 `enabled`。 */
export const applyListOptional = (
  filter: Option.Option<BotMcpFilter["Service"]>,
  input: {
    readonly threadId: ThreadId | undefined;
    readonly settings: ServerSettings;
    readonly projectId: ProjectId | null;
    readonly toolOverrides?: ThreadToolOverrides | undefined;
    readonly tools: AgentToolsList;
  },
): Effect.Effect<AgentToolsList> => {
  if (Option.isNone(filter) || input.threadId === undefined) {
    return Effect.succeed(input.tools);
  }
  const baseTools = resolveAgentTools(input.settings, input.projectId, input.toolOverrides);
  return filter.value
    .apply({
      threadId: input.threadId,
      settings: input.settings,
      projectId: input.projectId,
      ...(input.toolOverrides === undefined ? {} : { toolOverrides: input.toolOverrides }),
      tools: baseTools,
    })
    .pipe(
      Effect.map((resolved) => {
        const visible = new Set(resolved.servers.map((server) => server.name));
        return {
          ...input.tools,
          mcpServers: input.tools.mcpServers.map((entry) => ({
            ...entry,
            enabled: visible.has(entry.name),
          })),
        };
      }),
      Effect.orElseSucceed(() => input.tools),
    );
};
