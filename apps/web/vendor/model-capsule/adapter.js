const ORCHESTRATOR_SLUG_RE = /^gemini-pro-orchestrator(?:-(.+))?$/;
const COORDINATOR_SLUG_RE = /^gemini-pro-coordinator$/;

/** True for `gemini-pro-orchestrator`, `gemini-pro-orchestrator-<variant>` and `gemini-pro-coordinator`. */
function isOrchestratorSlug(slug) {
  if (typeof slug !== "string" || !slug) return false;
  return ORCHESTRATOR_SLUG_RE.test(slug) || COORDINATOR_SLUG_RE.test(slug);
}

/** Explicit standalone <-> orchestrator pairs shipped by Antigravity. */
const EXPLICIT_PAIRS = [
  ["gemini-4-neon", "gemini-pro-orchestrator-neon"],
  ["gemini-4-carbon", "gemini-pro-orchestrator"],
  ["gemini-4-argon", "gemini-pro-orchestrator-argon"],
];
const STANDALONE_TO_ORCHESTRATOR = new Map(EXPLICIT_PAIRS);
const ORCHESTRATOR_TO_STANDALONE = new Map(
  EXPLICIT_PAIRS.map(([standalone, orch]) => [orch, standalone]),
);

/** Variant suffix of a standalone `gemini-*-<variant>` slug (null when not applicable). */
function variantOfStandalone(slug) {
  const match = /^gemini-.+-([a-z0-9]+)$/i.exec(slug);
  return match ? match[1].toLowerCase() : null;
}

/** Variant suffix of an orchestrator slug, or null for the bare `gemini-pro-orchestrator`. */
function variantOfOrchestrator(slug) {
  const match = ORCHESTRATOR_SLUG_RE.exec(slug);
  if (!match) return null;
  return match[1] ? match[1].toLowerCase() : null;
}

function resolveCanonicalSlug(models, slug) {
  if (typeof slug !== "string" || !slug) return null;
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  const exact = list.find((model) => model.slug === slug);
  if (exact) return exact.slug;
  const lower = slug.toLowerCase();
  const byAlias = list.find(
    (model) =>
      Array.isArray(model.aliases) &&
      model.aliases.some((alias) => typeof alias === "string" && alias.toLowerCase() === lower),
  );
  if (byAlias) return byAlias.slug;
  if (lower === "antigravity-default") {
    return list.find((model) => model.isDefault)?.slug ?? list[0]?.slug ?? slug;
  }
  return slug;
}

function slugListOf(models) {
  if (!Array.isArray(models)) return null;
  const set = new Set();
  for (const model of models) {
    const slug = typeof model === "string" ? model : model?.slug;
    if (typeof slug === "string" && slug) set.add(slug);
  }
  return set;
}

function resolveOrchestratorPair(models, slug) {
  if (typeof slug !== "string" || !slug) return { standalone: null, orchestrator: null };
  const known = slugListOf(models);
  const keep = (value) =>
    typeof value === "string" && value && (!known || known.has(value)) ? value : null;

  if (isOrchestratorSlug(slug)) {
    let standaloneCandidate = ORCHESTRATOR_TO_STANDALONE.get(slug) ?? null;
    if (!standaloneCandidate) {
      const variant = variantOfOrchestrator(slug);
      if (variant && known) {
        // Generic fallback: `gemini-*-<variant>` <-> `gemini-pro-orchestrator-<variant>`.
        const matches = [...known].filter(
          (candidate) =>
            !isOrchestratorSlug(candidate) &&
            new RegExp(`^gemini-.+-${variant}$`, "i").test(candidate),
        );
        if (matches.length === 1) standaloneCandidate = matches[0];
      } else if (variant) {
        standaloneCandidate = `gemini-4-${variant}`;
      }
    }
    return { standalone: keep(standaloneCandidate), orchestrator: keep(slug) };
  }

  let orchestratorCandidate = STANDALONE_TO_ORCHESTRATOR.get(slug) ?? null;
  if (!orchestratorCandidate) {
    const variant = variantOfStandalone(slug);
    if (variant) orchestratorCandidate = `gemini-pro-orchestrator-${variant}`;
  }
  return { standalone: keep(slug), orchestrator: keep(orchestratorCandidate) };
}

const EFFORT_DESCRIPTOR_IDS = ["thought_level", "reasoningEffort", "effort", "variant", "thinking"];

/** Effort / reasoning descriptor detection (mirrors T3 Code's own picker rules). */
function isEffortDescriptor(descriptor) {
  if (!descriptor || typeof descriptor !== "object") return false;
  if (descriptor.role === "reasoning") return true;
  return EFFORT_DESCRIPTOR_IDS.includes(descriptor.id);
}

const NICE_EFFORT_LABELS = {
  "t3:default": "Default",
  default: "Default",
  off: "Off",
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  extra: "Extra High",
  max: "Max",
  ultra: "Ultra",
  persistent: "Persistent",
  ultracode: "Ultracode",
  ultrathink: "Ultrathink",
  on: "On",
};

