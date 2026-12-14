import { msg } from "gt-react";

type Container<T> = ReadonlyMap<string, T> | Readonly<Partial<Record<string, T>>>;

type Choice = {
  id: string;
  label?: string | undefined;
  description?: string | undefined;
  isDefault?: boolean | undefined;
};

export type Descriptor = {
  id: string;
  type: string;
  role?: string | undefined;
  label?: string | undefined;
  options?: readonly Choice[] | undefined;
  currentValue?: unknown;
  defaultValue?: unknown;
  promptInjectedValues?: readonly string[] | undefined;
};

type Option = { id: string; value: unknown };
type OptionInput = readonly Option[] | Container<unknown>;

export type CapsuleModel = {
  slug: string;
  name?: string | undefined;
  aliases?: readonly string[] | undefined;
  badge?: string | undefined;
  isAvailable?: boolean | undefined;
  isUnavailable?: boolean | undefined;
  isDefault?: boolean | undefined;
  isLegacy?: boolean | undefined;
  capabilities?: { optionDescriptors?: readonly Descriptor[] | undefined } | null | undefined;
  subProvider?: string | undefined;
};

export type CapsuleEntry = {
  instanceId: string;
  driverKind?: string | undefined;
  displayName?: string | undefined;
  status?: string | undefined;
  enabled?: boolean | undefined;
  isAvailable?: boolean | undefined;
  continuationGroupKey?: string | undefined;
  accentColor?: string | null | undefined;
  acpRegistryAgentId?: string | null | undefined;
  acpRegistryIconUrl?: string | null | undefined;
  models: readonly CapsuleModel[];
};

export type ActiveTraits = {
  effort?: { descriptor: Descriptor; kind?: string } | null;
  speedSelect?: Descriptor | null;
  fastToggle?: Descriptor | null;
  ultracodeToggle?: Descriptor | null;
  others?: readonly { descriptor: Descriptor; kind?: string }[];
  modelIsUnavailable?: boolean;
  ultrathinkInBodyText?: boolean;
  ultrathinkPromptControlled?: boolean;
  selectValue?: (descriptor: Descriptor) => unknown;
  listOptions?: (descriptor: Descriptor) => readonly Choice[];
  currentLabel?: (descriptor: Descriptor) => string | null;
  changeSelect?: (descriptor: Descriptor, value: string) => void;
  changeBoolean?: (descriptorId: string, value: boolean) => void;
};

export type BridgeHost = {
  instanceEntries: readonly CapsuleEntry[];
  selectedInstanceId?: string | null;
  selectedModel?: string | null;
  modelOptionsByInstance?: Container<OptionInput>;
  stickyOptionsByModelByProvider?: Container<Container<OptionInput>>;
  activeTraits?: ActiveTraits | null;
  lockedProvider?: string | null;
  lockedContinuationGroupKey?: string | null;
  multipleModelsEnabled?: boolean;
  multipleModelSelections?: readonly unknown[] | null;
  hasMultipleModelSelections?: boolean;
  showProviderUnavailable?: boolean;
  disabled?: boolean;
  selectModel?: (instanceId: string, slug: string) => void;
  openNativePicker?: () => void;
  closeNativePicker?: () => void;
  getModelDisabledReason?: (instanceId: string, slug: string) => string | null;
};

type Preferences = {
  hasMultipleModelSelections?: boolean;
  useNativePicker?: boolean;
  triggerOnly?: boolean;
  dotColorFor?: (name: string, accent: string | null) => string;
};

type Level = {
  id: string;
  label: string;
  description?: string | undefined;
  isDefault: boolean;
};

type Effort = {
  descriptor: Descriptor | null;
  descriptorId: string | null;
  kind: "boolean" | "select" | null;
  levels: readonly Level[];
  selectedId: string | null;
  selectedLabel: string | null;
  index: number;
  count: number;
  locked: boolean;
  lockedReason: string | null;
};

export type EffortBar = {
  modelName: string;
  accentColor: string | null;
  levels: readonly Level[];
  selectedId: string | null;
  locked: boolean;
  lockedReason: string | null;
  disabled: boolean;
};

type Gate = { disabled: boolean; tooltip?: string | null | undefined };

