import type { SwarmFailure } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** A test double for one service. Only the named methods may be called by the code under test. */
export const stub = <Self, Shape>(
  tag: Context.Key<Self, Shape>,
  impl: Partial<Shape>,
): Layer.Layer<Self> => Layer.succeed(tag, impl as Shape);

/** Unwraps a declared failure, dying if the effect succeeds instead. */
export const failureOf = <A>(effect: Effect.Effect<A, SwarmFailure>) =>
  effect.pipe(
    Effect.matchEffect({
      onFailure: Effect.succeed,
      onSuccess: () => Effect.die("expected a SwarmFailure"),
    }),
  );
