import {
  type OrchestratorMcpTaskRole,
  type ProviderInstanceId,
  type ProviderOptionSelection,
  type SwarmBudget,
  SwarmFailure,
  type SwarmMcpMemberSpec,
  type SwarmMcpTarget,
  type SwarmRolePreset,
  type SwarmWorkspaceMode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

export interface SwarmRoute {
  readonly role: OrchestratorMcpTaskRole;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly options: ReadonlyArray<ProviderOptionSelection>;
}

export const PRESETS: Readonly<Record<SwarmRolePreset, SwarmRoute>> = {
  "ui-design": {
    role: "design",
    providerInstanceId: "codex" as ProviderInstanceId,
    model: "gpt-6.3-astra",
    options: [
      { id: "reasoningEffort", value: "medium" },
      { id: "serviceTier", value: "priority" },
    ],
  },
  frontend: {
    role: "implementation",
    providerInstanceId: "codex" as ProviderInstanceId,
    model: "gpt-6.2-sol",
    options: [
      { id: "reasoningEffort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ],
  },
  backend: {
    role: "implementation",
    providerInstanceId: "opencode" as ProviderInstanceId,
    model: "magpie/group/deepseek-v4.1-flash",
    options: [{ id: "variant", value: "high" }],
  },
  docs: {
    role: "design",
    providerInstanceId: "opencode" as ProviderInstanceId,
    model: "magpie/workbuddy/glm-5.4",
    options: [{ id: "variant", value: "high" }],
  },
  summary: {
    role: "research",
    providerInstanceId: "opencode" as ProviderInstanceId,
    model: "magpie/workbuddy/minimax-m4",
    options: [{ id: "variant", value: "high" }],
  },
  escalation: {
    role: "general",
    providerInstanceId: "codex" as ProviderInstanceId,
    model: "gpt-6.3-astra",
    options: [
      { id: "reasoningEffort", value: "low" },
      { id: "serviceTier", value: "priority" },
    ],
  },
};

/** 默认工作区：会写代码的预设用 worktree，只读预设用 inherit。 */
export const defaultWorkspace: Readonly<Record<SwarmRolePreset, SwarmWorkspaceMode>> = {
  "ui-design": "inherit",
  frontend: "worktree",
  backend: "worktree",
  docs: "inherit",
  summary: "inherit",
  escalation: "worktree",
};

export const DEFAULT_BUDGET: SwarmBudget = {
  maxTurns: 40,
  pairPingPong: 3,
  maxMembers: 12,
};

const DENIED_MODEL_PATTERNS: readonly RegExp[] = [
  /^group\/aoko/i,
  /^magpie\/group\/aoko/i,
  /gemini-pro-orchestrator/i,
];

const ALLOWED_PROVIDERS: ReadonlySet<string> = new Set(["codex", "opencode"]);

export interface SwarmCoordinatorRoute {
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
}

const SYNC_VARIANT_MODELS: ReadonlySet<string> = new Set([
  "magpie/group/deepseek-v4.1-flash",
  "magpie/workbuddy/glm-5.4",
  "magpie/workbuddy/minimax-m4",
]);

const normalizeOptions = (
  options: SwarmMcpTarget["options"] | undefined,
): ReadonlyArray<ProviderOptionSelection> => {
  if (options === undefined) return [];
  if (Array.isArray(options)) return options;
  // The contract also decodes a `{ id: value }` record at runtime.
  return Object.entries(options as unknown as Record<string, unknown>).map(([id, value]) => ({
    id,
    value: value as string | boolean,
  }));
};

const optionValue = (
  options: ReadonlyArray<ProviderOptionSelection>,
  id: string,
): string | boolean | undefined => options.find((option) => option.id === id)?.value;

/** 显式 target 的校验：先查禁用名单，再按 Provider 锁定档位。 */
export const validateTarget = Effect.fn("SwarmRouterGuard.validateTarget")(function* (
  target: SwarmMcpTarget,
  coordinator?: SwarmCoordinatorRoute,
) {
  const model = target.model.trim();
  const provider = String(target.providerInstanceId).trim();
  if (DENIED_MODEL_PATTERNS.some((pattern) => pattern.test(model))) {
    return yield* new SwarmFailure({
      code: "forbidden_model",
      message: `模型 ${model} 属于禁用名单。`,
    });
  }
  if (!ALLOWED_PROVIDERS.has(provider)) {
    return yield* new SwarmFailure({
      code: "forbidden_model",
      message: `M1 只开放 codex 与 opencode，${target.providerInstanceId} 不可用。`,
    });
  }
  if (
    coordinator !== undefined &&
    String(coordinator.providerInstanceId).trim() === provider &&
    coordinator.model.trim() === model
  ) {
    return yield* new SwarmFailure({
      code: "forbidden_model",
      message: "成员模型不得与 Coordinator 相同。",
    });
  }

  const normalized = normalizeOptions(target.options);
  if (new Set(normalized.map((option) => option.id)).size !== normalized.length) {
    return yield* new SwarmFailure({ code: "invalid_options", message: "路由选项 ID 不能重复。" });
  }
  if (provider === "codex") {
    const allowedModels = new Set(["gpt-6.3-astra", "gpt-6.2-sol"]);
    if (!allowedModels.has(model)) {
      return yield* new SwarmFailure({
        code: "forbidden_model",
        message: `Codex 模型 ${model} 不在 M1 白名单内。`,
      });
    }
    const options = normalized.filter(
      (option) => option.id === "reasoningEffort" || option.id === "serviceTier",
    );
    const tier = optionValue(options, "serviceTier");
    if (tier === undefined) {
      options.push({ id: "serviceTier", value: "priority" });
    } else if (tier !== "priority") {
      return yield* new SwarmFailure({
        code: "invalid_options",
        message: 'Codex 的 serviceTier 固定为 "priority"。',
      });
    }
    const effort = optionValue(options, "reasoningEffort");
    if (model === "gpt-6.3-astra") {
      if (effort !== "medium" && effort !== "low") {
        return yield* new SwarmFailure({
          code: "invalid_options",
          message: "gpt-6.3-astra 只允许 medium 或 low 档位。",
        });
      }
    } else if (model === "gpt-6.2-sol" && effort !== "high") {
      return yield* new SwarmFailure({
        code: "invalid_options",
        message: "gpt-6.2-sol 固定为 high 档位。",
      });
    }
    return {
      role: target.role,
      providerInstanceId: target.providerInstanceId,
      model,
      options,
    } satisfies SwarmRoute;
  }

  if (!SYNC_VARIANT_MODELS.has(model)) {
    return yield* new SwarmFailure({
      code: "forbidden_model",
      message: `OpenCode 模型 ${model} 不在白名单内。`,
    });
  }
  const options = normalized.filter((option) => option.id === "variant");
  const variant = optionValue(options, "variant");
  if (variant === undefined) {
    options.push({ id: "variant", value: "high" });
  } else if (variant !== "high") {
    return yield* new SwarmFailure({
      code: "invalid_options",
      message: 'magpie 系列模型固定 variant: "high"。',
    });
  }
  return {
    role: target.role,
    providerInstanceId: target.providerInstanceId,
    model,
    options,
  } satisfies SwarmRoute;
});

export const resolveRoute = Effect.fn("SwarmRouterGuard.resolveRoute")(function* (input: {
  readonly spec: SwarmMcpMemberSpec;
  readonly coordinator: SwarmCoordinatorRoute;
}) {
  if (input.spec.preset === undefined && input.spec.target === undefined) {
    return yield* new SwarmFailure({
      code: "invalid_request",
      message: "成员需要 preset 或 target 之一。",
    });
  }
  if (input.spec.target !== undefined) {
    return yield* validateTarget(input.spec.target as SwarmMcpTarget, input.coordinator);
  }
  const preset = PRESETS[input.spec.preset as SwarmRolePreset];
  return yield* validateTarget(
    {
      role: preset.role,
      providerInstanceId: preset.providerInstanceId,
      model: preset.model,
      options: preset.options,
    },
    input.coordinator,
  );
});