type SecondaryItem = Gate & {
  id: string;
  kind: "boolean" | "select";
  label: string;
  active: boolean;
  activeLabel: string | undefined;
  icon: string;
  nextValue: string | boolean | undefined;
};

type MiddleSlot =
  | { kind: "none" }
  | ({
      kind: "orchestrator";
      visible: boolean;
      modelName: string;
      checked: boolean;
      targetSlug: string | null;
    } & Gate)
  | { kind: "secondary"; visible: boolean; modelName: string; items: SecondaryItem[] };

type Row = {
  instanceId: string | null;
  slug: string;
  baseSlug: string;
  name: string;
  isActive: boolean;
  isLegacy: boolean;
  disabled: boolean;
  disabledReason: string | null;
  dotColor: string;
  effortLabel: string | null;
  effortId: string | null;
  effortIndex: number;
  effortCount: number;
  badge: string | null;
};

type Tab = {
  instanceId: string;
  driverKind: string;
  label: string;
  accentColor: string | null;
  acpRegistryAgentId: string | null;
  acpRegistryIconUrl: string | null;
  duplicateDriver: boolean;
  active: boolean;
  current: boolean;
  disabled: boolean;
  disabledReason: string | null;
};

type View = {
  fallbackToNative: boolean;
  fallbackReason: string | undefined;
  activeInstanceId: string | null;
  viewedInstanceId: string | null;
  activeModelSlug: string | null;
  tabs: Tab[];
  trigger: {
    modelName: string;
    effortLabel: string | null;
    effortId: string | null;
    effortIndex: number;
    effortCount: number;
    effortModelName: string;
    leadingBadge: "orchestrator" | "fast" | null;
    disabled: boolean;
  };
  rows: Row[];
  legacyCount: number;
  activeIsLegacy: boolean;
  orchestratorActive: boolean;
  isPreviewingOtherTab: boolean;
  middleSlot: MiddleSlot;
  effortBar: EffortBar | null;
};

const ORCHESTRATOR_SLUG_RE = /^gemini-pro-orchestrator(?:-(.+))?$/;
const COORDINATOR_SLUG_RE = /^gemini-pro-coordinator$/;

/** True for `gemini-pro-orchestrator`, `gemini-pro-orchestrator-<variant>` and `gemini-pro-coordinator`. */
export function isOrchestratorSlug(slug: unknown) {
  if (typeof slug !== "string" || !slug) return false;
  return ORCHESTRATOR_SLUG_RE.test(slug) || COORDINATOR_SLUG_RE.test(slug);
}

/** Explicit standalone <-> orchestrator pairs shipped by Antigravity. */
const EXPLICIT_PAIRS: [string, string][] = [
  ["gemini-4-neon", "gemini-pro-orchestrator-neon"],
  ["gemini-4-carbon", "gemini-pro-orchestrator"],
  ["gemini-4-argon", "gemini-pro-orchestrator-argon"],
];
const STANDALONE_TO_ORCHESTRATOR = new Map(EXPLICIT_PAIRS);
const ORCHESTRATOR_TO_STANDALONE = new Map(
  EXPLICIT_PAIRS.map(([standalone, orch]) => [orch, standalone]),
);

/** Variant suffix of a standalone `gemini-*-<variant>` slug (null when not applicable). */
function variantOfStandalone(slug: string) {
  const match = /^gemini-.+-([a-z0-9]+)$/i.exec(slug);
  return match?.[1]?.toLowerCase() ?? null;
}

/** Variant suffix of an orchestrator slug, or null for the bare `gemini-pro-orchestrator`. */
function variantOfOrchestrator(slug: string) {
  const match = ORCHESTRATOR_SLUG_RE.exec(slug);
  if (!match) return null;
  return match[1] ? match[1].toLowerCase() : null;
}