/** Concise, consistently cased label for an effort id. */
function formatEffortLabel(id, optionLabel) {
  if (typeof id !== "string" || !id) return null;
  const nice = NICE_EFFORT_LABELS[id.toLowerCase()];
  if (nice) return nice;
  if (typeof optionLabel === "string" && optionLabel.trim()) return optionLabel.trim();
  return id.charAt(0).toUpperCase() + id.slice(1);
}

const DOT_COLORS = {
  gemini: "#6ea8fe",
  claude: "#e0916b",
  codex: "#6fd39b",
  other: "#a1a1aa",
};

/** Palette family for a model name (used for the 6px row dot). */
function classifyModelName(name) {
  const text = String(name ?? "").toLowerCase();
  if (!text) return "other";
  if (text.includes("gemini") || text.includes("orchestrator") || text.includes("coordinator"))
    return "gemini";
  if (
    text.includes("claude") ||
    text.includes("opus") ||
    text.includes("sonnet") ||
    text.includes("haiku") ||
    text.includes("fable")
  )
    return "claude";
  if (
    text.includes("gpt") ||
    text.includes("codex") ||
    text.includes("astra") ||
    text.includes("sol") ||
    text.includes("terra") ||
    text.includes("luna")
  )
    return "codex";
  return "other";
}

/** DOM-free stand-in for `motionThemes().dotColorFor(name, accentColor)`. */
function dotColorForModel(name, accentColor) {
  if (typeof accentColor === "string" && accentColor.trim()) return accentColor.trim();
  return DOT_COLORS[classifyModelName(name)] ?? DOT_COLORS.other;
}

const DRIVER_LABELS = {
  antigravity: "Antigravity",
  codex: "Codex",
  claudeagent: "Claude",
  claude: "Claude",
  "claude-code": "Claude Code",
  opencode: "OpenCode",
  cursor: "Cursor",
  kiro: "Kiro",
  grok: "Grok",
  muse: "Muse",
  pi: "Pi",
  fx: "FX",
};

/** Friendly short label for a driver kind. */
function friendlyDriverLabel(driverKind) {
  const key = String(driverKind ?? "").toLowerCase();
  if (DRIVER_LABELS[key]) return DRIVER_LABELS[key];
  if (!key) return "Provider";
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function readEntry(container, key) {
  if (!container || key === null || key === undefined) return undefined;
  if (typeof container.get === "function") {
    try {
      return container.get(key);
    } catch {
      return undefined;
    }
  }
  if (typeof container === "object") return container[key];
  return undefined;
}

/** Normalize `Array<{id,value}> | Map | Record` option containers into an array. */
function toOptionArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  if (typeof value !== "object") return [];
  const entries =
    typeof value.entries === "function" && typeof value.get === "function"
      ? [...value.entries()]
      : Object.entries(value);
  const out = [];
  for (const [key, raw] of entries) {
    if (raw && typeof raw === "object" && "value" in raw)
      out.push({ id: raw.id ?? key, value: raw.value });
    else out.push({ id: key, value: raw });
  }
  return out;
}

function findOption(options, id) {
  if (!Array.isArray(options) || id === null || id === undefined) return undefined;
  return options.find((option) => option && option.id === id);
}

function normalizeBoolean(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (text === "true" || text === "1" || text === "on" || text === "yes") return true;
    if (text === "false" || text === "0" || text === "off" || text === "no" || text === "")
      return false;
  }
  return Boolean(value);
}

function safeCall(fn, ...args) {
  if (typeof fn !== "function") return undefined;
  try {
    return fn(...args);
  } catch {
    return undefined;
  }
}

function listDescriptors(model) {
  const list = model?.capabilities?.optionDescriptors;
  return Array.isArray(list) ? list.filter(Boolean) : [];
}

function findTraitDescriptor(activeTraits, id) {
  if (!activeTraits || !id) return null;
  const buckets = [
    activeTraits.effort?.descriptor,
    activeTraits.speedSelect,
    activeTraits.fastToggle,
    activeTraits.ultracodeToggle,
    ...(Array.isArray(activeTraits.others)
      ? activeTraits.others.map((entry) => entry?.descriptor)
      : []),
  ];
  for (const descriptor of buckets) {
    if (descriptor && descriptor.id === id) return descriptor;
  }
  return null;
}

const EMPTY_EFFORT = Object.freeze({
  descriptor: null,
  descriptorId: null,
  kind: null,
  levels: Object.freeze([]),
  selectedId: null,
  selectedLabel: null,
  index: -1,
  count: 0,
  locked: false,
  lockedReason: null,
});

const FALLBACK_EFFORT_LEVELS = Object.freeze([
  Object.freeze({ id: "low", label: "Low", description: undefined, isDefault: false }),
  Object.freeze({ id: "auto", label: "自动", description: undefined, isDefault: true }),
  Object.freeze({ id: "high", label: "High", description: undefined, isDefault: false }),
]);

