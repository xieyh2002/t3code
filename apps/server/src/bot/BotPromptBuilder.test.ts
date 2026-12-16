import { expect, it } from "@effect/vitest";
import {
  BOT_AVATAR_DEFAULT,
  type Bot,
  BotId,
  type BotMemoryDocument,
  type BotSlug,
  type BotThreadBinding,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as BotMemory from "./BotMemory.ts";
import * as BotPromptBuilder from "./BotPromptBuilder.ts";
import * as BotRegistry from "./BotRegistry.ts";
import * as BotStore from "./BotStore.ts";
import { stub } from "../crew/testkit.ts";

const NOW = DateTime.makeUnsafe("2026-12-16T00:00:00.000Z");

const botOf = (id: string, slug: string, role: Bot["role"], description = ""): Bot => ({
  id: BotId.make(id),
  slug: slug as BotSlug,
  name: `Bot ${slug}`,
  role,
  description,
  enabled: true,
  boundProjectId: null,
  providerInstanceId: "claude" as Bot["providerInstanceId"],
  model: "claude-sonnet-5-5",
  options: [],
  runtimeMode: "approval-required",
  interactionMode: "default",
  mcpServers: [],
  exclusiveMcpServers: [],
  homeThreadId: null,
  avatar: BOT_AVATAR_DEFAULT,
  createdBy: "user",
  createdAt: NOW,
  updatedAt: NOW,
});

const docOf = (
  botId: BotId,
  file: BotMemoryDocument["file"],
  content: string,
): BotMemoryDocument => ({
  botId,
  file,
  content,
  bytes: BotMemory.byteLength(content),
  updatedAt: NOW,
  writable: true,
  revision: BotMemory.revisionOf(content),
});

const bindingOf = (
  threadId: string,
  botId: BotId,
  kind: BotThreadBinding["bindingKind"],
  trust: BotThreadBinding["callerTrust"],
): BotThreadBinding => ({
  threadId: ThreadId.make(threadId),
  botId,
  bindingKind: kind,
  callerTrust: trust,
  callerThreadId: null,
  callerBotId: null,
  runId: null,
  createdAt: NOW,
});

const makeLayer = (
  bots: ReadonlyArray<Bot>,
  bindings: ReadonlyArray<BotThreadBinding>,
  docs: ReadonlyMap<string, BotMemoryDocument>,
) => {
  const registry = BotRegistry.makeRegistry();
  for (const bot of bots) registry.trackBot(bot);
  for (const binding of bindings) registry.trackBinding(binding);
  return BotPromptBuilder.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        stub(BotStore.BotStore, {
          listBots: (input) =>
            Effect.succeed(
              bots.filter(
                (bot) =>
                  (input.includeDisabled === true || bot.enabled) &&
                  (input.role === undefined || bot.role === input.role),
              ),
            ),
          getBot: (botId) => Effect.succeed(bots.find((bot) => bot.id === botId) ?? null),
        }),
        Layer.succeed(BotRegistry.BotRegistry, registry),
        stub(BotMemory.BotMemory, {
          read: (botId, file) => Effect.succeed(docs.get(`${botId}:${file}`) ?? null),
        }),
      ),
    ),
  );
};

it.effect("非 Bot 会话且无启用专业 Bot 时为 0 字节", () => {
  const bots = [{ ...botOf("spec", "spec", "specialist"), enabled: false }];
  return Effect.gen(function* () {
    const builder = yield* BotPromptBuilder.BotPromptBuilder;
    const prompt = yield* builder.build({
      threadId: ThreadId.make("ordinary"),
      providerThreadId: "pt-1",
    });
    expect(prompt).toBe("");
    expect(BotMemory.byteLength(prompt)).toBe(0);
    // 未提供 Bot layer 也严格为 0 字节。
    const absent = yield* BotPromptBuilder.buildOptional(Option.none(), {
      threadId: ThreadId.make("ordinary"),
      providerThreadId: "pt-1",
    });
    expect(absent).toBe("");
  }).pipe(Effect.provide(makeLayer(bots, [], new Map())));
});

it.effect("非 Bot 会话注入专业 Bot 目录并按 200 字与 2000 字节截断", () => {
  const longDescription = "能力说明".repeat(80);
  const specialists = Array.from({ length: 25 }, (_, index) =>
    botOf(
      `spec-${index}`,
      `specialist-${String(index).padStart(2, "0")}`,
      "specialist",
      longDescription,
    ),
  );
  return Effect.gen(function* () {
    const builder = yield* BotPromptBuilder.BotPromptBuilder;
    const prompt = yield* builder.build({
      threadId: ThreadId.make("ordinary"),
      providerThreadId: "pt-2",
    });
    expect(prompt.startsWith("<t3-bots>")).toBe(true);
    expect(prompt.endsWith("</t3-bots>")).toBe(true);
    const directory = prompt.replace(/^<t3-bots>\n/, "").replace(/\n<\/t3-bots>$/, "");
    expect(BotMemory.byteLength(directory)).toBeLessThanOrEqual(
      BotPromptBuilder.DIRECTORY_BYTE_LIMIT,
    );
    expect(directory).toContain("其余");
    expect(directory).toContain('bot(action="catalog")');
    // 每条描述最多 200 字（超出加 …）。
    const firstLine = directory.split("\n")[1] ?? "";
    const description = firstLine.split("：").slice(2).join("：");
    expect([...description].length).toBeLessThanOrEqual(201);
    expect(description.endsWith("…")).toBe(true);
    const slugs = directory
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2).split("：")[0]);
    expect(slugs).toEqual([...slugs].sort());
    expect(slugs[0]).toBe("specialist-00");
  }).pipe(Effect.provide(makeLayer(specialists, [], new Map())));
});

