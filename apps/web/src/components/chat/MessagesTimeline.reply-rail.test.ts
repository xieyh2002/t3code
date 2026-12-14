import { expect, it } from "vite-plus/test";

import { hasReplyRail } from "./replyRail";

it("marks the timeline reply rows while leaving user and housekeeping rows unmarked", () => {
  expect(hasReplyRail({ kind: "message", message: { role: "assistant" } })).toBe(true);
  expect(hasReplyRail({ kind: "message", message: { role: "user" } })).toBe(false);
  for (const kind of ["assistant-meta", "context-compaction", "worktree-setup"] as const) {
    expect(hasReplyRail({ kind }), kind).toBe(false);
  }
  for (const kind of [
    "work",
    "work-live",
    "work-toggle",
    "thinking",
    "turn-fold",
    "proposed-plan",
  ] as const) {
    expect(hasReplyRail({ kind }), kind).toBe(true);
  }
});