function normalizeChoices(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const choice of list) {
    if (!choice || typeof choice !== "object") continue;
    const id = typeof choice.id === "string" ? choice.id : null;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label: formatEffortLabel(id, choice.label) ?? id,
      description: typeof choice.description === "string" ? choice.description : undefined,
      isDefault: choice.isDefault === true,
    });
  }
  return out;
}

function resolveModelEffort(model, optsForModel, activeTraits = null, isActiveModel = false) {
  const descriptors = listDescriptors(model);
  const traitEffort =
    isActiveModel && activeTraits?.effort?.descriptor ? activeTraits.effort.descriptor : null;
  const descriptor = traitEffort ?? descriptors.find(isEffortDescriptor) ?? null;
  if (!descriptor) return EMPTY_EFFORT;

  const useTraits = Boolean(isActiveModel && activeTraits);
  const kind = descriptor.type === "boolean" ? "boolean" : "select";
  const opts = toOptionArray(optsForModel);
  const locked = useTraits && activeTraits.ultrathinkInBodyText === true;
  const lockedReason = locked ? "正文中的 ultrathink 关键词正在控制推理强度" : null;

  if (kind === "boolean") {
    const levels = [
      { id: "off", label: "Off", description: undefined, isDefault: false },
      { id: "on", label: "On", description: undefined, isDefault: false },
    ];
    let raw;
    const traitDescriptor = findTraitDescriptor(activeTraits, descriptor.id) ?? descriptor;
    if (useTraits && typeof activeTraits.selectValue === "function") {
      raw = safeCall(activeTraits.selectValue, traitDescriptor);
    }
    if (raw === undefined || raw === null || raw === "") {
      const fromOpts = findOption(opts, descriptor.id);
      if (fromOpts !== undefined) raw = fromOpts.value;
    }
    if (raw === undefined || raw === null) raw = descriptor.currentValue;
    if (raw === undefined || raw === null) raw = descriptor.defaultValue;
    const selectedId = normalizeBoolean(raw) ? "on" : "off";
    return {
      descriptor,
      descriptorId: descriptor.id,
      kind,
      levels,
      selectedId,
      selectedLabel: selectedId === "on" ? "On" : "Off",
      index: selectedId === "on" ? 1 : 0,
      count: 2,
      locked,
      lockedReason,
    };
  }

  const injected = new Set(
    Array.isArray(descriptor.promptInjectedValues) ? descriptor.promptInjectedValues : [],
  );
  const keepInjected = useTraits && activeTraits.ultrathinkPromptControlled === true;

  let choices = null;
  if (useTraits && typeof activeTraits.listOptions === "function") {
    const listed = safeCall(activeTraits.listOptions, descriptor);
    if (Array.isArray(listed) && listed.length) choices = listed;
  }
  if (!choices) choices = Array.isArray(descriptor.options) ? descriptor.options : [];

  let levels = normalizeChoices(choices);
  if (!keepInjected && injected.size) levels = levels.filter((level) => !injected.has(level.id));

  let rawSelected = null;
  if (useTraits && typeof activeTraits.selectValue === "function") {
    const value = safeCall(activeTraits.selectValue, descriptor);
    if (typeof value === "string" && value) rawSelected = value;
  }

  // Real T3 Code `listOptions` (WW) strips promptInjectedValues (like `ultrathink`) even when
  // `ultrathinkPromptControlled` is true; re-attach from descriptor.options if active/controlled.
  if (keepInjected) {
    const rawChoices = normalizeChoices(
      Array.isArray(descriptor.options) ? descriptor.options : [],
    );
    for (const extra of rawChoices) {
      if (
        (injected.has(extra.id) || extra.id === rawSelected) &&
        !levels.some((level) => level.id === extra.id)
      ) {
        levels.push(extra);
      }
    }
    if (rawSelected && !levels.some((level) => level.id === rawSelected)) {
      levels.push({
        id: rawSelected,
        label: formatEffortLabel(rawSelected) ?? rawSelected,
        isDefault: false,
      });
    }
  }
  if (!levels.length) levels = normalizeChoices(choices);

  const has = (id) => levels.some((level) => level.id === id);
  let selectedId = null;

  if (rawSelected && has(rawSelected)) {
    selectedId = rawSelected;
  }
  if (!selectedId) {
    const fromOpts = findOption(opts, descriptor.id);
    if (fromOpts && typeof fromOpts.value === "string" && has(fromOpts.value))
      selectedId = fromOpts.value;
  }
  if (!selectedId && typeof descriptor.currentValue === "string" && has(descriptor.currentValue)) {
    selectedId = descriptor.currentValue;
  }
  if (!selectedId && typeof descriptor.defaultValue === "string" && has(descriptor.defaultValue)) {
    selectedId = descriptor.defaultValue;
  }
  if (!selectedId) {
    const preferred = levels.find((level) => level.isDefault);
    if (preferred) selectedId = preferred.id;
  }
  if (!selectedId && has("medium")) selectedId = "medium";
  if (!selectedId && levels.length) selectedId = levels[0].id;

  const index = selectedId ? levels.findIndex((level) => level.id === selectedId) : -1;
  const selected = index >= 0 ? levels[index] : null;
  return {
    descriptor,
    descriptorId: descriptor.id,
    kind,
    levels,
    selectedId: selected ? selected.id : null,
    selectedLabel: selected ? selected.label : null,
    index,
    count: levels.length,
    locked,
    lockedReason,
  };
}

