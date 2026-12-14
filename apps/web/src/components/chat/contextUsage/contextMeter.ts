type ContextUsage = {
  readonly usedTokens?: number | null;
  readonly maxTokens?: number | null;
  readonly usedPercentage?: number | null;
};

export function contextMeter(usage: ContextUsage | null) {
  const { usedTokens, maxTokens, usedPercentage } = usage ?? {};
  const used =
    usedTokens != null && Number.isFinite(usedTokens) && usedTokens >= 0 ? usedTokens : null;
  const max = maxTokens != null && Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : null;
  const raw =
    usedPercentage != null && Number.isFinite(usedPercentage)
      ? usedPercentage
      : used !== null && max !== null
        ? (used / max) * 100
        : null;
  return { used, max, percent: raw === null ? null : Math.max(0, Math.min(100, raw)) };
}
