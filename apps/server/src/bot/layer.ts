import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BotEvents from "./BotEvents.ts";
import * as BotMcpFilter from "./BotMcpFilter.ts";
import * as BotMemory from "./BotMemory.ts";
import * as BotPromptBuilder from "./BotPromptBuilder.ts";
import * as BotReactor from "./BotReactor.ts";
import * as BotRegistry from "./BotRegistry.ts";
import * as BotService from "./BotService.ts";
import * as BotStore from "./BotStore.ts";

const layerStore = BotStore.layer;
const layerRegistry = BotRegistry.layer.pipe(Layer.provide(layerStore));
const layerInfrastructure = Layer.mergeAll(
  layerStore,
  layerRegistry,
  BotMemory.layer,
  BotEvents.layer,
);

const layerPromptBuilder = BotPromptBuilder.layer;
const layerFilter = BotMcpFilter.layer;

/** 供编排层（ProviderTurnStartService / ProviderSessionManager）使用的纯运行时层，无编排层回环依赖。 */
export const layerRuntime = Layer.mergeAll(layerPromptBuilder, layerFilter).pipe(
  Layer.provideMerge(layerInfrastructure),
);

/** 服务端编排控制面层：消费上游 `layerRuntime` 提供的同一套存储与注册表，切勿重复实例化。 */
export const layerService = Layer.mergeAll(
  BotService.layer.pipe(Layer.provide(IdAllocator.layer)),
  Layer.effectDiscard(Effect.flatMap(BotReactor.BotReactor, (reactor) => reactor.start())),
).pipe(Layer.provideMerge(BotReactor.layer));

/** 完整合并层，供独立测试或单点装配使用。 */
export const layer = layerService.pipe(Layer.provideMerge(layerRuntime));
