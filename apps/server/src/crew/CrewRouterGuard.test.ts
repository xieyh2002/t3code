import { expect, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { failureOf } from "./testkit.ts";

import * as CrewRouterGuard from "./CrewRouterGuard.ts";

it.effect("every preset resolves to the ADR-003 route", () =>
  Effect.forEach(Object.keys(CrewRouterGuard.PRESETS), (preset) =>
    Effect.gen(function* () {
      const route = yield* CrewRouterGuard.resolveRoute({
        spec: { name: "worker", preset: preset as never, task: "do work" },
      });
      expect(route).toEqual(CrewRouterGuard.PRESETS[preset as never]);
    }),
  ),
);

it.effect("支持自定义实例和任意模型选项，仅拒绝重复选项", () =>
  Effect.gen(function* () {
    const target = {
      role: "general" as const,
      providerInstanceId: ProviderInstanceId.make("custom"),
      model: "vendor/new-model",
      options: [{ id: "variant", value: "low" }],
    };
    expect(yield* CrewRouterGuard.validateTarget(target)).toEqual(target);
    expect(
      (yield* failureOf(
        CrewRouterGuard.validateTarget({
          ...target,
          options: [...target.options, ...target.options],
        }),
      )).code,
    ).toBe("invalid_options");
  }),
);

it.effect("a preset with an explicit target uses the target and still validates it", () =>
  Effect.gen(function* () {
    const route = yield* CrewRouterGuard.resolveRoute({
      spec: {
        name: "worker",
        preset: "frontend",
        target: {
          role: "implementation",
          providerInstanceId: ProviderInstanceId.make("opencode"),
          model: "magpie/workbuddy/glm-5.4",
        },
        task: "do work",
      },
    });
    expect(route.providerInstanceId).toBe("opencode");
    expect(route.model).toBe("magpie/workbuddy/glm-5.4");

    const missing = yield* failureOf(
      CrewRouterGuard.resolveRoute({
        spec: { name: "worker", task: "do work" },
      }),
    );
    expect(missing.code).toBe("invalid_request");
  }),
);
