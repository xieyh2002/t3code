// Realistic snapshots captured from T3 Code model caches (2026-12-14).
const SNAPSHOTS = {
  antigravity: {
    instanceId: "antigravity",
    driverKind: "antigravity",
    displayName: "aoko",
    status: "ready",
    enabled: true,
    isAvailable: true,
    continuationGroupKey: "antigravity:instance:antigravity",
    models: [
      {
        slug: "gemini-4-neon",
        name: "Gemini 4 Neon",
        isDefault: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "thought_level",
              label: "Thinking Level",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra" },
              ],
              currentValue: "high",
              role: "reasoning",
            },
          ],
        },
      },
      {
        slug: "gemini-4-carbon",
        name: "Gemini 4 Carbon",
        capabilities: {
          optionDescriptors: [
            {
              id: "thought_level",
              label: "Thinking Level",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
              currentValue: "high",
              role: "reasoning",
            },
          ],
        },
      },
      {
        slug: "gemini-4-hydrogen",
        name: "Gemini 4 Hydrogen",
        capabilities: {
          optionDescriptors: [
            {
              id: "thought_level",
              label: "Thinking Level",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra" },
              ],
              currentValue: "high",
              role: "reasoning",
            },
          ],
        },
      },
      {
        slug: "gemini-pro-orchestrator-neon",
        name: "Orchestrator (Neon)",
        capabilities: { optionDescriptors: [] },
      },
      {
        slug: "gemini-pro-orchestrator",
        name: "Orchestrator (Carbon)",
        capabilities: { optionDescriptors: [] },
      },
      {
        slug: "gemini-pro-orchestrator-argon",
        name: "Orchestrator (Argon)",
        capabilities: { optionDescriptors: [] },
      },
      {
        slug: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        capabilities: {
          optionDescriptors: [
            {
              id: "thought_level",
              label: "Thinking Level",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
              currentValue: "medium",
              role: "reasoning",
            },
          ],
        },
      },
      {
        slug: "claude-sonnet-5-5",
        name: "Claude Sonnet 5.5",
        capabilities: {
          optionDescriptors: [
            {
              id: "thought_level",
              label: "Thinking Level",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
              currentValue: "medium",
              role: "reasoning",
            },
          ],
        },
      },
    ],
  },
  codex: {
    instanceId: "codex",
    driverKind: "codex",
    displayName: "Codex",
    status: "ready",
    enabled: true,
    isAvailable: true,
    continuationGroupKey: "codex:home:/home/aoko/.codex",
    models: [
      {
        slug: "gpt-6.3-astra",
        name: "GPT-6.3-Astra",
        isDefault: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low", isDefault: true },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
                { id: "persistent", label: "persistent" },
              ],
              currentValue: "low",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "2x speed, increased usage" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-6.2-sol",
        name: "GPT-6.2-Sol",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low", isDefault: true },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
              ],
              currentValue: "low",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "2x speed, increased usage" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-6.2-astra",
        name: "GPT-6.2-Astra",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low", isDefault: true },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
              ],
              currentValue: "low",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "2x speed, increased usage" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-6.1-terra",
        name: "GPT-6.1 Terra",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low", isDefault: true },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
              ],
              currentValue: "low",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "1.5x speed" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-6.1-sol",
        name: "GPT-6.1-Sol",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low", isDefault: true },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
              ],
              currentValue: "low",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "2x speed, increased usage" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-6-astra",
        name: "GPT-6-Astra",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
              ],
              currentValue: "medium",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "2x speed, increased usage" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-6-sol",
        name: "GPT-6-Sol",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
              ],
              currentValue: "medium",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "1.5x speed" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-6-luna",
        name: "GPT-6-Luna",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
              ],
              currentValue: "medium",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "1.5x speed" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-5.6-sol",
        name: "GPT-5.6-Sol",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low", isDefault: true },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
              ],
              currentValue: "low",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "1.5x speed, increased usage" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-5.6-terra",
        name: "GPT-5.6-Terra",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultra", label: "Ultra" },
              ],
              currentValue: "medium",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "1.5x speed, increased usage" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-5.6-luna",
        name: "GPT-5.6-Luna",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
              ],
              currentValue: "medium",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "1.5x speed, increased usage" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
      {
        slug: "gpt-5.5",
        name: "GPT-5.5",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
              ],
              currentValue: "medium",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "default", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast", description: "1.5x speed, increased usage" },
              ],
              currentValue: "default",
            },
          ],
        },
      },
    ],
  },
  claudeAgent: {
    instanceId: "claudeAgent",
    driverKind: "claudeAgent",
    displayName: "Claude",
    status: "ready",
    enabled: true,
    isAvailable: true,
    continuationGroupKey: "claude:home:/home/aoko/.claude",
    models: [
      {
        slug: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        isDefault: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "ultracode", label: "Ultracode", type: "boolean" },
            { id: "fastMode", label: "Fast Mode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-sonnet-5-5",
        name: "Claude Sonnet 5.5",
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "ultracode", label: "Ultracode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-fable-5-2",
        name: "Claude Fable 5.2",
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "ultracode", label: "Ultracode", type: "boolean" },
            { id: "fastMode", label: "Fast Mode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-fable-5-1",
        name: "Claude Fable 5.1",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "ultracode", label: "Ultracode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-fable-5",
        name: "Claude Fable 5",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "ultracode", label: "Ultracode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-opus-5",
        name: "Claude Opus 5",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "ultracode", label: "Ultracode", type: "boolean" },
            { id: "fastMode", label: "Fast Mode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-opus-4-8",
        name: "Claude Opus 4.8",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "ultracode", label: "Ultracode", type: "boolean" },
            { id: "fastMode", label: "Fast Mode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-opus-4-7",
        name: "Claude Opus 4.7",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High", isDefault: true },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "fastMode", label: "Fast Mode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-opus-4-6",
        name: "Claude Opus 4.6",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "fastMode", label: "Fast Mode", type: "boolean" },
            {
              id: "contextWindow",
              label: "Context Window",
              type: "select",
              options: [
                { id: "200k", label: "200k" },
                { id: "1m", label: "1M", isDefault: true },
              ],
            },
          ],
        },
      },
      {
        slug: "claude-opus-4-5",
        name: "Claude Opus 4.5",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
                { id: "max", label: "Max" },
              ],
            },
            { id: "fastMode", label: "Fast Mode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-sonnet-5",
        name: "Claude Sonnet 5",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
          ],
        },
      },
      {
        slug: "claude-sonnet-4-6",
        name: "Claude Sonnet 4.6",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            {
              id: "contextWindow",
              label: "Context Window",
              type: "select",
              options: [
                { id: "200k", label: "200k", isDefault: true },
                { id: "1m", label: "1M" },
              ],
            },
          ],
        },
      },
      {
        slug: "claude-haiku-5-5",
        name: "Claude Haiku 5.5",
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
                { id: "ultrathink", label: "Ultrathink" },
              ],
              promptInjectedValues: ["ultrathink"],
            },
            { id: "ultracode", label: "Ultracode", type: "boolean" },
          ],
        },
      },
      {
        slug: "claude-haiku-4-5",
        name: "Claude Haiku 4.5",
        isLegacy: true,
        capabilities: {
          optionDescriptors: [
            { id: "thinking", label: "Thinking", type: "boolean", currentValue: true },
          ],
        },
      },
      {
        slug: "group/aoko[1m]",
        name: "Aoko 自动",
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "default", label: "Default", isDefault: true },
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
              ],
            },
          ],
        },
      },
    ],
  },
  opencode: {
    instanceId: "opencode",
    driverKind: "opencode",
    displayName: "OpenCode",
    status: "ready",
    enabled: true,
    isAvailable: true,
    continuationGroupKey: "opencode:instance:opencode",
    models: [
      { slug: "opencode/big-pickle", name: "Big Pickle", capabilities: { optionDescriptors: [] } },
      {
        slug: "magpie/group/deepseek-v4.1-flash",
        name: "DeepSeek V4.1 Flash (magpie)",
        subProvider: "magpie",
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "t3:default", label: "Default" },
                { id: "low", label: "Low" },
                { id: "high", label: "High" },
                { id: "max", label: "Max" },
              ],
              currentValue: "t3:default",
            },
          ],
        },
      },
      {
        slug: "opencode/deepseek-v4.1-flash-free",
        name: "DeepSeek V4.1 Flash Free",
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "t3:default", label: "Default" },
                { id: "low", label: "Low" },
                { id: "high", label: "High", isDefault: true },
                { id: "max", label: "Max" },
              ],
              currentValue: "t3:default",
            },
          ],
        },
      },
      {
        slug: "opencode/flint-v1.1-free",
        name: "Flint 1.1 Free",
        capabilities: { optionDescriptors: [] },
      },
      {
        slug: "magpie/workbuddy/glm-5.4",
        name: "GLM 5.4 (magpie)",
        subProvider: "magpie",
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "t3:default", label: "Default" },
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
              currentValue: "t3:default",
            },
          ],
        },
      },
      {
        slug: "opencode/hy4-flash-free",
        name: "Hy4 flash Free",
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "t3:default", label: "Default" },
                { id: "none", label: "None" },
                { id: "high", label: "High", isDefault: true },
              ],
              currentValue: "t3:default",
            },
          ],
        },
      },
      {
        slug: "opencode/iceman-free",
        name: "Iceman Free",
        capabilities: { optionDescriptors: [] },
      },
      {
        slug: "opencode/mimo-v2.6-flash-free",
        name: "MiMo-V2.6-Flash Free",
        capabilities: { optionDescriptors: [] },
      },
      {
        slug: "magpie/workbuddy/minimax-m4",
        name: "MiniMax M4 (magpie)",
        subProvider: "magpie",
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "t3:default", label: "Default" },
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
              currentValue: "t3:default",
            },
          ],
        },
      },
      {
        slug: "opencode/muse-ember-1.1-free",
        name: "Muse Ember 1.1 Free",
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "t3:default", label: "Default" },
                { id: "minimal", label: "Minimal" },
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
              ],
              currentValue: "t3:default",
            },
          ],
        },
      },
      {
        slug: "opencode/nemotron-3.5-lightning-free",
        name: "Nemotron 3.5 Lightning Free",
        capabilities: { optionDescriptors: [] },
      },
      {
        slug: "opencode/nemotron-3.5-super-vl-free",
        name: "Nemotron 3.5 Super VL Free",
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "t3:default", label: "Default" },
                { id: "none", label: "None" },
                { id: "minimal", label: "Minimal" },
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
              ],
              currentValue: "t3:default",
            },
          ],
        },
      },
      {
        slug: "opencode/subq-savant-1.4-free",
        name: "SubQ Savant 1.4 Free",
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "t3:default", label: "Default" },
                { id: "low", label: "Low" },
                { id: "high", label: "High", isDefault: true },
                { id: "max", label: "Max" },
              ],
              currentValue: "t3:default",
            },
          ],
        },
      },
      {
        slug: "opencode/tidepool-alpha-free",
        name: "Tidepool Alpha Free",
        capabilities: {
          optionDescriptors: [
            {
              id: "variant",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "t3:default", label: "Default" },
                { id: "minimal", label: "Minimal" },
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
              ],
              currentValue: "t3:default",
            },
          ],
        },
      },
    ],
  },
} satisfies Record<string, CapsuleEntry>;
import { test } from "vite-plus/test";
import * as NodeAssert from "node:assert/strict";

