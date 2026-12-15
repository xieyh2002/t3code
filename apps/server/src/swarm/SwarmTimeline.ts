import { isSwarmArtifactPath, type SwarmTimelineEntry } from "@t3tools/contracts";

export const SWARM_TIMELINE_MAX_ENTRIES = 50;
const SWARM_TIMELINE_CAPTION_MAX_CHARS = 500;

export type SwarmTimelineCheck =
  | {
      readonly ok: true;
      readonly timeline: ReadonlyArray<SwarmTimelineEntry>;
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
export const checkSwarmTimeline = (
  timeline: ReadonlyArray<SwarmTimelineEntry>,
  liveMemberNames: ReadonlySet<string>,
): SwarmTimelineCheck => {
  const kept =
    timeline.length > SWARM_TIMELINE_MAX_ENTRIES
      ? timeline.slice(-SWARM_TIMELINE_MAX_ENTRIES)
      : timeline;
  for (const entry of kept) {
    if (!isSwarmArtifactPath(entry.path, entry.kind)) {
      return {
        ok: false,
        code: "invalid_request",
        message:
          entry.kind === "note"
            ? "note 条目的 path 必须为空字符串。"
            : `时间线路径不合法：${entry.path}。只允许相对路径，screenshot 仅限 png/jpg/jpeg/webp/gif。`,
      };
    }
    if ((entry.caption?.length ?? 0) > SWARM_TIMELINE_CAPTION_MAX_CHARS) {
      return {
        ok: false,
        code: "invalid_request",
        message: `时间线说明不能超过 ${SWARM_TIMELINE_CAPTION_MAX_CHARS} 字符。`,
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
