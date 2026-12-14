import { expect, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { failureOf } from "./testkit.ts";

import * as SwarmRouterGuard from "./SwarmRouterGuard.ts";

const coordinator = {
  providerInstanceId: ProviderInstanceId.make("antigravity"),
  model: "gemini-pro-orchestrator",
};

it.effect("every preset resolves to the ADR-003 route", () =>
  Effect.forEach(Object.keys(SwarmRouterGuard.PRESETS), (preset) =>
    Effect.gen(function* () {
      const route = yield* SwarmRouterGuard.resolveRoute({
        spec: { name: "worker", preset: preset as never, task: "do work" },
        coordinator,
      });
      expect(route).toEqual(SwarmRouterGuard.PRESETS[preset as never]);
    }),
  ),
);

it.effect("denied models and providers fail with forbidden_model", () =>
  Effect.gen(function* () {
    for (const model of ["group/aoko[1m]", "magpie/group/aoko", "gemini-pro-orchestrator-neon"]) {
      const error = yield* failureOf(
        SwarmRouterGuard.validateTarget(
          {
            role: "general",
            providerInstanceId: ProviderInstanceId.make("opencode"),
            model,
          },
          coordinator,
        ),
      );
      expect(error.code).toBe("forbidden_model");
    }
    for (const provider of ["claudeAgent", "antigravity"]) {
      const error = yield* failureOf(
        SwarmRouterGuard.validateTarget(
          { role: "general", providerInstanceId: ProviderInstanceId.make(provider), model: "x" },
          coordinator,
        ),
      );
      expect(error.code).toBe("forbidden_model");
    }
  }),
);

it.effect("Codex tiers are fixed and repaired", () =>
  Effect.gen(function* () {
    const duplicate = yield* failureOf(
      SwarmRouterGuard.validateTarget({
        role: "design",
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.3-astra",
        options: [
          { id: "reasoningEffort", value: "medium" },
          { id: "reasoningEffort", value: "high" },
        ],
      }),
    );
    expect(duplicate.code).toBe("invalid_options");
    const astraHigh = yield* failureOf(
      SwarmRouterGuard.validateTarget(
        {
          role: "design",
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.3-astra",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
        coordinator,
      ),
    );
    expect(astraHigh.code).toBe("invalid_options");

    const solMedium = yield* failureOf(
      SwarmRouterGuard.validateTarget(
        {
          role: "implementation",
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.2-sol",
          options: [{ id: "reasoningEffort", value: "medium" }],
        },
        coordinator,
      ),
    );
    expect(solMedium.code).toBe("invalid_options");

    const defaultTier = yield* SwarmRouterGuard.validateTarget(
      {
        role: "implementation",
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.2-sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
      coordinator,
    );
    expect(defaultTier.options).toEqual(
      expect.arrayContaining([{ id: "serviceTier", value: "priority" }]),
    );

    const wrongTier = yield* failureOf(
      SwarmRouterGuard.validateTarget(
        {
          role: "implementation",
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.2-sol",
          options: [
            { id: "reasoningEffort", value: "high" },
            { id: "serviceTier", value: "default" },
          ],
        },
        coordinator,
      ),
    );
    expect(wrongTier.code).toBe("invalid_options");
  }),
);

it.effect("magpie variants default to high and reject other values", () =>
  Effect.gen(function* () {
    const defaultVariant = yield* SwarmRouterGuard.validateTarget(
      {
        role: "implementation",
        providerInstanceId: ProviderInstanceId.make("opencode"),
        model: "magpie/group/deepseek-v4.1-flash",
      },
      coordinator,
    );
    expect(defaultVariant.options).toEqual([{ id: "variant", value: "high" }]);

    const low = yield* failureOf(
      SwarmRouterGuard.validateTarget(
        {
          role: "implementation",
          providerInstanceId: ProviderInstanceId.make("opencode"),
          model: "magpie/group/deepseek-v4.1-flash",
          options: [{ id: "variant", value: "low" }],
        },
        coordinator,
      ),
    );
    expect(low.code).toBe("invalid_options");

    const unknown = yield* failureOf(
      SwarmRouterGuard.validateTarget(
        {
          role: "implementation",
          providerInstanceId: ProviderInstanceId.make("opencode"),
          model: "magpie/other/model",
        },
        coordinator,
      ),
    );
    expect(unknown.code).toBe("forbidden_model");
  }),
);

it.effect("a target matching the coordinator model is refused", () =>
  Effect.gen(function* () {
    const error = yield* failureOf(
      SwarmRouterGuard.resolveRoute({
        spec: {
          name: "worker",
          target: {
            role: "general",
            providerInstanceId: ProviderInstanceId.make("antigravity"),
            model: "gemini-pro-orchestrator",
          },
          task: "do work",
        },
        coordinator: {
          providerInstanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-pro-orchestrator",
        },
      }),
    );
    expect(error.code).toBe("forbidden_model");
  }),
);

it.effect("a preset with an explicit target uses the target and still validates it", () =>
  Effect.gen(function* () {
    const route = yield* SwarmRouterGuard.resolveRoute({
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
      coordinator,
    });
    expect(route.providerInstanceId).toBe("opencode");
    expect(route.model).toBe("magpie/workbuddy/glm-5.4");

    const missing = yield* failureOf(
      SwarmRouterGuard.resolveRoute({
        spec: { name: "worker", task: "do work" },
        coordinator,
      }),
    );
    expect(missing.code).toBe("invalid_request");
  }),
);
