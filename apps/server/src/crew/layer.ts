import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as CrewCircuitBreaker from "./CrewCircuitBreaker.ts";
import * as CrewEvents from "./CrewEvents.ts";
import * as CrewReactor from "./CrewReactor.ts";
import * as CrewRegistry from "./CrewRegistry.ts";
import * as CrewService from "./CrewService.ts";
import * as CrewStore from "./CrewStore.ts";
import * as CrewWakes from "./CrewWakes.ts";
import * as CrewWatchdog from "./CrewWatchdog.ts";

const layerInfrastructure = Layer.mergeAll(CrewStore.layer, CrewRegistry.layer, CrewEvents.layer);

const layerWakes = CrewWakes.layer.pipe(Layer.provide(layerInfrastructure));

const layerBreaker = CrewCircuitBreaker.layer.pipe(
  Layer.provide(Layer.mergeAll(layerInfrastructure, layerWakes)),
);

const layerReactor = CrewReactor.layer.pipe(
  Layer.provide(Layer.mergeAll(layerInfrastructure, layerWakes, layerBreaker)),
);

const layerWatchdog = CrewWatchdog.layer.pipe(
  Layer.provide(Layer.mergeAll(layerInfrastructure, layerWakes, layerBreaker)),
);

const layerService = CrewService.layer.pipe(
  Layer.provide(Layer.mergeAll(layerInfrastructure, layerWakes, layerBreaker, layerReactor)),
);

/** Runs the parked event reactor and watchdog once the server activates; keeps them apart from the service shape. */
const layerStart = Layer.effectDiscard(
  Effect.all(
    [
      Effect.flatMap(CrewReactor.CrewReactor, (reactor) => reactor.start()),
      Effect.flatMap(CrewWatchdog.CrewWatchdog, (watchdog) => watchdog.start()),
    ],
    { discard: true },
  ),
).pipe(
  Layer.provide(
    Layer.mergeAll(layerInfrastructure, layerWakes, layerBreaker, layerReactor, layerWatchdog),
  ),
);

export const layer = Layer.mergeAll(layerService, layerStart).pipe(
  Layer.provideMerge(layerReactor),
  Layer.provideMerge(layerWatchdog),
  Layer.provideMerge(layerBreaker),
  Layer.provideMerge(layerWakes),
  Layer.provide(layerInfrastructure),
);