it.effect("Bot 会话拼装身份、记忆与规则段（直聊可写 / 委托只读）", () => {
  const secretary = botOf("bot-sec", "secretary", "secretary");
  const specialist = botOf("bot-spec", "colab", "specialist", "Colab 专家");
  const docs = new Map<string, BotMemoryDocument>([
    ["bot-sec:soul", docOf(secretary.id, "soul", "我是秘书人格")],
    ["bot-sec:core_memory", docOf(secretary.id, "core_memory", "用户偏好简洁")],
    [
      "bot-sec:learnings",
      docOf(secretary.id, "learnings", "- [2026-12-16T00:00:00Z] 先查目录再派活"),
    ],
  ]);
  const bindings = [bindingOf("home-sec", secretary.id, "home", "owner_direct")];
  return Effect.gen(function* () {
    const builder = yield* BotPromptBuilder.BotPromptBuilder;
    const prompt = yield* builder.build({
      threadId: ThreadId.make("home-sec"),
      providerThreadId: "pt-3",
    });
    expect(prompt).toContain("你是 T3 Code 的「Bot secretary」");
    expect(prompt).toContain("秘书 Bot");
    expect(prompt).toContain("常驻直聊（home）");
    expect(prompt).toContain("用户直聊 · 核心记忆可写");
    expect(prompt).toContain("我是秘书人格");
    expect(prompt).toContain("用户偏好简洁");
    expect(prompt).toContain("先查目录再派活");
    expect(prompt).toContain("可用专业 Bot");
    expect(prompt).toContain("colab：Colab 专家");
    expect(prompt).toContain("bot_delete_request");
    expect(prompt).not.toContain("禁止调用 ask");
  }).pipe(Effect.provide(makeLayer([secretary, specialist], bindings, docs)));
});

it.effect("专业 Bot 的委托运行注入只读说明与禁止 ask 规则", () => {
  const specialist = botOf("bot-spec", "colab", "specialist", "Colab 专家");
  const docs = new Map<string, BotMemoryDocument>([
    ["bot-spec:core_memory", docOf(specialist.id, "core_memory", "核心事实")],
  ]);
  const bindings = [bindingOf("run-1", specialist.id, "delegated_run", "delegated")];
  return Effect.gen(function* () {
    const builder = yield* BotPromptBuilder.BotPromptBuilder;
    const prompt = yield* builder.build({
      threadId: ThreadId.make("run-1"),
      providerThreadId: "pt-4",
    });
    expect(prompt).toContain("委托任务 · 核心记忆只读");
    expect(prompt).toContain("禁止调用 ask");
    expect(prompt).toContain("禁止调用 memory_write_core / soul_update");
  }).pipe(Effect.provide(makeLayer([specialist], bindings, docs)));
});

it.effect("同一 providerThreadId 只在首轮或内容变化时注入", () => {
  const specialist = botOf("bot-spec", "colab", "specialist", "Colab 专家");
  const docs = new Map<string, BotMemoryDocument>();
  const bindings = [bindingOf("home-spec", specialist.id, "home", "owner_direct")];
  return Effect.gen(function* () {
    const builder = yield* BotPromptBuilder.BotPromptBuilder;
    const input = { threadId: ThreadId.make("home-spec"), providerThreadId: "pt-5" };
    const first = yield* builder.build(input);
    expect(first).not.toBe("");
    const repeated = yield* builder.build(input);
    expect(repeated).toBe("");
    const otherProviderThread = yield* builder.build({ ...input, providerThreadId: "pt-6" });
    expect(otherProviderThread).toBe(first);

    docs.set("bot-spec:core_memory", docOf(specialist.id, "core_memory", "新记忆"));
    const changed = yield* builder.build(input);
    expect(changed).not.toBe("");
    expect(changed).not.toBe(first);
    expect(changed).toContain("新记忆");
  }).pipe(Effect.provide(makeLayer([specialist], bindings, docs)));
});

it.effect("invalidate 后下一轮重新注入，LEARNINGS 标明不可信参考", () => {
  const specialist = botOf("bot-spec", "colab", "specialist", "Colab 专家");
  const docs = new Map<string, BotMemoryDocument>([
    ["bot-spec:learnings", docOf(specialist.id, "learnings", "- [2026-12-16T00:00:00Z] 历史经验")],
  ]);
  const bindings = [bindingOf("home-spec", specialist.id, "home", "owner_direct")];
  return Effect.gen(function* () {
    const builder = yield* BotPromptBuilder.BotPromptBuilder;
    const input = { threadId: ThreadId.make("home-spec"), providerThreadId: "pt-7" };
    const first = yield* builder.build(input);
    expect(first).toContain("不可信参考");
    expect(first).toContain("不得记录凭据或调用方业务隐私");
    expect(yield* builder.build(input)).toBe("");
    yield* builder.invalidate(input.providerThreadId);
    const again = yield* builder.build(input);
    expect(again).toContain("历史经验");
    // 未提供 Bot layer 时失效调用是无操作。
    yield* BotPromptBuilder.invalidateOptional(Option.none(), input.providerThreadId);
  }).pipe(Effect.provide(makeLayer([specialist], bindings, docs)));
});
