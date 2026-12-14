import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SwarmCircuitBreaker from "./SwarmCircuitBreaker.ts";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as SwarmReactor from "./SwarmReactor.ts";
import * as SwarmRegistry from "./SwarmRegistry.ts";
import * as SwarmService from "./SwarmService.ts";
import * as SwarmStore from "./SwarmStore.ts";
import * as SwarmWakes from "./SwarmWakes.ts";

const layerInfrastructure = Layer.mergeAll(
  SwarmStore.layer,
  SwarmRegistry.layer,
  SwarmEvents.layer,
);

const layerWakes = SwarmWakes.layer.pipe(Layer.provide(layerInfrastructure));

const layerBreaker = SwarmCircuitBreaker.layer.pipe(
  Layer.provide(Layer.mergeAll(layerInfrastructure, layerWakes)),
);

const layerReactor = SwarmReactor.layer.pipe(
  Layer.provide(Layer.mergeAll(layerInfrastructure, layerWakes, layerBreaker)),
);

const layerService = SwarmService.layer.pipe(
  Layer.provide(Layer.mergeAll(layerInfrastructure, layerWakes, layerBreaker, layerReactor)),
);

/** Runs the parked event reactor once the server activates; keeps it apart from the service shape. */
const layerStart = Layer.effectDiscard(
  Effect.flatMap(SwarmReactor.SwarmReactor, (reactor) => reactor.start()),
).pipe(Layer.provide(Layer.mergeAll(layerInfrastructure, layerWakes, layerBreaker, layerReactor)));

export const layer = Layer.mergeAll(layerService, layerStart).pipe(
  Layer.provideMerge(layerReactor),
  Layer.provideMerge(layerBreaker),
  Layer.provideMerge(layerWakes),
  Layer.provide(layerInfrastructure),
);
