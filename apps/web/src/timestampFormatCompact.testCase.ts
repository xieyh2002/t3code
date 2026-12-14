import { isMsg, mFallback, type M, type Msg } from "gt-react";
import { expect } from "vite-plus/test";

import zh from "./i18n/translations/zh.json";
import { formatRelativeTime, formatRelativeTimeCompact } from "./timestampFormat";

const resolveZh = ((message: string | Msg | null | undefined, values?: Record<string, unknown>) => {
  if (!isMsg(message)) return mFallback(message, values);
  const tree = zh[message.$_hash as keyof typeof zh];
  expect(tree).toBeDefined();
  return mFallback({ ...message, tree: tree as typeof message.tree }, values);
}) as M;

export function expectChineseCompactRelativeTime() {
  const now = Date.parse("2026-07-01T00:00:00.000Z");
  for (const [iso, compact, shared] of [
    ["2026-06-30T23:55:00.000Z", "5m", "5 分钟"],
    ["2026-06-30T21:00:00.000Z", "3h", "3 小时"],
    ["2026-06-29T00:00:00.000Z", "2d", "2 天"],
  ] as const) {
    expect(formatRelativeTimeCompact(iso, now, resolveZh)).toMatchObject({
      value: compact,
      suffix: "前",
    });
    expect(formatRelativeTime(iso, now, resolveZh)?.value).toBe(shared);
  }
}