import {
  isOrchestratorSlug,
  resolveOrchestratorPair,
  resolveModelEffort,
  buildCapsuleViewModel,
  computePanelAnchor,
  resolvePanelPlacement,
  type BridgeHost,
  type CapsuleEntry,
  type CapsuleModel,
  type Descriptor,
  type ActiveTraits,
  formatEffortLabel,
  isEffortDescriptor,
} from "./adapter";
import { acpIconSource, NativePickerIcon, ProviderIcon } from "./ProviderIcons";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const EFFORT_IDS = ["thought_level", "reasoningEffort", "effort", "variant", "thinking"];
const isEffort = (descriptor: Descriptor) =>
  isEffortDescriptor(descriptor) || (!!descriptor && EFFORT_IDS.includes(descriptor.id));

type Option = { id: string; value: unknown };
type ModelOptions = Record<string, Option[]> | Map<string, Option[]>;

function readOptions(host: { modelOptionsByInstance: ModelOptions }, instanceId: string) {
  const container = host.modelOptionsByInstance;
  if (!container) return [];
  const value = container instanceof Map ? container.get(instanceId) : container[instanceId];
  return Array.isArray(value) ? value : [];
}

function buildActiveTraits(
  host: { modelOptionsByInstance: ModelOptions },
  entry: CapsuleEntry,
  model: CapsuleModel,
) {
  const descriptors = model?.capabilities?.optionDescriptors ?? [];
  const effortDescriptor = descriptors.find(isEffort) ?? null;
  const values = new Map<string, unknown>();
  for (const descriptor of descriptors) {
    const stored = readOptions(host, entry.instanceId).find(
      (option) => option.id === descriptor.id,
    );
    if (stored) values.set(descriptor.id, stored.value);
    else if (descriptor.currentValue !== undefined)
      values.set(descriptor.id, descriptor.currentValue);
    else if (descriptor.type === "boolean") values.set(descriptor.id, false);
    else
      values.set(
        descriptor.id,
        descriptor.options?.find((option) => option.isDefault)?.id ??
          descriptor.options?.[0]?.id ??
          null,
      );
  }

  const writeBack = () => {
    const list = [...values.entries()].map(([id, value]) => ({ id, value }));
    if (host.modelOptionsByInstance instanceof Map)
      host.modelOptionsByInstance.set(entry.instanceId, list);
    else host.modelOptionsByInstance[entry.instanceId] = list;
  };

  const traits = {
    effort: effortDescriptor ? { kind: effortDescriptor.type, descriptor: effortDescriptor } : null,
    speedSelect: descriptors.find((descriptor) => descriptor.id === "serviceTier") ?? null,
    fastToggle: descriptors.find((descriptor) => descriptor.id === "fastMode") ?? null,
    ultracodeToggle: descriptors.find((descriptor) => descriptor.id === "ultracode") ?? null,
    others: descriptors
      .filter(
        (descriptor) =>
          !isEffort(descriptor) &&
          !["serviceTier", "fastMode", "ultracode"].includes(descriptor.id),
      )
      .map((descriptor) => ({ kind: descriptor.type, descriptor })),
    modelIsUnavailable: false,
    ultrathinkInBodyText: false,
    ultrathinkPromptControlled: false,
    selectValue(descriptor: Descriptor) {
      const value = values.get(descriptor?.id);
      if (value === undefined || value === null) return "";
      return String(value);
    },
    currentLabel(descriptor: Descriptor) {
      const value = values.get(descriptor?.id);
      return descriptor?.options?.find((option) => option.id === value)?.label ?? null;
    },
    listOptions(descriptor: Descriptor) {
      // Mirrors real T3 Code `WW(descriptor)`: always filters promptInjectedValues even when controlled.
      const options = descriptor?.options ?? [];
      const injected = descriptor?.promptInjectedValues ?? [];
      return options.filter((option) => !injected.includes(option.id));
    },
    changeSelect(descriptor: Descriptor, optionId: string) {
      values.set(descriptor.id, optionId);
      writeBack();
    },
    changeBoolean(descriptorId: string, value: boolean) {
      values.set(descriptorId, value);
      writeBack();
    },
  };
  return traits;
}

