import type { TimelineRow } from "./timelineRowContext";

type RailRow = Pick<TimelineRow, "kind"> & {
  readonly message?: Pick<Extract<TimelineRow, { kind: "message" }>["message"], "role">;
};

export function hasReplyRail(row: RailRow): boolean {
  return (
    row.kind !== "assistant-meta" &&
    row.kind !== "context-compaction" &&
    row.kind !== "worktree-setup" &&
    (row.kind !== "message" || row.message?.role !== "user")
  );
}