const SECONDARY_META = {
  serviceTier: {
    label: "Fast",
    icon: "bolt",
    highlight: (value) => value === "priority" || value === "fast",
  },
  fastMode: { label: "Fast", icon: "bolt" },
  ultracode: { label: "Ultracode", icon: "ultracode" },
  contextWindow: { label: "1M", icon: "context", highlight: (value) => value === "1m" },
};

function readDescriptorValue(descriptor, opts, activeTraits, isActiveModel) {
  const useTraits = Boolean(isActiveModel && activeTraits);
  if (useTraits && typeof activeTraits.selectValue === "function") {
    const traitDescriptor = findTraitDescriptor(activeTraits, descriptor.id) ?? descriptor;
    const value = safeCall(activeTraits.selectValue, traitDescriptor);
    if (value !== undefined && value !== null && value !== "") return value;
  }
  const fromOpts = findOption(opts, descriptor.id);
  if (fromOpts !== undefined && fromOpts.value !== undefined && fromOpts.value !== null)
    return fromOpts.value;
  if (descriptor.currentValue !== undefined && descriptor.currentValue !== null)
    return descriptor.currentValue;
  if (descriptor.defaultValue !== undefined && descriptor.defaultValue !== null)
    return descriptor.defaultValue;
  return undefined;
}

function currentChoiceLabel(descriptor, value) {
  const choice = findOption(descriptor.options, value);
  if (choice && typeof choice.label === "string" && choice.label.trim()) return choice.label.trim();
  return typeof value === "string" ? value : null;
}

function nextSelectValue(descriptor, value) {
  const options = Array.isArray(descriptor.options)
    ? descriptor.options.filter((option) => option && typeof option.id === "string")
    : [];
  if (!options.length) return undefined;
  if (options.length === 1) return options[0].id;
  const index = options.findIndex((option) => option.id === value);
  if (index < 0) {
    const preferred = options.find((option) => option.isDefault) ?? options[0];
    return preferred.id;
  }
  if (options.length === 2) return options[index === 0 ? 1 : 0].id;
  return options[(index + 1) % options.length].id;
}

function defaultChoiceId(descriptor) {
  const options = Array.isArray(descriptor.options) ? descriptor.options : [];
  const preferred = options.find((option) => option?.isDefault) ?? options[0];
  return preferred?.id ?? null;
}

function buildSecondaryItems(model, opts, activeTraits, isActiveModel, gate) {
  const descriptors = listDescriptors(model).filter(
    (descriptor) => !isEffortDescriptor(descriptor),
  );
  const items = [];
  const seen = new Set();

  const push = (descriptor) => {
    if (!descriptor || typeof descriptor.id !== "string" || seen.has(descriptor.id)) return;
    seen.add(descriptor.id);
    const traitDescriptor =
      isActiveModel && activeTraits
        ? (findTraitDescriptor(activeTraits, descriptor.id) ?? descriptor)
        : descriptor;
    const meta = SECONDARY_META[descriptor.id] ?? { label: null, icon: "options" };
    const value = readDescriptorValue(traitDescriptor, opts, activeTraits, isActiveModel);
    const isBoolean = traitDescriptor.type === "boolean";
    const label =
      meta.label ??
      (typeof traitDescriptor.label === "string" && traitDescriptor.label.trim()
        ? traitDescriptor.label.trim()
        : descriptor.id);

    let active;
    let nextValue;
    let activeLabel;
    if (isBoolean) {
      const on = normalizeBoolean(value);
      active = on;
      nextValue = !on;
      activeLabel = undefined;
    } else {
      const current = typeof value === "string" ? value : null;
      const highlight = meta.highlight;
      active = highlight
        ? highlight(current)
        : current !== null && current !== defaultChoiceId(traitDescriptor);
      nextValue = nextSelectValue(traitDescriptor, current);
      activeLabel = current
        ? (currentChoiceLabel(traitDescriptor, current) ?? undefined)
        : undefined;
      if (!Array.isArray(traitDescriptor.options) || traitDescriptor.options.length === 0) return;
    }

    items.push({
      id: descriptor.id,
      kind: isBoolean ? "boolean" : "select",
      label,
      active,
      activeLabel,
      icon: meta.icon,
      disabled: gate.disabled,
      tooltip: gate.tooltip,
      nextValue,
    });
  };

  // Stable, predictable order: Fast -> Ultracode -> 1M -> everything else.
  const order = ["fastMode", "serviceTier", "ultracode", "contextWindow"];
  for (const id of order) {
    const descriptor = descriptors.find((entry) => entry.id === id);
    if (descriptor) push(descriptor);
  }
  for (const descriptor of descriptors) push(descriptor);

  if (isActiveModel && activeTraits && Array.isArray(activeTraits.others)) {
    for (const entry of activeTraits.others) {
      const descriptor = entry?.descriptor;
      if (descriptor && !isEffortDescriptor(descriptor)) push(descriptor);
    }
  }

  return items;
}