type HostFixture = Omit<Partial<BridgeHost>, "modelOptionsByInstance" | "activeTraits"> & {
  entries: CapsuleEntry[];
  selectedInstanceId: string;
  selectedModel: string;
  options?: Option[];
  sticky?: BridgeHost["stickyOptionsByModelByProvider"];
  traitOverrides?: ActiveTraits | null;
  modelOptionsByInstance?: ModelOptions;
};

function createHost({
  entries,
  selectedInstanceId,
  selectedModel,
  options = [],
  sticky = {},
  traitOverrides = null,
  ...overrides
}: HostFixture) {
  const host = {
    containerEl: null,
    anchorEl: null,
    selectedProvider: null,
    selectedInstanceId,
    selectedModel,
    instanceEntries: entries,
    modelOptionsByInstance: { [selectedInstanceId]: options } as ModelOptions,
    stickyOptionsByModelByProvider: sticky,
    activeTraits: null as ActiveTraits | null,
    lockedProvider: null,
    lockedContinuationGroupKey: null,
    multipleModelsEnabled: false,
    showProviderUnavailable: false,
    disabled: false,
    modelPickerOpen: false,
    selectModel(instanceId: string, slug: string) {
      host.selectedInstanceId = instanceId;
      host.selectedModel = slug;
      refresh();
    },
    openNativePicker() {
      host.modelPickerOpen = true;
    },
    closeNativePicker() {
      host.modelPickerOpen = false;
    },
    getModelDisabledReason() {
      return null;
    },
    ...overrides,
  };

  function refresh() {
    const entry = entries.find((item) => item.instanceId === host.selectedInstanceId) ?? null;
    const model = entry?.models.find((item) => item.slug === host.selectedModel) ?? null;
    host.activeTraits =
      entry && model
        ? Object.assign(buildActiveTraits(host, entry, model), traitOverrides ?? {})
        : null;
  }

  refresh();
  return host;
}

const entry = (
  key: keyof typeof SNAPSHOTS,
  overrides: Partial<CapsuleEntry> = {},
): CapsuleEntry => ({ ...structuredClone(SNAPSHOTS[key]), accentColor: null, ...overrides });
const ALL = () => [entry("antigravity"), entry("codex"), entry("claudeAgent"), entry("opencode")];
const rowFor = (vm: ReturnType<typeof buildCapsuleViewModel>, slug: string) =>
  vm.rows.find((row) => row.baseSlug === slug);

type View = ReturnType<typeof buildCapsuleViewModel>;

function present<T>(value: T | null | undefined): T {
  NodeAssert.ok(value !== null && value !== undefined);
  return value;
}

function orchestrator(view: View) {
  const slot = view.middleSlot;
  NodeAssert.ok(slot.kind === "orchestrator");
  return slot;
}

function secondary(view: View) {
  const slot = view.middleSlot;
  NodeAssert.ok(slot.kind === "secondary");
  return slot.items;
}

test("isOrchestratorSlug matches orchestrator + coordinator slugs only", () => {
  for (const slug of [
    "gemini-pro-orchestrator",
    "gemini-pro-orchestrator-neon",
    "gemini-pro-orchestrator-argon",
    "gemini-pro-coordinator",
  ]) {
    NodeAssert.equal(isOrchestratorSlug(slug), true, slug);
  }
  for (const slug of [
    "gemini-4-neon",
    "gemini-4-carbon",
    "claude-opus-5-5",
    "gemini-pro-orchestratorx",
    "",
    null,
    undefined,
    42,
  ]) {
    NodeAssert.equal(isOrchestratorSlug(slug), false, String(slug));
  }
});

test("resolveOrchestratorPair maps the explicit Antigravity pairs", () => {
  const models = SNAPSHOTS.antigravity.models;
  NodeAssert.deepEqual(resolveOrchestratorPair(models, "gemini-4-neon"), {
    standalone: "gemini-4-neon",
    orchestrator: "gemini-pro-orchestrator-neon",
  });
  NodeAssert.deepEqual(resolveOrchestratorPair(models, "gemini-pro-orchestrator-neon"), {
    standalone: "gemini-4-neon",
    orchestrator: "gemini-pro-orchestrator-neon",
  });
  // Carbon folds into the bare orchestrator slug.
  NodeAssert.deepEqual(resolveOrchestratorPair(models, "gemini-4-carbon"), {
    standalone: "gemini-4-carbon",
    orchestrator: "gemini-pro-orchestrator",
  });
  NodeAssert.deepEqual(resolveOrchestratorPair(models, "gemini-pro-orchestrator"), {
    standalone: "gemini-4-carbon",
    orchestrator: "gemini-pro-orchestrator",
  });
});

test("resolveOrchestratorPair filters counterparts that the provider does not ship", () => {
  const models = SNAPSHOTS.antigravity.models;
  // Hydrogen / Claude have no orchestrator counterpart.
  NodeAssert.deepEqual(resolveOrchestratorPair(models, "gemini-4-hydrogen"), {
    standalone: "gemini-4-hydrogen",
    orchestrator: null,
  });
  // Argon orchestrator exists without a standalone `gemini-4-argon`.
  NodeAssert.deepEqual(resolveOrchestratorPair(models, "gemini-pro-orchestrator-argon"), {
    standalone: null,
    orchestrator: "gemini-pro-orchestrator-argon",
  });
  // Without a model list the candidate mapping is returned unfiltered.
  NodeAssert.deepEqual(resolveOrchestratorPair(null, "gemini-4-hydrogen"), {
    standalone: "gemini-4-hydrogen",
    orchestrator: "gemini-pro-orchestrator-hydrogen",
  });
});

test("resolveOrchestratorPair falls back to the generic gemini-*-<variant> rule", () => {
  const models = [{ slug: "gemini-5-xenon" }, { slug: "gemini-pro-orchestrator-xenon" }];
  NodeAssert.deepEqual(resolveOrchestratorPair(models, "gemini-5-xenon"), {
    standalone: "gemini-5-xenon",
    orchestrator: "gemini-pro-orchestrator-xenon",
  });
  NodeAssert.deepEqual(resolveOrchestratorPair(models, "gemini-pro-orchestrator-xenon"), {
    standalone: "gemini-5-xenon",
    orchestrator: "gemini-pro-orchestrator-xenon",
  });
});

test("antigravity: hides all orchestrator rows including orphan Argon while keeping slider visible", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "antigravity",
    selectedModel: "gemini-4-neon",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.fallbackToNative, false);
  NodeAssert.deepEqual(
    vm.rows.map((row) => row.baseSlug),
    [
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-4-hydrogen",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
    ],
  );
  NodeAssert.equal(rowFor(vm, "gemini-pro-orchestrator-neon"), undefined);
  NodeAssert.equal(rowFor(vm, "gemini-pro-orchestrator"), undefined);
  NodeAssert.equal(rowFor(vm, "gemini-pro-orchestrator-argon"), undefined);
  NodeAssert.equal(vm.orchestratorActive, false);
});

