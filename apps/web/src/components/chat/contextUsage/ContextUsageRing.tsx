import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";

import { useFormattingLocale } from "../../../i18n/I18nProvider";
import type { MessageResolver } from "../../../i18n/messages";
import { contextMeter } from "./contextMeter";
import { useContextUsageSample } from "./useContextUsageSample";

function describeContextUsage(
  { used, max, percent }: ReturnType<typeof contextMeter>,
  locale: string | undefined,
  resolve: MessageResolver,
) {
  if (used === null && percent === null) return resolve(msg("No context usage data yet"));
  const usedTokens = used?.toLocaleString(locale);
  const maxTokens = max?.toLocaleString(locale);
  const percentage = percent?.toLocaleString(locale, { maximumFractionDigits: 1 });
  if (usedTokens === undefined) return resolve(msg`Context used: ${{ percentage }}%`);
  if (percentage === undefined) return resolve(msg`Context used: ${{ usedTokens }} tokens`);
  return maxTokens === undefined
    ? resolve(msg`Context used: ${{ percentage }}% (${{ usedTokens }} tokens)`)
    : resolve(msg`Context used: ${{ percentage }}% (${{ usedTokens }} / ${{ maxTokens }} tokens)`);
}

export function ContextUsageRing({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const sample = useContextUsageSample(threadRef);
  const locale = useFormattingLocale();
  const resolve = useMessages();
  const usage = contextMeter(sample?.context ?? null);
  const percent = usage.percent ?? 0;
  const reading = sample?.speed?.reading;
  const context = describeContextUsage(usage, locale, resolve);
  const speed = reading
    ? reading.done
      ? resolve(
          msg`Whole-turn average: about ${{ rate: reading.rate }} tokens per second, excluding identifiable tool wait time`,
        )
      : resolve(
          msg`Latest segment: about ${{ rate: reading.rate }} tokens per second, excluding identifiable tool wait time`,
        )
    : null;
  const label = speed === null ? context : `${context}\n${speed}`;
  const color = percent >= 90 ? "#e05252" : percent >= 80 ? "#d99022" : "#4285ef";

  return (
    <span
      className="mx-2 inline-flex shrink-0 cursor-help items-center gap-1.75 self-center text-muted-foreground"
      data-composer-context-usage
      role="img"
      aria-label={label}
      // oxlint-disable-next-line t3code/no-native-title-tooltip -- The ring exposes the same description on mouse hover and to assistive technology.
      title={label}
    >
      {reading ? (
        <span data-composer-context-speed className="text-xs whitespace-nowrap tabular-nums">
          {reading.rate} t/s
        </span>
      ) : null}
      <svg
        aria-hidden="true"
        width="18"
        height="18"
        viewBox="0 0 18 18"
        fill="none"
        strokeWidth="3"
      >
        <circle cx="9" cy="9" r="7.4" stroke="currentColor" opacity=".28" />
        <circle
          cx="9"
          cy="9"
          r="7.4"
          stroke={color}
          transform="rotate(-90 9 9)"
          pathLength="100"
          strokeDasharray={`${percent} 100`}
        />
      </svg>
    </span>
  );
}
