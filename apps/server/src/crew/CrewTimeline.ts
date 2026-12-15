import { isCrewArtifactPath, type CrewTimelineEntry } from "@t3tools/contracts";

export const CREW_TIMELINE_MAX_ENTRIES = 50;
const CREW_TIMELINE_CAPTION_MAX_CHARS = 500;

export type CrewTimelineCheck =
  | {
      readonly ok: true;
      readonly timeline: ReadonlyArray<CrewTimelineEntry>;
      readonly truncated: boolean;
    }
  | {
      readonly ok: false;
      readonly code: "invalid_request" | "not_found";
      readonly message: string;
    };

/**
 * 服务端唯一的强约束点：WS 与 MCP 两条写入口都经过 `updateOverview`。
 * 超出 50 条不报错，保留最后 50 条；路径与说明不合规则直接拒绝。
 */
export const checkCrewTimeline = (
  timeline: ReadonlyArray<CrewTimelineEntry>,
  liveMemberNames: ReadonlySet<string>,
): CrewTimelineCheck => {
  const kept =
    timeline.length > CREW_TIMELINE_MAX_ENTRIES
      ? timeline.slice(-CREW_TIMELINE_MAX_ENTRIES)
      : timeline;
  for (const entry of kept) {
    if (!isCrewArtifactPath(entry.path, entry.kind)) {
      return {
        ok: false,
        code: "invalid_request",
        message:
          entry.kind === "note"
            ? "note 条目的 path 必须为空字符串。"
            : `时间线路径不合法：${entry.path}。只允许相对路径，screenshot 仅限 png/jpg/jpeg/webp/gif。`,
      };
    }
    if ((entry.caption?.length ?? 0) > CREW_TIMELINE_CAPTION_MAX_CHARS) {
      return {
        ok: false,
        code: "invalid_request",
        message: `时间线说明不能超过 ${CREW_TIMELINE_CAPTION_MAX_CHARS} 字符。`,
      };
    }
    if (entry.memberName !== undefined && !liveMemberNames.has(entry.memberName)) {
      return {
        ok: false,
        code: "not_found",
        message: `成员 ${entry.memberName} 不存在或已结束。`,
      };
    }
  }
  return {
    ok: true,
    timeline: kept,
    truncated: kept.length !== timeline.length,
  };
};