test("antigravity: Orchestrator is checked, toggles back to standalone, and keeps effort slider visible (locked)", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "antigravity",
    selectedModel: "gemini-pro-orchestrator-neon",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.orchestratorActive, true);
  NodeAssert.equal(vm.middleSlot.kind, "orchestrator");
  NodeAssert.equal(vm.middleSlot.visible, true);
  NodeAssert.equal(orchestrator(vm).checked, true);
  NodeAssert.equal(orchestrator(vm).disabled, false);
  NodeAssert.equal(orchestrator(vm).targetSlug, "gemini-4-neon");
  NodeAssert.equal(vm.middleSlot.modelName, "Gemini 4 Neon");
  NodeAssert.ok(vm.effortBar, "effort slider stays visible on Orchestrator");
  NodeAssert.equal(present(vm.effortBar).disabled, true);
  NodeAssert.equal(present(vm.effortBar).locked, true);
  NodeAssert.equal(present(vm.effortBar).levels.length, 4);
  NodeAssert.match(present(vm.effortBar).lockedReason ?? "", /Orchestrator/);
  NodeAssert.equal(vm.trigger.effortLabel, null);

  // The Neon row stays highlighted and routes to the orchestrator slug.
  const neon = rowFor(vm, "gemini-4-neon");
  NodeAssert.equal(neon?.isActive, true);
  NodeAssert.equal(neon?.slug, "gemini-pro-orchestrator-neon");
  NodeAssert.equal(vm.trigger.leadingBadge, "orchestrator");
  NodeAssert.equal(vm.trigger.modelName, "Gemini 4 Neon");
});

test("antigravity: resolves antigravity-default alias and disables unavailable orchestrator target", () => {
  const aliasHost = createHost({
    entries: ALL(),
    selectedInstanceId: "antigravity",
    selectedModel: "antigravity-default",
  });
  const aliasVm = buildCapsuleViewModel(aliasHost, null, null);
  NodeAssert.equal(aliasVm.activeModelSlug, "gemini-4-neon");
  NodeAssert.equal(rowFor(aliasVm, "gemini-4-neon")?.isActive, true);
  NodeAssert.equal(aliasVm.trigger.modelName, "Gemini 4 Neon");

  const disabledTargetHost = createHost({
    entries: ALL(),
    selectedInstanceId: "antigravity",
    selectedModel: "gemini-4-neon",
    getModelDisabledReason: (_id, slug) =>
      slug === "gemini-pro-orchestrator-neon" ? "Orchestrator 暂时不可用" : null,
  });
  const disabledVm = buildCapsuleViewModel(disabledTargetHost, null, null);
  NodeAssert.equal(orchestrator(disabledVm).disabled, true);
  NodeAssert.equal(orchestrator(disabledVm).tooltip, "Orchestrator 暂时不可用");
  NodeAssert.equal(orchestrator(disabledVm).targetSlug, null);

  const sendingHost = createHost({
    entries: ALL(),
    selectedInstanceId: "antigravity",
    selectedModel: "gemini-4-neon",
    disabled: true,
  });
  const sendingVm = buildCapsuleViewModel(sendingHost, null, null);
  NodeAssert.equal(orchestrator(sendingVm).disabled, true);
  NodeAssert.equal(sendingVm.trigger.disabled, true);
});

test("antigravity: standalone Neon offers the Orchestrator counterpart", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "antigravity",
    selectedModel: "gemini-4-neon",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.middleSlot.kind, "orchestrator");
  NodeAssert.equal(orchestrator(vm).checked, false);
  NodeAssert.equal(orchestrator(vm).disabled, false);
  NodeAssert.equal(orchestrator(vm).targetSlug, "gemini-pro-orchestrator-neon");
  NodeAssert.equal(vm.middleSlot.modelName, "Gemini 4 Neon");
  // Rows route to their standalone slug while Orchestrator is off.
  NodeAssert.equal(rowFor(vm, "gemini-4-neon")?.slug, "gemini-4-neon");
  NodeAssert.equal(vm.trigger.leadingBadge, null);
});

test("antigravity: Orchestrator is disabled on models without a counterpart", () => {
  for (const slug of ["gemini-4-hydrogen", "claude-opus-5-5"]) {
    const host = createHost({
      entries: ALL(),
      selectedInstanceId: "antigravity",
      selectedModel: slug,
    });
    const vm = buildCapsuleViewModel(host, null, null);

    NodeAssert.equal(vm.middleSlot.kind, "orchestrator", slug);
    NodeAssert.equal(vm.middleSlot.visible, true, slug);
    NodeAssert.equal(orchestrator(vm).checked, false, slug);
    NodeAssert.equal(orchestrator(vm).disabled, true, slug);
    NodeAssert.equal(orchestrator(vm).targetSlug, null, slug);
    NodeAssert.equal(orchestrator(vm).tooltip, "This model does not support Orchestrator", slug);
  }
});

test("antigravity: hides orphan orchestrator row even when currently selected", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "antigravity",
    selectedModel: "gemini-pro-orchestrator-argon",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  // All orchestrator models are hidden from the model list.
  NodeAssert.equal(rowFor(vm, "gemini-pro-orchestrator-argon"), undefined);
  NodeAssert.equal(rowFor(vm, "gemini-pro-orchestrator-neon"), undefined);
  NodeAssert.equal(rowFor(vm, "gemini-pro-orchestrator"), undefined);

  NodeAssert.equal(orchestrator(vm).checked, true);
  NodeAssert.equal(orchestrator(vm).disabled, true);
  NodeAssert.equal(orchestrator(vm).targetSlug, null);
  NodeAssert.equal(orchestrator(vm).tooltip, "This model has no standalone version");
  NodeAssert.equal(vm.trigger.leadingBadge, "orchestrator");
  NodeAssert.equal(vm.trigger.modelName, "Orchestrator (Argon)");
  NodeAssert.ok(vm.effortBar, "effort slider stays visible on orphan Orchestrator");
  NodeAssert.equal(present(vm.effortBar).disabled, true);
  NodeAssert.equal(present(vm.effortBar).locked, true);
  NodeAssert.equal(present(vm.effortBar).levels.length, 3);
  NodeAssert.equal(present(vm.effortBar).selectedId, "auto");
  NodeAssert.match(present(vm.effortBar).lockedReason ?? "", /Orchestrator/);
});

test("antigravity: switching Orchestrator on routes other rows through their counterpart", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "antigravity",
    selectedModel: "gemini-pro-orchestrator-neon",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  // Carbon has a counterpart -> clicking it must select the orchestrator slug.
  NodeAssert.equal(rowFor(vm, "gemini-4-carbon")?.slug, "gemini-pro-orchestrator");
  // Hydrogen / Claude have none -> clicking selects the standalone slug.
  NodeAssert.equal(rowFor(vm, "gemini-4-hydrogen")?.slug, "gemini-4-hydrogen");
  NodeAssert.equal(rowFor(vm, "claude-opus-5-5")?.slug, "claude-opus-5-5");
});

test("antigravity: effort resolves from thought_level and keeps xhigh as Extra High", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "antigravity",
    selectedModel: "gemini-4-neon",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  const neon = rowFor(vm, "gemini-4-neon");
  NodeAssert.equal(neon?.effortLabel, "High");
  NodeAssert.equal(neon.effortId, "high");
  NodeAssert.equal(neon.effortCount, 4);
  NodeAssert.deepEqual(
    present(vm.effortBar).levels.map((level) => level.label),
    ["Low", "Medium", "High", "Extra High"],
  );
  NodeAssert.equal(present(vm.effortBar).selectedId, "high");
  NodeAssert.equal(vm.trigger.effortLabel, "High");
});

test("codex: never shows Orchestrator and exposes a single Fast capsule", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(
    vm.rows.some((row) => isOrchestratorSlug(row.baseSlug)),
    false,
  );
  NodeAssert.equal(vm.middleSlot.kind, "secondary");
  NodeAssert.equal(secondary(vm).length, 1);

  const [fast] = secondary(vm);
  NodeAssert.equal(fast?.id, "serviceTier");
  NodeAssert.equal(fast?.kind, "select");
  NodeAssert.equal(fast?.label, "Fast");
  NodeAssert.equal(fast?.icon, "bolt");
  NodeAssert.equal(fast?.active, false);
  NodeAssert.equal(fast?.nextValue, "priority");
  NodeAssert.equal(fast?.disabled, false);
  NodeAssert.equal(vm.trigger.leadingBadge, null);
});

