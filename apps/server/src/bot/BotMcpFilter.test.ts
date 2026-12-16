import { expect, it } from "@effect/vitest";
import {
  BOT_AVATAR_DEFAULT,
  type Bot,
  BotId,
  type BotSlug,
  type BotThreadBinding,
  DEFAULT_SERVER_SETTINGS,
  McpServerName,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { agentTools, resolveAgentTools } from "../mcp/resolveAgentTools.ts";
import { gatewayStillAllows } from "../mcp/mcpGatewayPolicy.ts";
import * as BotMcpFilter from "./BotMcpFilter.ts";
import * as BotRegistry from "./BotRegistry.ts";
import * as BotStore from "./BotStore.ts";
import { stub } from "../crew/testkit.ts";

const NOW = DateTime.makeUnsafe("2026-12-16T00:00:00.000Z");
const PROJECT = ProjectId.make("project:1");

const COLAb = McpServerName.make("colab");
const NOTES = McpServerName.make("notes");
const OTHER = McpServerName.make("other");

const httpTransport = (url: string) => ({
  type: "http" as const,
  url,
  headers: [],
});

const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  mcpGatewayEnabled: true,
  mcpServers: {
    [COLAb]: { enabled: true, transport: httpTransport("https://colab.example/mcp") },
    [NOTES]: { enabled: true, transport: httpTransport("https://notes.example/mcp") },
    [OTHER]: { enabled: true, transport: httpTransport("https://other.example/mcp") },
  },
};

const baseTools = agentTools(
  [
    { name: COLAb, transport: httpTransport("https://colab.example/mcp") },
    { name: NOTES, transport: httpTransport("https://notes.example/mcp") },
    { name: OTHER, transport: httpTransport("https://other.example/mcp") },
  ],
  ["skill-off"],
  ["agent-off"],
);

const specialist = (
  id: string,
  slug: string,
  exclusive: string[],
  servers: string[] = [],
): Bot => ({
  id: BotId.make(id),
  slug: slug as BotSlug,
  name: slug,
  role: "specialist",
  description: "",
  enabled: true,
  boundProjectId: null,
  providerInstanceId: "claude" as Bot["providerInstanceId"],
  model: "claude-sonnet-5-5",
  options: [],
  runtimeMode: "approval-required",
  interactionMode: "default",
  mcpServers: servers,
  exclusiveMcpServers: exclusive,
  homeThreadId: null,
  avatar: BOT_AVATAR_DEFAULT,
  createdBy: "user",
  createdAt: NOW,
  updatedAt: NOW,
});

const bindingFor = (
  threadId: string,
  botId: string,
  kind: BotThreadBinding["bindingKind"] = "home",
): BotThreadBinding => ({
  threadId: ThreadId.make(threadId),
  botId: BotId.make(botId),
  bindingKind: kind,
  callerTrust: kind === "home" ? "owner_direct" : "delegated",
  callerThreadId: null,
  callerBotId: null,
  runId: null,
  createdAt: NOW,
});

const makeFilterLayer = (bots: ReadonlyArray<Bot>, bindings: ReadonlyArray<BotThreadBinding>) => {
  const registry = BotRegistry.makeRegistry();
  for (const bot of bots) registry.trackBot(bot);
  for (const binding of bindings) registry.trackBinding(binding);
  return BotMcpFilter.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        stub(BotStore.BotStore, {
          listBots: () => Effect.succeed(bots),
        }),
        Layer.succeed(BotRegistry.BotRegistry, registry),
      ),
    ),
  );
};

it.effect("普通会话隐藏专业 Bot 的独占 MCP，并重算 fingerprint", () => {
  const bots = [specialist("spec-colab", "colab", ["colab"])];
  return Effect.gen(function* () {
    const filter = yield* BotMcpFilter.BotMcpFilter;
    const result = yield* filter.apply({
      threadId: ThreadId.make("ordinary-thread"),
      settings,
      projectId: PROJECT,
      tools: baseTools,
    });
    expect(result.servers.map((server) => server.name)).toEqual(["notes", "other"]);
    expect(result.disabledSkills).toEqual(baseTools.disabledSkills);
    expect(result.disabledAgentMcpServers).toEqual(baseTools.disabledAgentMcpServers);
    const expected = agentTools(
      result.servers,
      baseTools.disabledSkills,
      baseTools.disabledAgentMcpServers,
    );
    expect(result.fingerprint).toBe(expected.fingerprint);
    expect(result.fingerprint).not.toBe(baseTools.fingerprint);
  }).pipe(Effect.provide(makeFilterLayer(bots, [])));
});