function emptyViewModel(fallbackToNative, fallbackReason) {
  return {
    fallbackToNative,
    fallbackReason,
    activeInstanceId: null,
    viewedInstanceId: null,
    activeModelSlug: null,
    tabs: [],
    trigger: {
      modelName: "",
      effortLabel: null,
      effortId: null,
      effortIndex: -1,
      effortCount: 0,
      effortModelName: "",
      leadingBadge: null,
      disabled: false,
    },
    rows: [],
    legacyCount: 0,
    activeIsLegacy: false,
    orchestratorActive: false,
    isPreviewingOtherTab: false,
    middleSlot: { kind: "none" },
    effortBar: null,
  };
}

function shortTabLabel(entry) {
  const display = typeof entry?.displayName === "string" ? entry.displayName.trim() : "";
  const label = display || friendlyDriverLabel(entry?.driverKind);
  return label.length > 16 ? `${label.slice(0, 15)}…` : label;
}

function matchesLock(entry, lock) {
  if (!lock) return true;
  return (
    entry?.driverKind === lock || entry?.instanceId === lock || entry?.continuationGroupKey === lock
  );
}

function buildTabs(host, entries) {
  const lockedProvider = host.lockedProvider ?? null;
  const lockedGroup = host.lockedContinuationGroupKey ?? null;
  const visible = [];
  const driverCount = new Map();
  for (const entry of entries) {
    if (!entry || typeof entry.instanceId !== "string" || !entry.instanceId) continue;
    const isSelected = entry.instanceId === host.selectedInstanceId;
    if (entry.status === "disabled" && !isSelected) continue;
    visible.push({ entry, isSelected });
    if (typeof entry.driverKind === "string" && entry.driverKind) {
      driverCount.set(entry.driverKind, (driverCount.get(entry.driverKind) ?? 0) + 1);
    }
  }
  const tabs = [];
  for (const { entry, isSelected } of visible) {
    let disabled = false;
    let disabledReason = null;
    if (lockedProvider && !matchesLock(entry, lockedProvider)) {
      disabled = true;
      disabledReason = "当前会话已锁定此提供商";
    } else if (lockedGroup && entry.continuationGroupKey !== lockedGroup) {
      disabled = true;
      disabledReason = "当前会话已锁定此提供商";
    }
    tabs.push({
      instanceId: entry.instanceId,
      driverKind: entry.driverKind ?? "",
      label: shortTabLabel(entry),
      accentColor:
        typeof entry.accentColor === "string" && entry.accentColor ? entry.accentColor : null,
      acpRegistryAgentId:
        typeof entry.acpRegistryAgentId === "string" && entry.acpRegistryAgentId
          ? entry.acpRegistryAgentId
          : null,
      acpRegistryIconUrl:
        typeof entry.acpRegistryIconUrl === "string" && entry.acpRegistryIconUrl
          ? entry.acpRegistryIconUrl
          : null,
      duplicateDriver: Boolean(entry.driverKind && (driverCount.get(entry.driverKind) ?? 0) > 1),
      active: false,
      current: isSelected,
      disabled,
      disabledReason,
    });
  }
  return tabs;
}

function pickOptionsForModel(host, instanceId, entry, slug, isActiveModel) {
  const stickyRoot = host.stickyOptionsByModelByProvider;
  const keys = [instanceId, entry?.driverKind, entry?.continuationGroupKey].filter(Boolean);
  for (const key of keys) {
    const byModel = readEntry(stickyRoot, key);
    if (!byModel) continue;
    const list = toOptionArray(readEntry(byModel, slug));
    if (list.length) return list;
  }
  if (isActiveModel) {
    const list = toOptionArray(readEntry(host.modelOptionsByInstance, instanceId));
    if (list.length) return list;
  }
  return [];
}

function readDisabledReason(host, instanceId, slug) {
  const reason = safeCall(host.getModelDisabledReason, instanceId, slug);
  return typeof reason === "string" && reason.trim() ? reason.trim() : null;
}

/**
 * Build the complete capsule view model.
 *
 * @param {object|null} host  BridgeHost (see CONTRACT.md §2)
 * @param {string|null} [viewedInstanceId]  tab currently previewed by the user
 * @param {object|null} [prefs]  `{ useNativePicker?: boolean, dotColorFor?: (name, accent) => string }`
 */