test("codex: Fast capsule toggles priority <-> default", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
    options: [{ id: "serviceTier", value: "priority" }],
  });
  const vm = buildCapsuleViewModel(host, null, null);

  const [fast] = secondary(vm);
  NodeAssert.equal(fast?.active, true);
  NodeAssert.equal(fast?.nextValue, "default");
  NodeAssert.equal(fast?.activeLabel, "Fast");
  NodeAssert.equal(vm.trigger.leadingBadge, "fast");
});

test("codex: resolves all 7 effort levels on gpt-6.3-astra", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.deepEqual(
    present(vm.effortBar).levels.map((level) => level.id),
    ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"],
  );
  NodeAssert.deepEqual(
    present(vm.effortBar).levels.map((level) => level.label),
    ["Low", "Medium", "High", "Extra High", "Max", "Ultra", "Persistent"],
  );
  NodeAssert.equal(present(vm.effortBar).levels[0]?.isDefault, true);
  NodeAssert.equal(present(vm.effortBar).selectedId, "low");
  NodeAssert.equal(present(vm.effortBar).modelName, "GPT-6.3-Astra");
});

test("codex: legacy models are flagged for collapsing unless selected", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.legacyCount, 5);
  NodeAssert.equal(vm.activeIsLegacy, false);
  NodeAssert.deepEqual(
    vm.rows.filter((row) => row.isLegacy).map((row) => row.baseSlug),
    ["gpt-6-sol", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5"],
  );

  host.selectModel("codex", "gpt-5.5");
  const legacyVm = buildCapsuleViewModel(host, null, null);
  NodeAssert.equal(legacyVm.activeIsLegacy, true);
  NodeAssert.equal(rowFor(legacyVm, "gpt-5.5")?.isActive, true);
});

test("codex: sticky options drive non-active rows", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
    sticky: { codex: { "gpt-6.2-sol": [{ id: "reasoningEffort", value: "max" }] } },
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(rowFor(vm, "gpt-6.2-sol")?.effortLabel, "Max");
  NodeAssert.equal(rowFor(vm, "gpt-6.2-sol")?.effortId, "max");
  NodeAssert.equal(rowFor(vm, "gpt-6.3-astra")?.effortLabel, "Low");
});

test("claudeAgent: shows split Fast + Ultracode capsules on claude-opus-5-5", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "claudeAgent",
    selectedModel: "claude-opus-5-5",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.middleSlot.kind, "secondary");
  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.id),
    ["fastMode", "ultracode"],
  );
  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.label),
    ["Fast", "Ultracode"],
  );
  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.icon),
    ["bolt", "ultracode"],
  );
  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.kind),
    ["boolean", "boolean"],
  );
  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.active),
    [false, false],
  );
  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.nextValue),
    [true, true],
  );
  NodeAssert.equal(vm.middleSlot.modelName, "Claude Opus 5.5");
});

test("claudeAgent: ultracode / fastMode reflect the active values", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "claudeAgent",
    selectedModel: "claude-opus-5-5",
    options: [
      { id: "fastMode", value: true },
      { id: "ultracode", value: true },
    ],
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.active),
    [true, true],
  );
  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.nextValue),
    [false, false],
  );
  NodeAssert.equal(vm.trigger.leadingBadge, "fast");
});

test("claudeAgent: shows Fast + 1M on claude-opus-4-6", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "claudeAgent",
    selectedModel: "claude-opus-4-6",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.id),
    ["fastMode", "contextWindow"],
  );
  const context = present(secondary(vm)[1]);
  NodeAssert.equal(context.kind, "select");
  NodeAssert.equal(context.label, "1M");
  NodeAssert.equal(context.icon, "context");
  NodeAssert.equal(context.active, true, "1m is the shipped default and counts as highlighted");
  NodeAssert.equal(context.nextValue, "200k");

  present(present(host.activeTraits).changeSelect)(
    present(
      present(present(host.activeTraits).others).find(
        (entry) => entry.descriptor.id === "contextWindow",
      ),
    ).descriptor,
    "200k",
  );
  const next = buildCapsuleViewModel(host, null, null);
  NodeAssert.equal(secondary(next)[1]?.active, false);
  NodeAssert.equal(secondary(next)[1]?.nextValue, "1m");
});

test('claudeAgent: hides the middle capsule on "Aoko 自动"', () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "claudeAgent",
    selectedModel: "group/aoko[1m]",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.deepEqual(vm.middleSlot, { kind: "none" });
  NodeAssert.equal(vm.trigger.modelName, "Aoko 自动");
  NodeAssert.equal(present(vm.effortBar).levels[0]?.label, "Default");
});

test("claudeAgent: thinking boolean maps to a 2-stop Off/On slider", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "claudeAgent",
    selectedModel: "claude-haiku-4-5",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.deepEqual(
    present(vm.effortBar).levels.map((level) => ({ id: level.id, label: level.label })),
    [
      { id: "off", label: "Off" },
      { id: "on", label: "On" },
    ],
  );
  NodeAssert.equal(present(vm.effortBar).selectedId, "on");
  NodeAssert.equal(vm.trigger.effortLabel, "On");
  NodeAssert.deepEqual(vm.middleSlot, { kind: "none" });

  present(present(host.activeTraits).changeBoolean)("thinking", false);
  const off = buildCapsuleViewModel(host, null, null);
  NodeAssert.equal(present(off.effortBar).selectedId, "off");
  NodeAssert.equal(off.trigger.effortLabel, "Off");
});

test("claudeAgent: prompt-injected ultrathink stays out of the slider unless controlled (even when listOptions strips it)", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "claudeAgent",
    selectedModel: "claude-opus-5-5",
  });
  const vm = buildCapsuleViewModel(host, null, null);
  NodeAssert.equal(
    present(vm.effortBar).levels.some((level) => level.id === "ultrathink"),
    false,
  );

  const controlled = createHost({
    entries: ALL(),
    selectedInstanceId: "claudeAgent",
    selectedModel: "claude-opus-5-5",
    traitOverrides: {
      ultrathinkPromptControlled: true,
      selectValue: () => "ultrathink",
    },
  });
  const controlledVm = buildCapsuleViewModel(controlled, null, null);
  NodeAssert.equal(
    present(controlledVm.effortBar).levels.some((level) => level.id === "ultrathink"),
    true,
  );
  NodeAssert.equal(present(controlledVm.effortBar).levels.at(-1)?.label, "Ultrathink");
  NodeAssert.equal(present(controlledVm.effortBar).selectedId, "ultrathink");
  NodeAssert.equal(controlledVm.trigger.effortLabel, "Ultrathink");
});

test("claudeAgent: ultrathink in the body text locks the slider", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "claudeAgent",
    selectedModel: "claude-opus-5-5",
    traitOverrides: { ultrathinkInBodyText: true },
  });
  const vm = buildCapsuleViewModel(host, null, null);
  NodeAssert.equal(present(vm.effortBar).locked, true);
  NodeAssert.ok(present(vm.effortBar).lockedReason);
});

test("opencode: maps variant effort and t3:default to Default", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "opencode",
    selectedModel: "magpie/workbuddy/minimax-m4",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.trigger.modelName, "MiniMax M4 (magpie)");
  NodeAssert.equal(vm.trigger.effortLabel, "Default");
  NodeAssert.equal(vm.trigger.effortId, "t3:default");
  NodeAssert.deepEqual(
    present(vm.effortBar).levels.map((level) => level.id),
    ["t3:default", "low", "medium", "high"],
  );
  NodeAssert.equal(present(vm.effortBar).levels[0]?.label, "Default");
});

