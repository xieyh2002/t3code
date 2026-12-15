import {
  type OrchestratorMcpTaskRole,
  type ProviderInstanceId,
  type ProviderOptionSelection,
  type CrewBudget,
  CrewFailure,
  type CrewMcpMemberSpec,
  type CrewMcpTarget,
  type CrewRolePreset,
  type CrewWorkspaceMode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

export interface CrewRoute {
  readonly role: OrchestratorMcpTaskRole;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly options: ReadonlyArray<ProviderOptionSelection>;
}

export const PRESETS: Readonly<Record<CrewRolePreset, CrewRoute>> = {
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
export const defaultWorkspace: Readonly<Record<CrewRolePreset, CrewWorkspaceMode>> = {
  "ui-design": "inherit",
  frontend: "worktree",
  backend: "worktree",
  docs: "inherit",
  summary: "inherit",
  escalation: "worktree",
};

export const DEFAULT_BUDGET: CrewBudget = {
  maxTurns: 40,
  pairPingPong: 3,
  maxMembers: 12,
};

const normalizeOptions = (
  options: CrewMcpTarget["options"] | undefined,
): ReadonlyArray<ProviderOptionSelection> => {
  if (options === undefined) return [];
  if (Array.isArray(options)) return options;
  // The contract also decodes a `{ id: value }` record at runtime.
  return Object.entries(options as unknown as Record<string, unknown>).map(([id, value]) => ({
    id,
    value: value as string | boolean,
  }));
};

export const validateTarget = Effect.fn("CrewRouterGuard.validateTarget")(function* (
  target: CrewMcpTarget,
) {
  const options = normalizeOptions(target.options);
  if (new Set(options.map((option) => option.id)).size !== options.length) {
    return yield* new CrewFailure({ code: "invalid_options", message: "路由选项 ID 不能重复。" });
  }
  return {
    role: target.role,
    providerInstanceId: target.providerInstanceId,
    model: target.model.trim(),
    options,
  } satisfies CrewRoute;
});

export const resolveRoute = Effect.fn("CrewRouterGuard.resolveRoute")(function* ({
  spec,
}: {
  readonly spec: CrewMcpMemberSpec;
}) {
  if (spec.target) return yield* validateTarget(spec.target);
  if (spec.preset) return PRESETS[spec.preset];
  return yield* new CrewFailure({
    code: "invalid_request",
    message: "成员需要 preset 或 target 之一。",
  });
});