it.effect("toolOverrides 显式开启可强制显示独占 MCP，false 仍隐藏", () => {
  const bots = [specialist("spec-colab", "colab", ["colab"])];
  return Effect.gen(function* () {
    const filter = yield* BotMcpFilter.BotMcpFilter;
    const threadId = ThreadId.make("ordinary-thread");
    const forced = yield* filter.apply({
      threadId,
      settings,
      projectId: PROJECT,
      toolOverrides: { mcpServers: { colab: true } },
      tools: baseTools,
    });
    expect(forced.servers.map((server) => server.name)).toEqual(["colab", "notes", "other"]);
    expect(forced.fingerprint).toBe(baseTools.fingerprint);

    const off = yield* filter.apply({
      threadId,
      settings,
      projectId: PROJECT,
      toolOverrides: { mcpServers: { colab: false } },
      tools: baseTools,
    });
    expect(off.servers.map((server) => server.name)).toEqual(["notes", "other"]);
  }).pipe(Effect.provide(makeFilterLayer(bots, [])));
});

it.effect("专业 Bot 自己的会话启用其声明的 MCP，其他 Bot 的独占仍隐藏", () => {
  const bots = [
    specialist("spec-colab", "colab", ["colab"], ["colab", "other"]),
    specialist("spec-other", "other-bot", ["other"]),
  ];
  const bindings = [bindingFor("bot-home", "spec-colab")];
  return Effect.gen(function* () {
    const filter = yield* BotMcpFilter.BotMcpFilter;
    const result = yield* filter.apply({
      threadId: ThreadId.make("bot-home"),
      settings,
      projectId: PROJECT,
      tools: baseTools,
    });
    // 自己的独占（colab）与声明挂载（other）都不被隐藏，notes 保持可见。
    expect(result.servers.map((server) => server.name)).toEqual(["colab", "notes", "other"]);
  }).pipe(Effect.provide(makeFilterLayer(bots, bindings)));
});

it.effect("被 settings 关闭但 Bot 声明挂载的服务器会按配置重建", () => {
  const disabledSettings = {
    ...settings,
    mcpServers: {
      ...settings.mcpServers,
      [COLAb]: { enabled: false, transport: httpTransport("https://colab.example/mcp") },
    },
  };
  const bots = [specialist("spec-colab", "colab", ["colab"], ["colab"])];
  const bindings = [bindingFor("bot-home", "spec-colab")];
  return Effect.gen(function* () {
    const filter = yield* BotMcpFilter.BotMcpFilter;
    const resolved = resolveAgentTools(disabledSettings, PROJECT, undefined);
    expect(resolved.servers.map((server) => server.name)).not.toContain("colab");
    const result = yield* filter.apply({
      threadId: ThreadId.make("bot-home"),
      settings: disabledSettings,
      projectId: PROJECT,
      tools: resolved,
    });
    expect(result.servers.map((server) => server.name)).toContain("colab");
    const colab = result.servers.find((server) => server.name === "colab");
    expect(colab?.transport).toEqual(httpTransport("https://colab.example/mcp"));
  }).pipe(Effect.provide(makeFilterLayer(bots, bindings)));
});

it.effect("未提供 Bot layer 时 applyOptional 与 gatewayTools 零变化", () => {
  const input = {
    threadId: ThreadId.make("ordinary-thread"),
    settings,
    projectId: PROJECT,
    tools: baseTools,
  };
  return Effect.gen(function* () {
    const same = yield* BotMcpFilter.applyOptional(Option.none(), input);
    expect(same).toBe(baseTools);
    const gate = yield* BotMcpFilter.gatewayTools(Option.none(), {
      threadId: input.threadId,
      settings,
      thread: { projectId: PROJECT },
    });
    expect(gate).toBeUndefined();
  });
});