test("opencode: hides the middle capsule and locks visible effort slider when no descriptors exist", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "opencode",
    selectedModel: "opencode/big-pickle",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.deepEqual(vm.middleSlot, { kind: "none" });
  NodeAssert.ok(
    vm.effortBar,
    "effort slider stays visible even when model has no effort descriptor",
  );
  NodeAssert.equal(present(vm.effortBar).disabled, true);
  NodeAssert.equal(present(vm.effortBar).locked, true);
  NodeAssert.equal(present(vm.effortBar).selectedId, "auto");
  NodeAssert.equal(present(vm.effortBar).levels.length, 3);
  NodeAssert.equal(
    present(vm.effortBar).lockedReason,
    "This model does not support adjustable reasoning effort",
  );
  NodeAssert.equal(vm.trigger.effortLabel, null);
});

test('opencode: unknown non-effort descriptors become "options" capsules', () => {
  const entries = ALL();
  const opencode = present(entries.find((item) => item.instanceId === "opencode"));
  present(present(opencode.models[0]).capabilities).optionDescriptors = [
    {
      id: "variant",
      label: "Reasoning",
      type: "select",
      options: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
      currentValue: "low",
    },
    { id: "webSearch", label: "Web Search", type: "boolean" },
  ];
  const host = createHost({
    entries,
    selectedInstanceId: "opencode",
    selectedModel: "opencode/big-pickle",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.middleSlot.kind, "secondary");
  NodeAssert.deepEqual(
    secondary(vm).map((item) => item.id),
    ["webSearch"],
  );
  NodeAssert.equal(secondary(vm)[0]?.icon, "options");
  NodeAssert.equal(secondary(vm)[0]?.label, "Web Search");
  NodeAssert.equal(secondary(vm)[0]?.kind, "boolean");
});

test("unavailable: getModelDisabledReason greys the row out but keeps it visible", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
    getModelDisabledReason: (instanceId, slug) =>
      slug === "gpt-6.2-sol" ? "该模型已被管理员禁用" : null,
  });
  const vm = buildCapsuleViewModel(host, null, null);

  const disabled = rowFor(vm, "gpt-6.2-sol");
  NodeAssert.ok(disabled, "disabled models stay in the list");
  NodeAssert.equal(disabled.disabled, true);
  NodeAssert.equal(disabled.disabledReason, "该模型已被管理员禁用");
  NodeAssert.equal(rowFor(vm, "gpt-6.3-astra")?.disabled, false);
  NodeAssert.equal(rowFor(vm, "gpt-6.3-astra")?.disabledReason, null);
});

test("unavailable: an unavailable provider disables every row", () => {
  const entries = ALL();
  present(entries.find((item) => item.instanceId === "codex")).isAvailable = false;
  const host = createHost({ entries, selectedInstanceId: "codex", selectedModel: "gpt-6.3-astra" });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(
    vm.rows.every((row) => row.disabled),
    true,
  );
  NodeAssert.equal(vm.rows[0]?.disabledReason, "This provider is unavailable");
});

test("unavailable: model.isUnavailable greys the row out without hiding it", () => {
  const entries = ALL();
  const codex = present(entries.find((item) => item.instanceId === "codex"));
  present(codex.models.find((item) => item.slug === "gpt-6.2-sol")).isUnavailable = true;
  const host = createHost({ entries, selectedInstanceId: "codex", selectedModel: "gpt-6.3-astra" });
  const vm = buildCapsuleViewModel(host, null, null);

  const disabled = rowFor(vm, "gpt-6.2-sol");
  NodeAssert.ok(disabled);
  NodeAssert.equal(disabled.disabled, true);
  NodeAssert.equal(disabled.disabledReason, "This model is unavailable");
  NodeAssert.equal(rowFor(vm, "gpt-6.3-astra")?.disabled, false);
});

test("unavailable: an unavailable active model disables trigger, capsules and slider", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "claudeAgent",
    selectedModel: "claude-opus-5-5",
    traitOverrides: { modelIsUnavailable: true },
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.trigger.disabled, true);
  NodeAssert.equal(present(vm.effortBar).disabled, true);
  NodeAssert.equal(
    secondary(vm).every((item) => item.disabled),
    true,
  );
});

test("tabs: lockedProvider disables mismatched provider tabs", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
    lockedProvider: "codex",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  const codex = vm.tabs.find((tab) => tab.instanceId === "codex");
  const antigravity = vm.tabs.find((tab) => tab.instanceId === "antigravity");
  NodeAssert.equal(codex?.disabled, false);
  NodeAssert.equal(antigravity?.disabled, true);
  NodeAssert.equal(antigravity?.disabledReason, "This thread is locked to another provider");
  NodeAssert.equal(codex.current, true);
  NodeAssert.equal(codex?.active, true);
});

test("tabs: lockedContinuationGroupKey disables mismatched provider tabs", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
    lockedContinuationGroupKey: "codex:home:/home/aoko/.codex",
  });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.tabs.find((tab) => tab.instanceId === "codex")?.disabled, false);
  NodeAssert.equal(vm.tabs.find((tab) => tab.instanceId === "opencode")?.disabled, true);
});

test("tabs: disabled providers are hidden unless they own the thread model", () => {
  const entries = ALL();
  present(entries.find((item) => item.instanceId === "opencode")).status = "disabled";
  const host = createHost({ entries, selectedInstanceId: "codex", selectedModel: "gpt-6.3-astra" });
  const vm = buildCapsuleViewModel(host, null, null);
  NodeAssert.equal(
    vm.tabs.some((tab) => tab.instanceId === "opencode"),
    false,
  );

  const selected = createHost({
    entries,
    selectedInstanceId: "opencode",
    selectedModel: "opencode/big-pickle",
  });
  const selectedVm = buildCapsuleViewModel(selected, null, null);
  NodeAssert.equal(
    selectedVm.tabs.some((tab) => tab.instanceId === "opencode"),
    true,
  );
});

test("tabs: labels use displayName and fall back to a friendly driver label", () => {
  const entries = ALL();
  present(entries.find((item) => item.instanceId === "antigravity")).displayName = "";
  const host = createHost({ entries, selectedInstanceId: "codex", selectedModel: "gpt-6.3-astra" });
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.deepEqual(
    vm.tabs.map((tab) => tab.label),
    ["Antigravity", "Codex", "Claude", "OpenCode"],
  );
});

test("fallback: multipleModelsEnabled, showProviderUnavailable, prefs and missing host", () => {
  const base = { entries: ALL(), selectedInstanceId: "codex", selectedModel: "gpt-6.3-astra" };

  // Draft ("新建会话") threads have multipleModelsEnabled=true even with a single active model.
  const draftSingle = buildCapsuleViewModel(
    createHost({ ...base, multipleModelsEnabled: true }),
    null,
    null,
  );
  NodeAssert.equal(draftSingle.fallbackToNative, false);

  const multiViaList = buildCapsuleViewModel(
    createHost({
      ...base,
      multipleModelsEnabled: true,
      multipleModelSelections: [
        { instanceId: "codex", model: "gpt-6.3-astra" },
        { instanceId: "claudeAgent", model: "claude-opus-5-5" },
      ],
    }),
    null,
    null,
  );
  NodeAssert.equal(multiViaList.fallbackToNative, true);
  NodeAssert.ok(multiViaList.fallbackReason);

  const multiViaPref = buildCapsuleViewModel(
    createHost({ ...base, multipleModelsEnabled: true }),
    null,
    { hasMultipleModelSelections: true },
  );
  NodeAssert.equal(multiViaPref.fallbackToNative, true);
  NodeAssert.ok(multiViaPref.fallbackReason);

  const unavailable = buildCapsuleViewModel(
    createHost({ ...base, showProviderUnavailable: true }),
    null,
    null,
  );
  NodeAssert.equal(unavailable.fallbackToNative, true);

  const pref = buildCapsuleViewModel(createHost(base), null, { useNativePicker: true });
  NodeAssert.equal(pref.fallbackToNative, true);
  NodeAssert.equal(pref.rows.length, 0);

  const missing = buildCapsuleViewModel(null, null, null);
  NodeAssert.equal(missing.fallbackToNative, true);
  NodeAssert.deepEqual(missing.tabs, []);

  const normal = buildCapsuleViewModel(createHost(base), null, null);
  NodeAssert.equal(normal.fallbackToNative, false);
});

