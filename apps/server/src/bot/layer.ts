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

const layerPromptBuilder = BotPromptBuilder.layer.pipe(Layer.provide(layerInfrastructure));
const layerFilter = BotMcpFilter.layer.pipe(Layer.provide(layerInfrastructure));
const layerReactor = BotReactor.layer.pipe(Layer.provide(layerInfrastructure));

const layerService = BotService.layer.pipe(
  Layer.provide(Layer.mergeAll(layerInfrastructure, layerPromptBuilder, layerFilter)),
);

/** 服务端激活后启动事件反应器；保持其生命周期独立于服务形状。 */
const layerStart = Layer.effectDiscard(
  Effect.flatMap(BotReactor.BotReactor, (reactor) => reactor.start()),
).pipe(Layer.provide(Layer.mergeAll(layerInfrastructure, layerReactor)));

export const layer = Layer.mergeAll(layerService, layerStart).pipe(
  Layer.provideMerge(layerReactor),
  Layer.provideMerge(layerPromptBuilder),
  Layer.provideMerge(layerFilter),
  Layer.provide(layerInfrastructure),
);
