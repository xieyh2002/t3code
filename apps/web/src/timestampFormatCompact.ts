import { msg } from "gt-react";

import { m, type MessageResolver } from "./i18n/messages";
import type { formatRelativeElapsed, relativeTimeElapsedMs } from "./timestampFormat";

export function createCompactRelativeTime(
  elapsedAt: typeof relativeTimeElapsedMs,
  formatElapsed: typeof formatRelativeElapsed,
) {
  return function formatRelativeTimeCompact(
    isoDate: string,
    nowMs: number = Date.now(),
    resolve: MessageResolver = m,
  ) {
    const elapsed = elapsedAt(isoDate, nowMs);
    if (elapsed === null) return null;
    const parts = formatElapsed(elapsed, resolve);
    const minutes = Math.floor(elapsed / 60_000);
    if (minutes === 0) return parts;
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    const value =
      days > 0
        ? resolve(msg({ context: "days, compact" })`${{ count: days }}d`)
        : hours > 0
          ? resolve(msg({ context: "hours, compact" })`${{ count: hours }}h`)
          : resolve(msg({ context: "minutes, compact" })`${{ count: minutes }}m`);
    return { ...parts, value };
  };
}