test("preview: viewing another tab keeps rows inert, disables middle slot, and locks visible effort slider", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
  });
  const vm = buildCapsuleViewModel(host, "antigravity", null);

  NodeAssert.equal(vm.isPreviewingOtherTab, true);
  NodeAssert.equal(vm.viewedInstanceId, "antigravity");
  NodeAssert.equal(vm.activeInstanceId, "codex");
  NodeAssert.equal(
    vm.rows.every((row) => row.isActive === false),
    true,
  );
  NodeAssert.equal(vm.middleSlot.kind, "orchestrator");
  NodeAssert.equal(orchestrator(vm).disabled, true);
  NodeAssert.equal(orchestrator(vm).tooltip, "Choose a model from this provider first");
  NodeAssert.ok(vm.effortBar, "effort slider stays visible while previewing another tab");
  NodeAssert.equal(present(vm.effortBar).disabled, true);
  NodeAssert.equal(present(vm.effortBar).locked, true);
  NodeAssert.equal(present(vm.effortBar).lockedReason, "Choose a model from this provider first");
  NodeAssert.equal(present(vm.effortBar).modelName, "Gemini 4 Neon");
  NodeAssert.equal(present(vm.effortBar).levels.length, 4);
  // The trigger still describes the thread's real model.
  NodeAssert.equal(vm.trigger.modelName, "GPT-6.3-Astra");
  NodeAssert.equal(vm.tabs.find((tab) => tab.instanceId === "antigravity")?.active, true);
  NodeAssert.equal(vm.tabs.find((tab) => tab.instanceId === "codex")?.current, true);
});

test("preview: secondary capsules of a foreign tab are disabled until a model is picked", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
  });
  const vm = buildCapsuleViewModel(host, "claudeAgent", null);

  NodeAssert.equal(vm.middleSlot.kind, "secondary");
  NodeAssert.equal(vm.middleSlot.modelName, "Claude Opus 5.5");
  NodeAssert.equal(
    secondary(vm).every((item) => item.disabled),
    true,
  );
  NodeAssert.equal(secondary(vm)[0]?.tooltip, "Choose a model from this provider first");
});

test("preview: unknown viewedInstanceId falls back to the thread provider", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
  });
  const vm = buildCapsuleViewModel(host, "does-not-exist", null);

  NodeAssert.equal(vm.viewedInstanceId, "codex");
  NodeAssert.equal(vm.isPreviewingOtherTab, false);
  NodeAssert.ok(vm.effortBar);
});

test("resolveModelEffort: priority is activeTraits > opts > currentValue > isDefault > medium", () => {
  const model = present(SNAPSHOTS.codex.models[0]); // gpt-6.3-astra
  const fromDescriptor = resolveModelEffort(model, null, null, false);
  NodeAssert.equal(fromDescriptor.selectedId, "low");
  NodeAssert.equal(fromDescriptor.count, 7);

  const fromOpts = resolveModelEffort(
    model,
    [{ id: "reasoningEffort", value: "ultra" }],
    null,
    false,
  );
  NodeAssert.equal(fromOpts.selectedId, "ultra");
  NodeAssert.equal(fromOpts.selectedLabel, "Ultra");
  NodeAssert.equal(fromOpts.index, 5);

  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
  });
  const fromTraits = resolveModelEffort(
    model,
    [{ id: "reasoningEffort", value: "ultra" }],
    host.activeTraits,
    true,
  );
  NodeAssert.equal(fromTraits.selectedId, "low", "activeTraits wins over stored options");

  // `medium` is used when nothing else resolves.
  const bare = {
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
      ],
    },
  };
  NodeAssert.equal(resolveModelEffort(bare, null, null, false).selectedId, "medium");

  // No effort descriptor at all.
  const none = resolveModelEffort({ capabilities: { optionDescriptors: [] } }, null, null, false);
  NodeAssert.equal(none.descriptor, null);
  NodeAssert.equal(none.count, 0);
  NodeAssert.equal(none.selectedId, null);
});

test("resolveModelEffort: prompt-injected values are filtered from the levels", () => {
  const model = present(SNAPSHOTS.claudeAgent.models[0]); // claude-opus-5-5
  const effort = resolveModelEffort(model, null, null, false);
  NodeAssert.equal(
    effort.levels.some((level) => level.id === "ultrathink"),
    false,
  );
  NodeAssert.equal(effort.count, 5);
});

test("formatEffortLabel normalises casing", () => {
  NodeAssert.equal(formatEffortLabel("t3:default"), "Default");
  NodeAssert.equal(formatEffortLabel("xhigh"), "Extra High");
  NodeAssert.equal(formatEffortLabel("persistent"), "Persistent");
  NodeAssert.equal(formatEffortLabel("ultrathink"), "Ultrathink");
  NodeAssert.equal(formatEffortLabel("custom", "Custom Label"), "Custom Label");
  NodeAssert.equal(formatEffortLabel(null), null);
});

test("isEffortDescriptor covers ids and the reasoning role", () => {
  NodeAssert.equal(isEffortDescriptor({ id: "thought_level" }), true);
  NodeAssert.equal(isEffortDescriptor({ id: "reasoningEffort" }), true);
  NodeAssert.equal(isEffortDescriptor({ id: "effort" }), true);
  NodeAssert.equal(isEffortDescriptor({ id: "variant" }), true);
  NodeAssert.equal(isEffortDescriptor({ id: "thinking" }), true);
  NodeAssert.equal(isEffortDescriptor({ id: "anything", role: "reasoning" }), true);
  NodeAssert.equal(isEffortDescriptor({ id: "serviceTier" }), false);
  NodeAssert.equal(isEffortDescriptor(null), false);
});

test("modelOptionsByInstance may be a Map", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
  });
  host.modelOptionsByInstance = new Map([["codex", [{ id: "reasoningEffort", value: "max" }]]]);
  host.activeTraits = null;
  const vm = buildCapsuleViewModel(host, null, null);

  NodeAssert.equal(vm.trigger.effortLabel, "Max");
  NodeAssert.equal(present(vm.effortBar).selectedId, "max");
});

test("dotColorFor override from prefs is honoured", () => {
  const host = createHost({
    entries: ALL(),
    selectedInstanceId: "codex",
    selectedModel: "gpt-6.3-astra",
  });
  const vm = buildCapsuleViewModel(host, null, { dotColorFor: () => "#123456" });
  NodeAssert.equal(
    vm.rows.every((row) => row.dotColor === "#123456"),
    true,
  );
});