export function buildCapsuleViewModel(host, viewedInstanceId = null, prefs = null) {
  if (!host) return emptyViewModel(true, "宿主不可用");

  const entries = Array.isArray(host.instanceEntries) ? host.instanceEntries.filter(Boolean) : [];
  const tabs = buildTabs(host, entries);

  let fallbackToNative = false;
  let fallbackReason;
  const hasMultipleSelected =
    (Array.isArray(host.multipleModelSelections) && host.multipleModelSelections.length > 1) ||
    Boolean(host.hasMultipleModelSelections) ||
    prefs?.hasMultipleModelSelections === true;
  if (hasMultipleSelected) {
    fallbackToNative = true;
    fallbackReason = "已选中多个模型，原生选择器更合适";
  } else if (host.showProviderUnavailable) {
    fallbackToNative = true;
    fallbackReason = "正在显示不可用的提供商";
  } else if (prefs?.useNativePicker === true) {
    fallbackToNative = true;
    fallbackReason = "已选择使用原生选择器";
  } else if (!tabs.length) {
    fallbackToNative = true;
    fallbackReason = "没有可用的提供商";
  }

  const activeInstanceId = host.selectedInstanceId ?? null;
  const hasTab = (id) => tabs.some((tab) => tab.instanceId === id);
  const resolvedViewedId = hasTab(viewedInstanceId)
    ? viewedInstanceId
    : hasTab(activeInstanceId)
      ? activeInstanceId
      : (tabs[0]?.instanceId ?? null);

  for (const tab of tabs) tab.active = tab.instanceId === resolvedViewedId;

  const activeEntry = entries.find((entry) => entry?.instanceId === activeInstanceId) ?? null;
  const viewedEntry = entries.find((entry) => entry?.instanceId === resolvedViewedId) ?? null;
  const isPreviewingOtherTab = Boolean(
    resolvedViewedId && activeInstanceId && resolvedViewedId !== activeInstanceId,
  );
  const activeModels = Array.isArray(activeEntry?.models) ? activeEntry.models.filter(Boolean) : [];
  // `activeSlug` always describes the thread's real canonical model (trigger + effort bar);
  // `viewedActiveSlug` is empty while the user merely previews another tab.
  const rawActiveSlug =
    typeof host.selectedModel === "string" && host.selectedModel ? host.selectedModel : null;
  const activeSlug = rawActiveSlug ? resolveCanonicalSlug(activeModels, rawActiveSlug) : null;
  const viewedActiveSlug = isPreviewingOtherTab ? null : activeSlug;
  const activeTraits = host.activeTraits ?? null;
  const dotColorFor =
    typeof prefs?.dotColorFor === "function" ? prefs.dotColorFor : dotColorForModel;

  const view = emptyViewModel(fallbackToNative, fallbackReason);
  view.activeInstanceId = activeInstanceId;
  view.viewedInstanceId = resolvedViewedId;
  view.activeModelSlug = activeSlug;
  view.tabs = tabs;
  view.isPreviewingOtherTab = isPreviewingOtherTab;

  if (fallbackToNative) return view;

  const viewedModels = Array.isArray(viewedEntry?.models) ? viewedEntry.models.filter(Boolean) : [];
  const isAntigravity = viewedEntry?.driverKind === "antigravity";
  const orchestratorActive = Boolean(
    isAntigravity && viewedActiveSlug && isOrchestratorSlug(viewedActiveSlug),
  );
  const entryUnavailable = viewedEntry?.isAvailable === false || viewedEntry?.status === "error";
  const modelBySlug = (slug) => viewedModels.find((model) => model?.slug === slug) ?? null;
  const nameOf = (slug) => modelBySlug(slug)?.name ?? slug ?? "";

  const rows = [];
  let legacyCount = 0;
  let activeIsLegacy = false;

  for (const model of viewedModels) {
    const baseSlug = typeof model.slug === "string" ? model.slug : null;
    if (!baseSlug) continue;
    const orchestratorRow = isOrchestratorSlug(baseSlug);
    const pair = resolveOrchestratorPair(viewedModels, baseSlug);

    if (isAntigravity && orchestratorRow) {
      // Hide all Antigravity orchestrator models (including orphan ones such as
      // Orchestrator Argon) from the model list; paired ones remain reachable via the switch.
      continue;
    }

    const routedSlug = orchestratorRow
      ? baseSlug
      : orchestratorActive && pair.orchestrator
        ? pair.orchestrator
        : baseSlug;
    const targetModel = routedSlug !== baseSlug ? modelBySlug(routedSlug) : null;
    const isActive =
      Boolean(viewedActiveSlug) &&
      (baseSlug === viewedActiveSlug || routedSlug === viewedActiveSlug);
    const opts = pickOptionsForModel(host, resolvedViewedId, viewedEntry, baseSlug, isActive);
    const effort = resolveModelEffort(model, opts, isActive ? activeTraits : null, isActive);

    let disabledReason = entryUnavailable ? "此提供商当前不可用" : null;
    if (
      !disabledReason &&
      (model.isAvailable === false ||
        model.isUnavailable === true ||
        targetModel?.isAvailable === false ||
        targetModel?.isUnavailable === true)
    ) {
      disabledReason = "此模型当前不可用";
    }
    if (!disabledReason) {
      disabledReason =
        readDisabledReason(host, resolvedViewedId, baseSlug) ??
        (routedSlug !== baseSlug ? readDisabledReason(host, resolvedViewedId, routedSlug) : null);
    }

    const isLegacy = model.isLegacy === true;
    if (isLegacy) legacyCount += 1;
    if (isActive && isLegacy) activeIsLegacy = true;

    rows.push({
      instanceId: resolvedViewedId,
      slug: routedSlug,
      baseSlug,
      name: typeof model.name === "string" && model.name ? model.name : baseSlug,
      isActive,
      isLegacy,
      disabled: Boolean(disabledReason),
      disabledReason,
      dotColor:
        safeCall(dotColorFor, model.name ?? baseSlug, viewedEntry?.accentColor ?? null) ??
        DOT_COLORS.other,
      effortLabel: effort.selectedLabel,
      effortId: effort.selectedId,
      effortIndex: effort.index,
      effortCount: effort.count,
      badge: typeof model.badge === "string" && model.badge ? model.badge : null,
    });
  }

  view.rows = rows;
  view.legacyCount = legacyCount;
  view.activeIsLegacy = activeIsLegacy;
  view.orchestratorActive = orchestratorActive;

  if (isAntigravity) {
    if (isPreviewingOtherTab) {
      const preview = viewedModels.find((model) => model?.isDefault) ?? viewedModels[0] ?? null;
      view.middleSlot = {
        kind: "orchestrator",
        visible: true,
        checked: false,
        disabled: true,
        targetSlug: null,
        tooltip: "请先选择此提供商的模型",
        modelName: preview?.name ?? "",
      };
    } else {
      const pair = resolveOrchestratorPair(viewedModels, viewedActiveSlug);
      const targetSlug = orchestratorActive ? pair.standalone : pair.orchestrator;
      const targetModel = targetSlug ? modelBySlug(targetSlug) : null;
      const targetDisabledReason = host.disabled
        ? "当前不可用"
        : entryUnavailable
          ? "此提供商当前不可用"
          : !targetSlug
            ? orchestratorActive
              ? "当前模型没有可切换的独立版本"
              : "当前模型不支持 Orchestrator"
            : (readDisabledReason(host, resolvedViewedId, targetSlug) ??
              (targetModel?.isAvailable === false || targetModel?.isUnavailable === true
                ? "此模型当前不可用"
                : null));
      view.middleSlot = {
        kind: "orchestrator",
        visible: true,
        checked: orchestratorActive,
        disabled: Boolean(targetDisabledReason),
        targetSlug: targetDisabledReason ? null : targetSlug,
        tooltip: targetDisabledReason,
        modelName: orchestratorActive
          ? targetSlug
            ? nameOf(targetSlug)
            : nameOf(viewedActiveSlug)
          : viewedActiveSlug
            ? nameOf(viewedActiveSlug)
            : "",
      };
    }
  } else {
    let slotModel = null;
    let slotSlug = null;
    let slotIsActive = false;
    if (isPreviewingOtherTab) {
      slotModel = viewedModels.find((model) => model?.isDefault) ?? viewedModels[0] ?? null;
      slotSlug = slotModel?.slug ?? null;
    } else {
      slotSlug = viewedActiveSlug;
      slotModel = modelBySlug(viewedActiveSlug);
      slotIsActive = Boolean(slotModel);
    }
    if (slotModel) {
      const gate = isPreviewingOtherTab
        ? { disabled: true, tooltip: "请先选择此提供商的模型" }
        : host.disabled
          ? { disabled: true, tooltip: "当前不可用" }
          : activeTraits?.modelIsUnavailable
            ? { disabled: true, tooltip: "当前模型不可用" }
            : { disabled: false, tooltip: undefined };
      const opts = pickOptionsForModel(host, resolvedViewedId, viewedEntry, slotSlug, slotIsActive);
      const items = buildSecondaryItems(
        slotModel,
        opts,
        slotIsActive ? activeTraits : null,
        slotIsActive,
        gate,
      );
      view.middleSlot = items.length
        ? { kind: "secondary", visible: true, modelName: slotModel.name ?? slotSlug ?? "", items }
        : { kind: "none" };
    } else {
      view.middleSlot = { kind: "none" };
    }
  }

  const activeModel = activeModels.find((model) => model?.slug === activeSlug) ?? null;
  const activeOrchestrator = Boolean(
    activeEntry?.driverKind === "antigravity" && activeSlug && isOrchestratorSlug(activeSlug),
  );
  const activePair = activeSlug
    ? resolveOrchestratorPair(activeModels, activeSlug)
    : { standalone: null, orchestrator: null };
  const triggerModel =
    activeOrchestrator && activePair.standalone
      ? (activeModels.find((model) => model?.slug === activePair.standalone) ?? activeModel)
      : activeModel;
  const triggerName = triggerModel?.name ?? activeModel?.name ?? activeSlug ?? "";
  // Effort slider & trigger effort badge reflect the actual active model's capabilities:
  // Orchestrator slugs have no reasoning descriptor, so they must not show a dead slider.
  const activeEffort = activeModel
    ? resolveModelEffort(
        activeModel,
        pickOptionsForModel(host, activeInstanceId, activeEntry, activeModel.slug, true),
        activeTraits,
        true,
      )
    : EMPTY_EFFORT;

  const activeMiddleDescriptors = listDescriptors(activeModel).filter(
    (descriptor) => !isEffortDescriptor(descriptor),
  );
  const fastActive = activeMiddleDescriptors.some((descriptor) => {
    const meta = SECONDARY_META[descriptor.id];
    if (!meta || meta.icon !== "bolt") return false;
    const value = readDescriptorValue(
      findTraitDescriptor(activeTraits, descriptor.id) ?? descriptor,
      pickOptionsForModel(host, activeInstanceId, activeEntry, activeModel?.slug, true),
      activeTraits,
      true,
    );
    return meta.highlight ? meta.highlight(value) : normalizeBoolean(value);
  });

  view.trigger = {
    modelName: triggerName,
    effortLabel: activeEffort.selectedLabel,
    effortId: activeEffort.selectedId,
    effortIndex: activeEffort.index,
    effortCount: activeEffort.count,
    effortModelName: triggerName,
    leadingBadge: activeOrchestrator ? "orchestrator" : fastActive ? "fast" : null,
    disabled: Boolean(host.disabled || activeTraits?.modelIsUnavailable),
  };

  const toEffortBarLevels = (effort) => {
    const levels = (effort?.levels ?? []).map((level) => ({
      id: level.id,
      label: level.label,
      description: level.description,
      isDefault: level.isDefault,
    }));
    const usable = effort?.kind === "boolean" ? levels.length === 2 : levels.length >= 2;
    return usable ? levels : null;
  };

  if (isPreviewingOtherTab) {
    const previewModel =
      viewedModels.find((model) => model?.isDefault && !isOrchestratorSlug(model.slug)) ??
      viewedModels.find((model) => model && !isOrchestratorSlug(model.slug)) ??
      viewedModels[0] ??
      null;
    const previewEffort = previewModel
      ? resolveModelEffort(
          previewModel,
          pickOptionsForModel(host, resolvedViewedId, viewedEntry, previewModel.slug, false),
          null,
          false,
        )
      : EMPTY_EFFORT;
    const previewLevels = toEffortBarLevels(previewEffort);
    const activeLevels = activeModel ? toEffortBarLevels(activeEffort) : null;
    const levels =
      previewLevels ?? activeLevels ?? FALLBACK_EFFORT_LEVELS.map((level) => ({ ...level }));
    const selectedId = previewLevels
      ? previewEffort.selectedId
      : activeLevels
        ? activeEffort.selectedId
        : "auto";
    view.effortBar = {
      modelName: previewModel?.name || triggerName || "",
      accentColor: typeof viewedEntry?.accentColor === "string" ? viewedEntry.accentColor : null,
      levels,
      selectedId,
      locked: true,
      lockedReason: "请先选择此提供商的模型",
      disabled: true,
    };
  } else {
    const activeLevels = activeModel ? toEffortBarLevels(activeEffort) : null;
    if (activeLevels) {
      view.effortBar = {
        modelName: triggerName,
        accentColor: typeof activeEntry?.accentColor === "string" ? activeEntry.accentColor : null,
        levels: activeLevels,
        selectedId: activeEffort.selectedId,
        locked: activeEffort.locked,
        lockedReason: activeEffort.lockedReason,
        disabled: Boolean(host.disabled || activeTraits?.modelIsUnavailable),
      };
    } else {
      let fallbackLevels = null;
      let fallbackSelectedId = "auto";
      if (activeOrchestrator && activePair.standalone) {
        const standaloneModel =
          activeModels.find((model) => model?.slug === activePair.standalone) ?? null;
        if (standaloneModel) {
          const standaloneEffort = resolveModelEffort(
            standaloneModel,
            pickOptionsForModel(host, activeInstanceId, activeEntry, standaloneModel.slug, false),
            null,
            false,
          );
          const standaloneLevels = toEffortBarLevels(standaloneEffort);
          if (standaloneLevels) {
            fallbackLevels = standaloneLevels;
            fallbackSelectedId = standaloneEffort.selectedId;
          }
        }
      }
      const levels = fallbackLevels ?? FALLBACK_EFFORT_LEVELS.map((level) => ({ ...level }));
      const lockedReason = host.disabled
        ? "当前不可用"
        : activeTraits?.modelIsUnavailable
          ? "当前模型不可用"
          : activeOrchestrator
            ? "Orchestrator 模式由编排器自动控制思考强度"
            : "当前模型不支持调节思考强度";
      view.effortBar = {
        modelName: triggerName || activeModel?.name || activeSlug || "",
        accentColor: typeof activeEntry?.accentColor === "string" ? activeEntry.accentColor : null,
        levels,
        selectedId: fallbackLevels ? fallbackSelectedId : "auto",
        locked: true,
        lockedReason,
        disabled: true,
      };
    }
  }

  return view;
}