function resolveCanonicalSlug(models: readonly CapsuleModel[], slug: string) {
  if (typeof slug !== "string" || !slug) return null;
  const list = models.filter(Boolean);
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

function slugListOf(models: readonly (Pick<CapsuleModel, "slug"> | string)[] | null | undefined) {
  if (!models) return null;
  const set = new Set<string>();
  for (const model of models) {
    const slug = typeof model === "string" ? model : model?.slug;
    if (typeof slug === "string" && slug) set.add(slug);
  }
  return set;
}

/**
 * Resolve the standalone <-> orchestrator counterpart of `slug`.
 *
 * When `models` is an array, both returned slugs are filtered by existence in
 * that list (a counterpart that the provider does not ship resolves to `null`).
 * When `models` is omitted the unfiltered candidate mapping is returned.
 *
 */
export function resolveOrchestratorPair(
  models: readonly (Pick<CapsuleModel, "slug"> | string)[] | null | undefined,
  slug: string | null,
) {
  if (typeof slug !== "string" || !slug) return { standalone: null, orchestrator: null };
  const known = slugListOf(models);
  const keep = (value: string | null) =>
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
            /^gemini-.+-/i.test(candidate) &&
            candidate.length > "gemini--".length + variant.length &&
            candidate.toLowerCase().endsWith(`-${variant}`),
        );
        if (matches.length === 1) standaloneCandidate = matches[0] ?? null;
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
export function isEffortDescriptor(descriptor: Pick<Descriptor, "role" | "id"> | null) {
  if (!descriptor || typeof descriptor !== "object") return false;
  if (descriptor.role === "reasoning") return true;
  return EFFORT_DESCRIPTOR_IDS.includes(descriptor.id);
}

export const EFFORT_LEVEL_LABELS: Readonly<Record<string, string>> = {
  "t3:default": msg("Default"),
  default: msg("Default"),
  auto: msg("Automatic"),
  off: msg("Off"),
  none: msg("None"),
  minimal: msg("Minimal"),
  low: msg("Low"),
  medium: msg("Medium"),
  high: msg("High"),
  xhigh: msg("Extra High"),
  extra: msg("Extra High"),
  max: msg("Max"),
  ultra: msg("Ultra"),
  persistent: msg("Persistent"),
  ultracode: "Ultracode",
  ultrathink: "Ultrathink",
  on: msg("On"),
};

/** Concise, consistently cased label for an effort id. */
export function formatEffortLabel(id: unknown, optionLabel?: string) {
  if (typeof id !== "string" || !id) return null;
  const key = id.toLowerCase();
  const nice = Object.hasOwn(EFFORT_LEVEL_LABELS, key) ? EFFORT_LEVEL_LABELS[key] : undefined;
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
export function classifyModelName(name: unknown) {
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
function dotColorForModel(name: string, accentColor: string | null = null) {
  if (typeof accentColor === "string" && accentColor.trim()) return accentColor.trim();
  return DOT_COLORS[classifyModelName(name)] ?? DOT_COLORS.other;
}

const DRIVER_LABELS: Readonly<Record<string, string>> = {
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
function friendlyDriverLabel(driverKind: unknown) {
  const key = String(driverKind ?? "").toLowerCase();
  if (Object.hasOwn(DRIVER_LABELS, key) && DRIVER_LABELS[key]) return DRIVER_LABELS[key];
  if (!key) return msg("Provider");
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function isMap<T>(container: Container<T>): container is ReadonlyMap<string, T> {
  return "get" in container && typeof container.get === "function";
}

function readEntry<T>(container: Container<T> | undefined, key: string | null | undefined) {
  if (!container || key == null) return undefined;
  return isMap(container)
    ? container.get(key)
    : Object.hasOwn(container, key)
      ? container[key]
      : undefined;
}

function isOptionArray(value: OptionInput): value is readonly Option[] {
  return Array.isArray(value);
}

function toOptionArray(value: OptionInput | null | undefined): readonly Option[] {
  if (!value) return [];
  if (isOptionArray(value)) return value.filter(Boolean);
  const entries = isMap(value) ? [...value.entries()] : Object.entries(value);
  return entries.map(([key, raw]) =>
    raw && typeof raw === "object" && "value" in raw
      ? { id: "id" in raw && typeof raw.id === "string" ? raw.id : key, value: raw.value }
      : { id: key, value: raw },
  );
}

function findOption<T extends { id: string }>(options: readonly T[] | undefined, id: unknown) {
  if (!Array.isArray(options) || id === null || id === undefined) return undefined;
  return options.find((option) => option && option.id === id);
}

function normalizeBoolean(value: unknown) {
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

function safeCall<Args extends unknown[], Value>(
  fn: ((...args: Args) => Value) | undefined,
  ...args: Args
) {
  if (typeof fn !== "function") return undefined;
  try {
    return fn(...args);
  } catch {
    return undefined;
  }
}

function listDescriptors(model: Pick<CapsuleModel, "capabilities"> | null) {
  return model?.capabilities?.optionDescriptors?.filter(Boolean) ?? [];
}

function findTraitDescriptor(activeTraits: ActiveTraits | null, id: string) {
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

const EMPTY_EFFORT: Effort = Object.freeze({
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
  Object.freeze({ id: "low", label: msg("Low"), description: undefined, isDefault: false }),
  Object.freeze({ id: "auto", label: msg("Automatic"), description: undefined, isDefault: true }),
  Object.freeze({ id: "high", label: msg("High"), description: undefined, isDefault: false }),
]);

function normalizeChoices(list: readonly Choice[]) {
  if (!Array.isArray(list)) return [];
  const out: Level[] = [];
  const seen = new Set<string>();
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

export function resolveModelEffort(
  model: Pick<CapsuleModel, "capabilities"> | null,
  optsForModel: OptionInput | null,
  activeTraits: ActiveTraits | null = null,
  isActiveModel = false,
): Effort {
  const descriptors = listDescriptors(model);
  const traitEffort =
    isActiveModel && activeTraits?.effort?.descriptor ? activeTraits.effort.descriptor : null;
  const descriptor = traitEffort ?? descriptors.find(isEffortDescriptor) ?? null;
  if (!descriptor) return EMPTY_EFFORT;

  const useTraits = isActiveModel ? activeTraits : null;
  const kind = descriptor.type === "boolean" ? "boolean" : "select";
  const opts = toOptionArray(optsForModel);
  const locked = useTraits?.ultrathinkInBodyText === true;
  const lockedReason = locked
    ? msg("The ultrathink keyword in the prompt controls reasoning effort")
    : null;

  if (kind === "boolean") {
    const levels = [
      { id: "off", label: msg("Off"), description: undefined, isDefault: false },
      { id: "on", label: msg("On"), description: undefined, isDefault: false },
    ];
    let raw;
    const traitDescriptor = findTraitDescriptor(activeTraits, descriptor.id) ?? descriptor;
    if (typeof useTraits?.selectValue === "function") {
      raw = safeCall(useTraits.selectValue, traitDescriptor);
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
      selectedLabel: selectedId === "on" ? msg("On") : msg("Off"),
      index: selectedId === "on" ? 1 : 0,
      count: 2,
      locked,
      lockedReason,
    };
  }

  const injected = new Set(
    Array.isArray(descriptor.promptInjectedValues) ? descriptor.promptInjectedValues : [],
  );
  const keepInjected = useTraits?.ultrathinkPromptControlled === true;

  let choices: readonly Choice[] | null = null;
  if (typeof useTraits?.listOptions === "function") {
    const listed = safeCall(useTraits.listOptions, descriptor);
    if (Array.isArray(listed) && listed.length) choices = listed;
  }
  if (!choices) choices = descriptor.options ?? [];

  let levels = normalizeChoices(choices);
  if (!keepInjected && injected.size) levels = levels.filter((level) => !injected.has(level.id));

  let rawSelected = null;
  if (typeof useTraits?.selectValue === "function") {
    const value = safeCall(useTraits.selectValue, descriptor);
    if (typeof value === "string" && value) rawSelected = value;
  }

  // Real T3 Code `listOptions` (WW) strips promptInjectedValues (like `ultrathink`) even when
  // `ultrathinkPromptControlled` is true; re-attach from descriptor.options if active/controlled.
  if (keepInjected) {
    const rawChoices = normalizeChoices(descriptor.options ?? []);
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

  const has = (id: string) => levels.some((level) => level.id === id);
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
  if (!selectedId && levels.length) selectedId = levels[0]?.id ?? null;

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

const SECONDARY_META: Partial<
  Record<string, { label: string | null; icon: string; highlight?: (value: unknown) => boolean }>
> = {
  serviceTier: {
    label: msg("Fast"),
    icon: "bolt",
    highlight: (value) => value === "priority" || value === "fast",
  },
  fastMode: { label: msg("Fast"), icon: "bolt" },
  ultracode: { label: msg("Ultracode"), icon: "ultracode" },
  contextWindow: { label: msg("1M"), icon: "context", highlight: (value) => value === "1m" },
};

function readDescriptorValue(
  descriptor: Descriptor,
  opts: readonly Option[],
  activeTraits: ActiveTraits | null,
  isActiveModel: boolean,
) {
  const useTraits = isActiveModel ? activeTraits : null;
  if (typeof useTraits?.selectValue === "function") {
    const traitDescriptor = findTraitDescriptor(activeTraits, descriptor.id) ?? descriptor;
    const value = safeCall(useTraits.selectValue, traitDescriptor);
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

function currentChoiceLabel(descriptor: Descriptor, value: string) {
  const choice = findOption(descriptor.options, value);
  if (choice && typeof choice.label === "string" && choice.label.trim()) return choice.label.trim();
  return typeof value === "string" ? value : null;
}

function nextSelectValue(descriptor: Descriptor, value: string | null) {
  const options =
    descriptor.options?.filter((option) => option && typeof option.id === "string") ?? [];
  if (!options.length) return undefined;
  if (options.length === 1) return options[0]?.id;
  const index = options.findIndex((option) => option.id === value);
  if (index < 0) {
    const preferred = options.find((option) => option.isDefault) ?? options[0];
    return preferred?.id;
  }
  if (options.length === 2) return options[index === 0 ? 1 : 0]?.id;
  return options[(index + 1) % options.length]?.id;
}

function defaultChoiceId(descriptor: Descriptor) {
  const options = descriptor.options ?? [];
  const preferred = options.find((option) => option?.isDefault) ?? options[0];
  return preferred?.id ?? null;
}

function buildSecondaryItems(
  model: CapsuleModel,
  opts: readonly Option[],
  activeTraits: ActiveTraits | null,
  isActiveModel: boolean,
  gate: Gate,
) {
  const descriptors = listDescriptors(model).filter(
    (descriptor) => !isEffortDescriptor(descriptor),
  );
  const items: SecondaryItem[] = [];
  const seen = new Set<string>();

  const push = (descriptor: Descriptor) => {
    if (!descriptor || typeof descriptor.id !== "string" || seen.has(descriptor.id)) return;
    seen.add(descriptor.id);
    const traitDescriptor =
      isActiveModel && activeTraits
        ? (findTraitDescriptor(activeTraits, descriptor.id) ?? descriptor)
        : descriptor;
    const meta = (Object.hasOwn(SECONDARY_META, descriptor.id)
      ? SECONDARY_META[descriptor.id]
      : undefined) ?? { label: null, icon: "options" };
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

function emptyViewModel(fallbackToNative: boolean, fallbackReason?: string): View {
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

function shortTabLabel(entry: CapsuleEntry) {
  const display = typeof entry?.displayName === "string" ? entry.displayName.trim() : "";
  const label = display || friendlyDriverLabel(entry?.driverKind);
  return label.length > 16 ? `${label.slice(0, 15)}…` : label;
}

function matchesLock(entry: CapsuleEntry, lock: string) {
  if (!lock) return true;
  return (
    entry?.driverKind === lock || entry?.instanceId === lock || entry?.continuationGroupKey === lock
  );
}

function buildTabs(host: BridgeHost, entries: readonly CapsuleEntry[]) {
  const lockedProvider = host.lockedProvider ?? null;
  const lockedGroup = host.lockedContinuationGroupKey ?? null;
  const visible = [];
  const driverCount = new Map<string, number>();
  for (const entry of entries) {
    if (!entry || typeof entry.instanceId !== "string" || !entry.instanceId) continue;
    const isSelected = entry.instanceId === host.selectedInstanceId;
    if ((entry.status === "disabled" || entry.enabled === false) && !isSelected) continue;
    visible.push({ entry, isSelected });
    if (typeof entry.driverKind === "string" && entry.driverKind) {
      driverCount.set(entry.driverKind, (driverCount.get(entry.driverKind) ?? 0) + 1);
    }
  }
  const tabs: Tab[] = [];
  for (const { entry, isSelected } of visible) {
    let disabled = false;
    let disabledReason = null;
    if (lockedProvider && !matchesLock(entry, lockedProvider)) {
      disabled = true;
      disabledReason = msg("This thread is locked to another provider");
    } else if (lockedGroup && entry.continuationGroupKey !== lockedGroup) {
      disabled = true;
      disabledReason = msg("This thread is locked to another provider");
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

function pickOptionsForModel(
  host: BridgeHost,
  instanceId: string | null,
  entry: CapsuleEntry | null,
  slug: string | null | undefined,
  isActiveModel: boolean,
) {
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

function readDisabledReason(host: BridgeHost, instanceId: string | null, slug: string) {
  const reason =
    instanceId === null ? null : safeCall(host.getModelDisabledReason, instanceId, slug);
  return typeof reason === "string" && reason.trim() ? reason.trim() : null;
}

export function buildCapsuleViewModel(
  host: BridgeHost | null,
  viewedInstanceId: string | null = null,
  prefs: Preferences | null = null,
): View {
  if (!host) return emptyViewModel(true, msg("Model picker unavailable"));

  const entries = host.instanceEntries.filter(Boolean);
  const tabs = buildTabs(host, entries);

  let fallbackToNative = false;
  let fallbackReason;
  const hasMultipleSelected =
    (Array.isArray(host.multipleModelSelections) && host.multipleModelSelections.length > 1) ||
    Boolean(host.hasMultipleModelSelections) ||
    prefs?.hasMultipleModelSelections === true;
  if (hasMultipleSelected) {
    fallbackToNative = true;
    fallbackReason = msg("Multiple models selected");
  } else if (host.showProviderUnavailable) {
    fallbackToNative = true;
    fallbackReason = msg("Provider unavailable");
  } else if (prefs?.useNativePicker === true) {
    fallbackToNative = true;
    fallbackReason = msg("Native picker selected");
  } else if (!tabs.length) {
    fallbackToNative = true;
    fallbackReason = msg("No provider available");
  }

  const activeInstanceId = host.selectedInstanceId ?? null;
  const hasTab = (id: string | null) => tabs.some((tab) => tab.instanceId === id);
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
  const activeModels = activeEntry?.models.filter(Boolean) ?? [];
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

  const activeModel = activeModels.find((model) => model?.slug === activeSlug) ?? null;
  const activeOrchestrator = Boolean(
    activeEntry?.driverKind === "antigravity" && activeSlug && isOrchestratorSlug(activeSlug),
  );
  const activePair = activeOrchestrator ? resolveOrchestratorPair(activeModels, activeSlug) : null;
  const triggerModel =
    activeOrchestrator && activePair?.standalone
      ? (activeModels.find((model) => model?.slug === activePair?.standalone) ?? activeModel)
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
    const meta = Object.hasOwn(SECONDARY_META, descriptor.id)
      ? SECONDARY_META[descriptor.id]
      : undefined;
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

  if (prefs?.triggerOnly) return view;

  const viewedModels = viewedEntry?.models.filter(Boolean) ?? [];
  const isAntigravity = viewedEntry?.driverKind === "antigravity";
  const orchestratorActive = Boolean(
    isAntigravity && viewedActiveSlug && isOrchestratorSlug(viewedActiveSlug),
  );
  const entryUnavailable = viewedEntry?.isAvailable === false || viewedEntry?.status === "error";
  const modelBySlug = (slug: string | null) =>
    viewedModels.find((model) => model?.slug === slug) ?? null;
  const nameOf = (slug: string | null) => modelBySlug(slug)?.name ?? slug ?? "";

  const rows: Row[] = [];
  let legacyCount = 0;
  let activeIsLegacy = false;

  for (const model of viewedModels) {
    const baseSlug = typeof model.slug === "string" ? model.slug : null;
    if (!baseSlug) continue;
    const orchestratorRow = isOrchestratorSlug(baseSlug);
    const pair = orchestratorActive ? resolveOrchestratorPair(viewedModels, baseSlug) : null;

    if (isAntigravity && orchestratorRow) {
      // Hide all Antigravity orchestrator models (including orphan ones such as
      // Orchestrator Argon) from the model list; paired ones remain reachable via the switch.
      continue;
    }

    const routedSlug = orchestratorRow
      ? baseSlug
      : pair?.orchestrator
        ? pair.orchestrator
        : baseSlug;
    const targetModel = routedSlug !== baseSlug ? modelBySlug(routedSlug) : null;
    const isActive =
      Boolean(viewedActiveSlug) &&
      (baseSlug === viewedActiveSlug || routedSlug === viewedActiveSlug);
    const opts = pickOptionsForModel(host, resolvedViewedId, viewedEntry, baseSlug, isActive);
    const effort = resolveModelEffort(model, opts, isActive ? activeTraits : null, isActive);

    let disabledReason: string | null = entryUnavailable
      ? msg("This provider is unavailable")
      : null;
    if (
      !disabledReason &&
      (model.isAvailable === false ||
        model.isUnavailable === true ||
        targetModel?.isAvailable === false ||
        targetModel?.isUnavailable === true)
    ) {
      disabledReason = msg("This model is unavailable");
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
        tooltip: msg("Choose a model from this provider first"),
        modelName: preview?.name ?? "",
      };
    } else {
      const pair = resolveOrchestratorPair(viewedModels, viewedActiveSlug);
      const targetSlug = orchestratorActive ? pair.standalone : pair.orchestrator;
      const targetModel = targetSlug ? modelBySlug(targetSlug) : null;
      const targetDisabledReason = host.disabled
        ? msg("Currently unavailable")
        : entryUnavailable
          ? msg("This provider is unavailable")
          : !targetSlug
            ? orchestratorActive
              ? msg("This model has no standalone version")
              : msg("This model does not support Orchestrator")
            : (readDisabledReason(host, resolvedViewedId, targetSlug) ??
              (targetModel?.isAvailable === false || targetModel?.isUnavailable === true
                ? msg("This model is unavailable")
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
        ? { disabled: true, tooltip: msg("Choose a model from this provider first") }
        : host.disabled
          ? { disabled: true, tooltip: msg("Currently unavailable") }
          : activeTraits?.modelIsUnavailable
            ? { disabled: true, tooltip: msg("This model is unavailable") }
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

  const toEffortBarLevels = (effort: Effort) => {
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
      lockedReason: msg("Choose a model from this provider first"),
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
      let fallbackLevels: readonly Level[] | null = null;
      let fallbackSelectedId: string | null = "auto";
      if (activePair?.standalone) {
        const standaloneModel =
          activeModels.find((model) => model?.slug === activePair?.standalone) ?? null;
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
        ? msg("Currently unavailable")
        : activeTraits?.modelIsUnavailable
          ? msg("This model is unavailable")
          : activeOrchestrator
            ? msg("Orchestrator manages reasoning effort automatically")
            : msg("This model does not support adjustable reasoning effort");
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

type Rect = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height?: number;
};
type Viewport = { width: number; height: number };

export function computePanelAnchor(
  rect: Rect,
  viewport: Viewport,
  formRect: (Pick<Rect, "left" | "width"> & { right?: number }) | null = null,
) {
  if (!rect.width && !rect.height) return null;
  const center =
    formRect && formRect.width > 0 ? formRect.left + formRect.width / 2 : viewport.width / 2;
  const align = rect.left + rect.width / 2 >= center ? "end" : "start";
  const edgeOffset = align === "end" ? viewport.width - rect.right : rect.left;
  // Leave room for the desktop title bar and the gap between the trigger and panel.
  const roomAbove = rect.top - 48 - 6;
  const roomBelow = viewport.height - rect.bottom - 12;
  const placement = roomAbove < 200 && roomBelow > roomAbove ? "below" : "above";
  return {
    align,
    edgeOffset,
    placement,
    top: rect.bottom + 6,
    bottom: viewport.height - rect.top + 6,
    maxHeight: Math.max(72, placement === "below" ? roomBelow : roomAbove),
  } as const;
}

export function resolvePanelPlacement(
  anchor: ReturnType<typeof computePanelAnchor>,
  panelWidth: number,
  viewportWidth: number,
) {
  if (!anchor) return null;
  const width = panelWidth > 0 ? panelWidth : Math.min(300, Math.max(0, viewportWidth - 12));
  const offset = Math.round(Math.max(6, Math.min(anchor.edgeOffset, viewportWidth - width - 6)));
  return {
    left: anchor.align === "end" ? "auto" : `${offset}px`,
    right: anchor.align === "end" ? `${offset}px` : "auto",
    top: anchor.placement === "below" ? `${Math.round(anchor.top)}px` : "auto",
    bottom: anchor.placement === "below" ? "auto" : `${Math.round(anchor.bottom)}px`,
    maxHeight: `${Math.round(anchor.maxHeight)}px`,
  };
}