test("tabs: exposes acpRegistry metadata and duplicateDriver when driverKind repeats", () => {
  const entries = [
    entry("antigravity", { instanceId: "ag-1", displayName: "aoko", accentColor: "#3b82f6" }),
    entry("antigravity", { instanceId: "ag-2", displayName: "xyh", accentColor: "#ec4899" }),
    entry("codex", {
      instanceId: "acp-1",
      driverKind: "acpRegistry",
      displayName: "Agent X",
      acpRegistryAgentId: "agent-x",
      acpRegistryIconUrl: "https://example.com/icon.svg",
      models: [{ slug: "m1", name: "Model 1", capabilities: { optionDescriptors: [] } }],
    }),
  ];
  const host = createHost({ entries, selectedInstanceId: "ag-1", selectedModel: "gemini-4-neon" });
  const vm = buildCapsuleViewModel(host, null, null);

  const ag1 = vm.tabs.find((tab) => tab.instanceId === "ag-1");
  const ag2 = vm.tabs.find((tab) => tab.instanceId === "ag-2");
  const acp = vm.tabs.find((tab) => tab.instanceId === "acp-1");
  NodeAssert.equal(ag1?.duplicateDriver, true);
  NodeAssert.equal(ag2?.duplicateDriver, true);
  NodeAssert.equal(acp?.duplicateDriver, false);
  NodeAssert.equal(acp?.acpRegistryAgentId, "agent-x");
  NodeAssert.equal(acp?.acpRegistryIconUrl, "https://example.com/icon.svg");
});

test("provider_icons: renders official icons, safe ACP image fallback and XSS-safe monogram", () => {
  const icon = (driverKind: string, label: string, acpRegistryIconUrl?: string) =>
    renderToStaticMarkup(
      createElement(ProviderIcon, {
        driverKind,
        label,
        ...(acpRegistryIconUrl ? { acpRegistryIconUrl } : {}),
      }),
    );
  NodeAssert.match(
    renderToStaticMarkup(createElement(NativePickerIcon)),
    /^<svg\b[^>]*viewBox="0 0 16 16"/,
  );

  const codex = icon("codex", "Codex");
  NodeAssert.match(codex, /^<svg\b[^>]*viewBox="100 100 411 411"/);
  NodeAssert.equal(codex.match(/<path/g)?.length, 1);
  NodeAssert.match(icon("claudeAgent", "Claude"), /^<svg\b[^>]*fill="#d97757"/);
  NodeAssert.match(icon("antigravity", "aoko"), /<img\b[^>]*src="data:image\/png;base64,/);

  const opencode = icon("opencode", "OpenCode");
  NodeAssert.match(opencode, /^<svg\b[^>]*viewBox="0 0 32 40"/);
  NodeAssert.equal(opencode.match(/<path/g)?.length, 2);

  const source = "https://example.com/agent.png";
  const acp = icon("acpRegistry", "ACP", source);
  NodeAssert.match(acp, /<img\b[^>]*src="https:\/\/example\.com\/agent\.png"/);
  NodeAssert.match(acp, /referrer[Pp]olicy="no-referrer"/);
  const failedSource = acpIconSource(source, source);
  NodeAssert.equal(failedSource, null);
  NodeAssert.match(icon("acpRegistry", "ACP", failedSource ?? undefined), /^<svg/);
  NodeAssert.match(icon("acpRegistry", "ACP", "javascript:alert(1)"), /^<svg/);
  NodeAssert.match(
    icon("openaiCompatible", "<img onerror=1>"),
    /^<span class="t3c-tab-monogram"[^>]*>&lt;I<\/span>$/,
  );
});

test("panel positioning: right-aligned triggers anchor to right edge across model width changes", () => {
  const viewport = { width: 1280, height: 800 };
  const formRect = { left: 260, right: 1180, width: 920 };
  const wideOrchRect = { left: 950, right: 1120, top: 730, bottom: 760, width: 170, height: 30 };
  const narrowModelRect = {
    left: 1005,
    right: 1120,
    top: 730,
    bottom: 760,
    width: 115,
    height: 30,
  };

  const anchorWide = computePanelAnchor(wideOrchRect, viewport, formRect);
  const anchorNarrow = computePanelAnchor(narrowModelRect, viewport, formRect);
  NodeAssert.equal(present(anchorWide).align, "end");
  NodeAssert.equal(present(anchorNarrow).align, "end");
  NodeAssert.deepEqual(anchorWide, anchorNarrow);

  const posWide = resolvePanelPlacement(anchorWide, 310, viewport.width);
  const posTabSwitch = resolvePanelPlacement(anchorWide, 280, viewport.width);
  const posNarrow = resolvePanelPlacement(anchorNarrow, 310, viewport.width);

  NodeAssert.deepEqual(posWide, {
    left: "auto",
    right: "160px",
    top: "auto",
    bottom: "76px",
    maxHeight: "676px",
  });
  NodeAssert.deepEqual(posTabSwitch, posWide);
  NodeAssert.deepEqual(posNarrow, posWide);
});

test("panel positioning: left-aligned collapsed triggers anchor to left edge and clamp within viewport", () => {
  const viewport = { width: 520, height: 700 };
  const formRect = { left: 20, right: 500, width: 480 };
  const collapsedWide = { left: 32, right: 202, top: 620, bottom: 650, width: 170, height: 30 };
  const collapsedNarrow = { left: 32, right: 147, top: 620, bottom: 650, width: 115, height: 30 };

  const anchorA = computePanelAnchor(collapsedWide, viewport, formRect);
  const anchorB = computePanelAnchor(collapsedNarrow, viewport, formRect);
  NodeAssert.equal(present(anchorA).align, "start");
  NodeAssert.deepEqual(anchorA, anchorB);

  NodeAssert.deepEqual(resolvePanelPlacement(anchorA, 300, viewport.width), {
    left: "32px",
    right: "auto",
    top: "auto",
    bottom: "86px",
    maxHeight: "566px",
  });

  // Clamps to 6px viewport margin when panel is wider than remaining room.
  const nearRight = computePanelAnchor(
    { left: 10, right: 200, top: 620, bottom: 650, width: 190, height: 30 },
    { width: 320, height: 700 },
    null,
  );
  NodeAssert.equal(present(nearRight).align, "start");
  NodeAssert.equal(resolvePanelPlacement(nearRight, 310, 320)?.left, "6px");

  const endOverflow = computePanelAnchor(
    { left: 200, right: 318, top: 620, bottom: 650, width: 118, height: 30 },
    { width: 320, height: 700 },
    null,
  );
  NodeAssert.equal(present(endOverflow).align, "end");
  NodeAssert.equal(resolvePanelPlacement(endOverflow, 300, 320)?.right, "6px");
});

test("panel positioning: falls back to below trigger when space above is cramped", () => {
  const anchor = computePanelAnchor(
    { left: 700, right: 860, top: 120, bottom: 150, width: 160, height: 30 },
    { width: 1200, height: 800 },
    { left: 200, right: 1000, width: 800 },
  );
  NodeAssert.equal(present(anchor).placement, "below");
  NodeAssert.deepEqual(resolvePanelPlacement(anchor, 300, 1200), {
    left: "auto",
    right: "340px",
    top: "156px",
    bottom: "auto",
    maxHeight: "638px",
  });
});

test("小窗口向上展开时提供商标签避开标题栏拖拽区", () => {
  const rect = { left: 400, right: 560, top: 380, bottom: 410, width: 160, height: 30 };
  const anchor = computePanelAnchor(rect, { width: 768, height: 480 });
  NodeAssert.equal(present(anchor).placement, "above");
  NodeAssert.equal(480 - present(anchor).bottom - present(anchor).maxHeight, 48);
});

test("通用 Orchestrator 按完整多段后缀反向配对", () => {
  const standalone = "gemini-4-blue-green";
  const orchestrator = "gemini-pro-orchestrator-blue-green";
  NodeAssert.deepEqual(
    resolveOrchestratorPair([standalone, "gemini-4-green", orchestrator], orchestrator),
    { standalone, orchestrator },
  );
});
