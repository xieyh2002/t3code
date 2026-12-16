import type { Bot, BotId, BotSlug, BotThreadBinding, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BotStore from "./BotStore.ts";

export interface BotRegistryShape {
  readonly bots: () => ReadonlyArray<Bot>;
  readonly bindings: () => ReadonlyArray<BotThreadBinding>;
  readonly botById: (botId: BotId) => Bot | null;
  readonly botBySlug: (slug: BotSlug) => Bot | null;
  readonly bindingByThread: (threadId: ThreadId) => BotThreadBinding | null;
  readonly trackBot: (bot: Bot) => void;
  readonly updateBot: (bot: Bot) => void;
  readonly untrackBot: (botId: BotId) => void;
  readonly trackBinding: (binding: BotThreadBinding) => void;
  readonly untrackBinding: (threadId: ThreadId) => void;
  readonly clear: () => void;
}

export const makeRegistry = (): BotRegistryShape => {
  const byId = new Map<BotId, Bot>();
  const bySlug = new Map<BotSlug, Bot>();
  const byThread = new Map<ThreadId, BotThreadBinding>();

  const trackBot = (bot: Bot) => {
    byId.set(bot.id, bot);
    bySlug.set(bot.slug, bot);
  };

  const untrackBot = (botId: BotId) => {
    const bot = byId.get(botId);
    if (bot !== undefined) {
      byId.delete(botId);
      bySlug.delete(bot.slug);
    }
    for (const [threadId, binding] of byThread) {
      if (binding.botId === botId) byThread.delete(threadId);
    }
  };

  return {
    bots: () => [...byId.values()],
    bindings: () => [...byThread.values()],
    botById: (botId) => byId.get(botId) ?? null,
    botBySlug: (slug) => bySlug.get(slug) ?? null,
    bindingByThread: (threadId) => byThread.get(threadId) ?? null,
    trackBot,
    updateBot: trackBot,
    untrackBot,
    trackBinding: (binding) => {
      byThread.set(binding.threadId, binding);
    },
    untrackBinding: (threadId) => {
      byThread.delete(threadId);
    },
    clear: () => {
      byId.clear();
      bySlug.clear();
      byThread.clear();
    },
  };
};

/** Rebuilds the in-memory index from `bot.sqlite` once at startup. */
export const load = Effect.fn("BotRegistry.load")(function* (
  registry: BotRegistryShape,
  store: BotStore.BotStore["Service"],
) {
  for (const bot of yield* store.listBots({ includeDisabled: true })) registry.trackBot(bot);
  for (const binding of yield* store.listBindings()) registry.trackBinding(binding);
});

export class BotRegistry extends Context.Service<BotRegistry, BotRegistryShape>()(
  "t3/bot/BotRegistry",
) {}

export const layer = Layer.effect(
  BotRegistry,
  Effect.gen(function* () {
    const store = yield* BotStore.BotStore;
    const registry = makeRegistry();
    yield* load(registry, store);
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.clear()));
    return registry;
  }),
);