it.effect("gatewayStillAllows 兼容可选 resolvedTools，专业 Bot 独占 HTTP MCP 能通过网关", () => {
  const disabledSettings = {
    ...settings,
    mcpServers: {
      ...settings.mcpServers,
      [COLAb]: { enabled: false, transport: httpTransport("https://colab.example/mcp") },
    },
  };
  const bots = [specialist("spec-colab", "colab", ["colab"], ["colab"])];
  const bindings = [bindingFor("bot-home", "spec-colab")];
  const thread = { projectId: PROJECT };
  const upstream = {
    name: COLAb,
    transport: httpTransport("https://colab.example/mcp"),
  };
  return Effect.gen(function* () {
    const filter = yield* BotMcpFilter.BotMcpFilter;
    // 缺省参数仍走原有逻辑（settings 中已禁用，不允许）。
    expect(gatewayStillAllows(disabledSettings, thread, upstream)).toBe(false);
    const resolvedTools = yield* BotMcpFilter.gatewayTools(Option.some(filter), {
      threadId: ThreadId.make("bot-home"),
      settings: disabledSettings,
      thread,
    });
    expect(resolvedTools).toBeDefined();
    expect(gatewayStillAllows(disabledSettings, thread, upstream, resolvedTools)).toBe(true);
  }).pipe(Effect.provide(makeFilterLayer(bots, bindings)));
});

it.effect("无独占 MCP 时 Bot 会话仍补齐声明挂载，显式关闭不重新强加", () => {
  const bots = [specialist("spec-notes", "notes-bot", [], ["colab"])];
  const bindings = [bindingFor("bot-home", "spec-notes")];
  const withoutColab = agentTools(
    [
      { name: NOTES, transport: httpTransport("https://notes.example/mcp") },
      { name: OTHER, transport: httpTransport("https://other.example/mcp") },
    ],
    [],
    [],
  );
  return Effect.gen(function* () {
    const filter = yield* BotMcpFilter.BotMcpFilter;
    const added = yield* filter.apply({
      threadId: ThreadId.make("bot-home"),
      settings,
      projectId: PROJECT,
      tools: withoutColab,
    });
    expect(added.servers.map((server) => server.name)).toContain("colab");

    const explicitOff = yield* filter.apply({
      threadId: ThreadId.make("bot-home"),
      settings,
      projectId: PROJECT,
      toolOverrides: { mcpServers: { colab: false } },
      tools: withoutColab,
    });
    expect(explicitOff.servers.map((server) => server.name)).not.toContain("colab");

    const removedOwn = yield* filter.apply({
      threadId: ThreadId.make("bot-home"),
      settings,
      projectId: PROJECT,
      toolOverrides: { mcpServers: { colab: false } },
      tools: baseTools,
    });
    expect(removedOwn.servers.map((server) => server.name)).not.toContain("colab");
  }).pipe(Effect.provide(makeFilterLayer(bots, bindings)));
});

it.effect("applyListOptional 同步工具清单的独占隐藏与全局关闭但 Bot 声明的启用状态", () => {
  const mixedSettings = {
    ...settings,
    mcpServers: {
      ...settings.mcpServers,
      [COLAb]: { enabled: false, transport: httpTransport("https://colab.example/mcp") },
    },
  };
  const bots = [specialist("spec-colab", "colab", ["colab"], ["colab"])];
  const bindings = [bindingFor("bot-home", "spec-colab")];
  const rawList = {
    mcpServers: [
      {
        name: "colab",
        summary: "http",
        definedBy: "settings" as const,
        settingsEnabled: false,
        enabled: false,
      },
      {
        name: "notes",
        summary: "http",
        definedBy: "settings" as const,
        settingsEnabled: true,
        enabled: true,
      },
    ],
    skills: [],
  };
  return Effect.gen(function* () {
    const filter = yield* BotMcpFilter.BotMcpFilter;
    const ordinary = yield* BotMcpFilter.applyListOptional(Option.some(filter), {
      threadId: ThreadId.make("ordinary-thread"),
      settings: mixedSettings,
      projectId: PROJECT,
      tools: rawList,
    });
    expect(ordinary.mcpServers.find((entry) => entry.name === "colab")?.enabled).toBe(false);
    expect(ordinary.mcpServers.find((entry) => entry.name === "notes")?.enabled).toBe(true);

    const botView = yield* BotMcpFilter.applyListOptional(Option.some(filter), {
      threadId: ThreadId.make("bot-home"),
      settings: mixedSettings,
      projectId: PROJECT,
      tools: rawList,
    });
    expect(botView.mcpServers.find((entry) => entry.name === "colab")?.enabled).toBe(true);
    expect(botView.mcpServers.find((entry) => entry.name === "notes")?.enabled).toBe(true);
  }).pipe(Effect.provide(makeFilterLayer(bots, bindings)));
});
