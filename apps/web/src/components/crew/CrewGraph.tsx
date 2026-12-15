import type { CrewGroup, CrewMember, CrewMessage, CrewSnapshot } from "@t3tools/contracts";
import { msg, part, plural, useGT, useLocale, useMessages } from "gt-react";
import * as DateTime from "effect/DateTime";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  MonitorIcon,
  PauseIcon,
  PlayIcon,
  UserIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from "react";

import { observeResize } from "~/lib/observeResize";
import { formatFullTimestamp } from "~/timestampFormat";
import { Button } from "../ui/button";
import { Toggle } from "../ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import {
  buildGroupNodes,
  deriveGraphFrame,
  type GraphEdge,
  type GraphFrame,
  type GroupNode,
  type NodeKey,
} from "./graphLayout";
import { CoordinatorCrewIcon, MemberCrewIcon } from "./CrewIcons";

export interface CrewGraphProps {
  readonly snapshot: CrewSnapshot;
  readonly online?: boolean;
  readonly onSelectMember?: (memberId: CrewMember["id"]) => void;
  readonly onOpenBoardMember?: (memberId: CrewMember["id"]) => void;
}

type GraphView = "groups" | "mentions";
type PlaybackMode = "live" | "paused" | "playing";
type PlaybackSpeed = 0.5 | 1 | 2;
type GraphTone = GraphEdge["tone"];

const SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 2];
const SPEED_INTERVAL_MS: Record<PlaybackSpeed, number> = { 0.5: 2_000, 1: 1_000, 2: 500 };

const MEMBER_HEX_RADIUS = 36;
const MEMBER_HEX_WIDTH = Math.sqrt(3) * MEMBER_HEX_RADIUS;
const MEMBER_HEX_HEIGHT = MEMBER_HEX_RADIUS * 2;
const MEMBER_PITCH = MEMBER_HEX_WIDTH + 8;
const MEMBER_ROW_PITCH = MEMBER_HEX_RADIUS * 1.5 + 8;
const COORDINATOR_RADIUS = 60;
const GRAPH_PADDING = 12;
const GROUP_GAP = 20;
const GROUP_TITLE_HEIGHT = 22;
const HEX_CLEARANCE = 24;
const MIN_GRAPH_WIDTH = 320;

const MENTION_NODE_RADIUS = 24;
const MENTION_COORDINATOR_RADIUS = 36;
const MENTION_PITCH = MENTION_NODE_RADIUS * 2 + 12;
const MENTION_RING_GAP = 60;
const MENTION_STACK_PITCH = 96;

const TONE_STROKE: Record<GraphTone, string> = {
  done: "stroke-success",
  recent: "stroke-info",
  pending: "stroke-warning",
  neutral: "stroke-muted-foreground",
};
const TONE_FILL: Record<GraphTone, string> = {
  done: "fill-success",
  recent: "fill-info",
  pending: "fill-warning",
  neutral: "fill-muted-foreground",
};
const TONE_WIDTH: Record<GraphTone, number> = {
  done: 2,
  recent: 2.5,
  pending: 2,
  neutral: 1,
};
const TONE_DASH: Record<GraphTone, string | undefined> = {
  done: undefined,
  recent: undefined,
  pending: "5 4",
  neutral: undefined,
};

const graphCopy = {
  noWorkGroupsYet: msg("No work groups yet"),
  allMembers: msg("All members"),
  ungroupedMembers: msg("Ungrouped members"),
  quietInThisFrame: msg("Quiet in this frame"),
  noMessagesToReplayYet: msg("No messages to replay yet"),
  live: msg("Live"),
  noMessages: msg("No messages"),
  noMessagesYet: msg("No messages yet"),
  graphView: msg("Graph view"),
  jumpToStart: msg("Jump to start"),
  previousMessage: msg("Previous message"),
  pause: msg("Pause"),
  play: msg("Play"),
  nextMessage: msg("Next message"),
  playbackPosition: msg("Playback position"),
  playbackSpeed: msg("Playback speed"),
  offlineShowingTheLastSyncedSnapshot: msg("Offline: showing the last synced snapshot."),
  broadcastsExpandToCurrentActiveRoster: msg("Broadcasts expand to current active roster"),
  workMapAndMergeProgressShowTheCurrentSnapshotNotThisFrame: msg(
    "Work map and merge progress show the current snapshot, not this frame.",
  ),
  currentMembersAndWorkGroups: msg("Current members and work groups."),
  workLinksConnectTheCoordinatorToTheMembersOfEachGroup: msg(
    "Work links connect the coordinator to the members of each group.",
  ),
  directedMentionsBetweenMembers: msg("Directed mentions between members."),
  arrowsReplayTheMentionsOfTheCurrentFrame: msg("Arrows replay the mentions of the current frame."),
  noMembersYet: msg("No members yet"),
  noMentionRelationshipsYet: msg("No mention relationships yet"),
  graphLegend: msg("Graph legend"),
  graphNodes: msg("Graph nodes"),
  groups: msg("Groups"),
  none: msg("None"),
  role: msg("Role"),
  status: msg("Status"),
  currentStatusNotThisFrame: msg("Current status, not this frame"),
  workRelationship: msg("Work relationship"),
  lastSent: msg("Last sent"),
  lastMentioned: msg("Last mentioned"),
  inThisFrame: msg("In this frame"),
  viewMessages: msg("View messages"),
  inspectMember: msg("Inspect member"),
  workGroups: msg("Work groups"),
};

const viewCopy = {
  groups: msg("Groups"),
  mentions: msg("Mentions"),
} as const;

const identityCopy = {
  coordinator: msg("Coordinator"),
  user: msg("User"),
  system: msg("System"),
} as const;

const statusCopy = {
  pending: msg("Pending"),
  working: msg("Working"),
  waiting: msg("Waiting"),
  stopped: msg("Stopped"),
  killed: msg("Killed"),
} as const;

const groupLabels = {
  todo: msg("To do"),
  in_progress: msg("In progress"),
  blocked: msg("Blocked"),
  done: msg("Done"),
} satisfies Record<CrewGroup["status"], string>;

const workToneCopy = {
  done: msg("Merged or group done"),
  recent: msg("Current message"),
  pending: msg("In progress"),
  neutral: msg("Idle"),
} as const;

const legendCopy = {
  done: msg("Done or merged"),
  recent: msg("Current message"),
  pending: msg("Waiting for a reply"),
  neutral: msg("History or idle"),
} as const;

const LEGEND = [
  { tone: "done", label: legendCopy.done },
  { tone: "recent", label: legendCopy.recent },
  { tone: "pending", label: legendCopy.pending },
  { tone: "neutral", label: legendCopy.neutral },
] as const;

interface PlacedGroupNode {
  readonly key: NodeKey;
  readonly cx: number;
  readonly cy: number;
}

interface GroupSection {
  readonly key: string;
  readonly title: string;
  readonly titleY: number;
  readonly nodes: readonly PlacedGroupNode[];
}

interface GroupLayout {
  readonly width: number;
  readonly height: number;
  readonly sections: readonly GroupSection[];
  readonly coordinator: { readonly cx: number; readonly cy: number; readonly radius: number };
}

interface MentionPlacement {
  readonly key: NodeKey;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

interface MentionsLayout {
  readonly width: number;
  readonly height: number;
  readonly placements: readonly MentionPlacement[];
  readonly narrow: boolean;
}

interface RouteGeometry {
  readonly edge: GraphEdge;
  readonly path: string;
}

function roundCoordinate(value: number): number {
  return Math.round(value * 100) / 100;
}

function hexagonPoints(cx: number, cy: number, radius: number): string {
  const points: string[] = [];
  for (let index = 0; index < 6; index += 1) {
    const angle = ((-90 + index * 60) * Math.PI) / 180;
    points.push(
      `${roundCoordinate(cx + radius * Math.cos(angle))},${roundCoordinate(
        cy + radius * Math.sin(angle),
      )}`,
    );
  }
  return points.join(" ");
}

/** The reducer hands over an ascending, de-duplicated window; test inputs may not. */
function windowMessages(snapshot: CrewSnapshot): readonly CrewMessage[] {
  const seenIds = new Set<string>();
  const seenSeqs = new Set<number>();
  const window: CrewMessage[] = [];
  for (const entry of snapshot.messages
    .filter((message) => message.crewId === snapshot.crew.id)
    .toSorted((left, right) => left.seq - right.seq)) {
    if (seenIds.has(entry.id) || seenSeqs.has(entry.seq)) continue;
    seenIds.add(entry.id);
    seenSeqs.add(entry.seq);
    window.push(entry);
  }
  return window;
}

function currentGroups(snapshot: CrewSnapshot): readonly CrewGroup[] {
  return snapshot.overview.groups;
}

function currentMembers(snapshot: CrewSnapshot): readonly CrewMember[] {
  return snapshot.members.filter((member) => member.crewId === snapshot.crew.id);
}

function membersById(snapshot: CrewSnapshot): ReadonlyMap<CrewMember["id"], CrewMember> {
  const index = new Map<CrewMember["id"], CrewMember>();
  for (const member of currentMembers(snapshot)) {
    if (!index.has(member.id)) index.set(member.id, member);
  }
  return index;
}

function membersByNodeKey(
  nodes: readonly GroupNode[],
  members: ReadonlyMap<CrewMember["id"], CrewMember>,
): ReadonlyMap<NodeKey, CrewMember> {
  const index = new Map<NodeKey, CrewMember>();
  for (const node of nodes) {
    if (node.memberId === null) continue;
    const member = members.get(node.memberId);
    if (member !== undefined) index.set(node.key, member);
  }
  return index;
}

function formatDuration(seconds: number, locale: string): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const rest = total % 60;
  const pad = new Intl.NumberFormat(locale, {
    minimumIntegerDigits: 2,
    useGrouping: false,
  });
  return hours > 0
    ? `${hours}:${pad.format(minutes)}:${pad.format(rest)}`
    : `${minutes}:${pad.format(rest)}`;
}

function truncateLabel(label: string): string {
  return label.length <= 10 ? label : `${label.slice(0, 9)}…`;
}

function truncateTitle(title: string, width: number): string {
  let used = 0;
  let end = 0;
  for (const character of title) {
    used += character.codePointAt(0)! <= 0x7f ? 6.5 : 12;
    if (used > width) return `${title.slice(0, end)}…`;
    if (used <= width - 12) end += character.length;
  }
  return title;
}

function groupColumns(width: number): number {
  const usable = Math.max(MEMBER_HEX_WIDTH, width - GRAPH_PADDING * 2 - MEMBER_PITCH / 2);
  return Math.max(1, Math.floor((usable - MEMBER_HEX_WIDTH) / MEMBER_PITCH) + 1);
}

function chunk<T>(items: readonly T[], size: number): readonly (readonly T[])[] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    rows.push(items.slice(index, index + size));
  }
  return rows;
}

function bucketGroupNodes(
  snapshot: CrewSnapshot,
  nodes: readonly GroupNode[],
  allLabel: string,
  ungroupedLabel: string,
): readonly {
  readonly key: string;
  readonly title: string;
  readonly nodes: readonly GroupNode[];
}[] {
  const members = nodes.filter((node) => node.memberId !== null);
  if (members.length === 0) return [];
  const groups = currentGroups(snapshot);
  if (groups.length === 0) return [{ key: "all", title: allLabel, nodes: members }];
  const knownGroupIds = new Set(groups.map((group) => group.id));
  const buckets = new Map<string, GroupNode[]>();
  const ungrouped: GroupNode[] = [];
  for (const node of members) {
    const firstGroup = node.groupIds.find((id) => knownGroupIds.has(id));
    if (firstGroup === undefined) {
      ungrouped.push(node);
      continue;
    }
    const bucket = buckets.get(firstGroup);
    if (bucket === undefined) buckets.set(firstGroup, [node]);
    else bucket.push(node);
  }
  const sections = groups
    .map((group) => ({
      key: group.id,
      title: group.title,
      nodes: buckets.get(group.id) ?? [],
    }))
    .filter((section) => section.nodes.length > 0);
  if (sections.length === 0) return [{ key: "ungrouped", title: ungroupedLabel, nodes: members }];
  if (ungrouped.length > 0) {
    sections.push({ key: "ungrouped", title: ungroupedLabel, nodes: ungrouped });
  }
  return sections;
}

function layoutGroups(
  snapshot: CrewSnapshot,
  width: number,
  allLabel: string,
  ungroupedLabel: string,
): GroupLayout {
  const graphWidth = Math.max(width > 0 ? width : MIN_GRAPH_WIDTH, MIN_GRAPH_WIDTH);
  const buckets = bucketGroupNodes(snapshot, buildGroupNodes(snapshot), allLabel, ungroupedLabel);
  const columns = groupColumns(graphWidth);
  const sections: GroupSection[] = [];
  let cursorY = 16;
  for (const bucket of buckets) {
    const rows = chunk(bucket.nodes, columns);
    const sectionWidth =
      (Math.min(columns, bucket.nodes.length) - 1) * MEMBER_PITCH +
      MEMBER_HEX_WIDTH +
      (rows.length > 1 ? MEMBER_PITCH / 2 : 0);
    const titleY = cursorY + 12;
    cursorY += GROUP_TITLE_HEIGHT;
    const nodes: PlacedGroupNode[] = [];
    rows.forEach((row, rowIndex) => {
      const cy = cursorY + MEMBER_HEX_HEIGHT / 2 + rowIndex * MEMBER_ROW_PITCH;
      const rowWidth = (row.length - 1) * MEMBER_PITCH + MEMBER_HEX_WIDTH;
      const rowStart =
        rowIndex === rows.length - 1
          ? (graphWidth - rowWidth) / 2
          : (graphWidth - sectionWidth) / 2 + (rowIndex % 2 === 1 ? MEMBER_PITCH / 2 : 0);
      row.forEach((node, index) => {
        nodes.push({
          key: node.key,
          cx: rowStart + index * MEMBER_PITCH + MEMBER_HEX_WIDTH / 2,
          cy,
        });
      });
    });
    if (rows.length > 0) {
      cursorY += (rows.length - 1) * MEMBER_ROW_PITCH + MEMBER_HEX_HEIGHT;
    }
    sections.push({ key: bucket.key, title: bucket.title, titleY, nodes });
    cursorY += GROUP_GAP;
  }
  const coordinatorCy =
    cursorY - (sections.length > 0 ? GROUP_GAP : 0) + HEX_CLEARANCE + COORDINATOR_RADIUS;
  return {
    width: graphWidth,
    height: coordinatorCy + COORDINATOR_RADIUS + 34,
    sections,
    coordinator: { cx: graphWidth / 2, cy: coordinatorCy, radius: COORDINATOR_RADIUS },
  };
}

function layoutMentions(
  width: number,
  memberKeys: readonly NodeKey[],
  showUser: boolean,
  showSystem: boolean,
): MentionsLayout {
  const graphWidth = Math.max(width > 0 ? width : MIN_GRAPH_WIDTH, 240);
  const centerX = graphWidth / 2;
  const topReserve = showUser || showSystem ? 88 : 64;
  const count = memberKeys.length;
  const ringRadius =
    count <= 1 ? 92 : Math.max(92, MENTION_RING_GAP / (2 * Math.sin(Math.PI / count)));
  const fitsRing = graphWidth >= 380 && graphWidth / 2 - MENTION_NODE_RADIUS - 16 >= ringRadius;
  const placements: MentionPlacement[] = [];

  if (fitsRing) {
    const centerY = topReserve + ringRadius + MENTION_NODE_RADIUS + 24;
    placements.push({
      key: "coordinator",
      cx: centerX,
      cy: centerY,
      radius: MENTION_COORDINATOR_RADIUS,
    });
    memberKeys.forEach((key, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
      placements.push({
        key,
        cx: centerX + ringRadius * Math.cos(angle),
        cy: centerY + ringRadius * Math.sin(angle),
        radius: MENTION_NODE_RADIUS,
      });
    });
    if (showUser) {
      placements.push({
        key: "user",
        cx: MENTION_NODE_RADIUS + 12,
        cy: 32,
        radius: MENTION_NODE_RADIUS,
      });
    }
    if (showSystem) {
      placements.push({
        key: "system",
        cx: graphWidth - MENTION_NODE_RADIUS - 12,
        cy: 32,
        radius: MENTION_NODE_RADIUS,
      });
    }
    return {
      width: graphWidth,
      height: centerY + ringRadius + MENTION_NODE_RADIUS + 44,
      placements,
      narrow: false,
    };
  }

  const columns = Math.max(1, Math.floor((graphWidth - 24) / MENTION_PITCH));
  const rows = chunk(memberKeys, columns);
  const aboveCount = Math.ceil(rows.length / 2);
  const above = rows.slice(0, aboveCount);
  const below = rows.slice(aboveCount);
  const coordinatorY =
    topReserve + above.length * MENTION_STACK_PITCH + MENTION_COORDINATOR_RADIUS + 16;
  placements.push({
    key: "coordinator",
    cx: centerX,
    cy: coordinatorY,
    radius: MENTION_COORDINATOR_RADIUS,
  });
  const placeRow = (row: readonly NodeKey[], y: number) => {
    const startX = (graphWidth - (row.length - 1) * MENTION_PITCH) / 2;
    row.forEach((key, index) => {
      placements.push({
        key,
        cx: startX + index * MENTION_PITCH,
        cy: y,
        radius: MENTION_NODE_RADIUS,
      });
    });
  };
  above.forEach((row, index) => {
    placeRow(row, coordinatorY - (above.length - index) * MENTION_STACK_PITCH);
  });
  below.forEach((row, index) => {
    placeRow(row, coordinatorY + (index + 1) * MENTION_STACK_PITCH);
  });
  if (showUser) {
    placements.push({
      key: "user",
      cx: MENTION_NODE_RADIUS + 12,
      cy: 32,
      radius: MENTION_NODE_RADIUS,
    });
  }
  if (showSystem) {
    placements.push({
      key: "system",
      cx: graphWidth - MENTION_NODE_RADIUS - 12,
      cy: 32,
      radius: MENTION_NODE_RADIUS,
    });
  }
  return {
    width: graphWidth,
    height: coordinatorY + below.length * MENTION_STACK_PITCH + MENTION_NODE_RADIUS + 44,
    placements,
    narrow: true,
  };
}

function routeGeometry(
  placements: ReadonlyMap<NodeKey, MentionPlacement>,
  routes: readonly GraphEdge[],
  narrow: boolean,
  width: number,
): readonly RouteGeometry[] {
  const keys = new Set(routes.map((edge) => `${edge.from}\u0000${edge.to}`));
  const geometries: RouteGeometry[] = [];
  for (const edge of routes) {
    const from = placements.get(edge.from);
    const to = placements.get(edge.to);
    if (from === undefined || to === undefined) continue;
    const dx = to.cx - from.cx;
    const dy = to.cy - from.cy;
    if (narrow) {
      // Use the space above each row, leaving the captions below the avatars clear.
      const exit = from.key === "user" || from.key === "system" ? 1 : -1;
      const entry = to.key === "user" || to.key === "system" ? 1 : -1;
      const lane = dy > 0 || (dy === 0 && dx > 0) ? 46 : 54;
      const side = dy > 0 ? 6 : width - 6;
      const start = roundCoordinate(from.cx);
      const end = roundCoordinate(to.cx);
      const bend = dy === 0 ? "" : ` H ${side} V ${to.cy + entry * lane}`;
      geometries.push({
        edge,
        path: `M ${start} ${from.cy + exit * from.radius} V ${from.cy + exit * lane}${bend} H ${end} V ${to.cy + entry * (to.radius + 6)}`,
      });
      continue;
    }
    const distance = Math.hypot(dx, dy) || 1;
    const ux = dx / distance;
    const uy = dy / distance;
    const startX = from.cx + ux * from.radius;
    const startY = from.cy + uy * from.radius;
    const endX = to.cx - ux * (to.radius + 6);
    const endY = to.cy - uy * (to.radius + 6);
    const curved = keys.has(`${edge.to}\u0000${edge.from}`);
    if (!curved) {
      geometries.push({
        edge,
        path: `M ${roundCoordinate(startX)} ${roundCoordinate(startY)} L ${roundCoordinate(endX)} ${roundCoordinate(endY)}`,
      });
      continue;
    }
    const controlX = (startX + endX) / 2 - uy * 30;
    const controlY = (startY + endY) / 2 + ux * 30;
    geometries.push({
      edge,
      path: `M ${roundCoordinate(startX)} ${roundCoordinate(startY)} Q ${roundCoordinate(controlX)} ${roundCoordinate(controlY)} ${roundCoordinate(endX)} ${roundCoordinate(endY)}`,
    });
  }
  return geometries;
}

function renderMarkers(idPrefix: string): ReactElement {
  return (
    <defs>
      {LEGEND.map(({ tone }) => (
        <marker
          key={tone}
          id={`${idPrefix}-${tone}`}
          markerWidth={8}
          markerHeight={8}
          refX={7}
          refY={4}
          orient="auto"
          markerUnits="userSpaceOnUse"
        >
          <path d="M0 0 L8 4 L0 8 Z" className={TONE_FILL[tone]} />
        </marker>
      ))}
    </defs>
  );
}

export function CrewGraph({
  snapshot,
  online = true,
  onSelectMember,
  onOpenBoardMember,
}: CrewGraphProps): ReactElement {
  return (
    <CrewGraphView
      key={snapshot.crew.id}
      snapshot={snapshot}
      online={online}
      onSelectMember={onSelectMember}
      onOpenBoardMember={onOpenBoardMember}
    />
  );
}

function CrewGraphView({
  snapshot,
  online,
  onSelectMember,
  onOpenBoardMember,
}: {
  readonly snapshot: CrewSnapshot;
  readonly online: boolean;
  readonly onSelectMember: ((memberId: CrewMember["id"]) => void) | undefined;
  readonly onOpenBoardMember: ((memberId: CrewMember["id"]) => void) | undefined;
}): ReactElement {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const rawId = useId();
  const baseId = rawId.replace(/[^a-zA-Z0-9_-]/gu, "");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [view, setView] = useState<GraphView>("groups");
  const [mode, setMode] = useState<PlaybackMode>("live");
  const [cursorSeq, setCursorSeq] = useState<number | null>(null);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [selected, setSelected] = useState<NodeKey | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [droppedNotice, setDroppedNotice] = useState<number | null>(null);

  const messages = windowMessages(snapshot);
  const messageCount = messages.length;
  const firstSeq = messages[0]?.seq ?? null;
  const lastSeq = messages[messageCount - 1]?.seq ?? null;
  const frame = deriveGraphFrame(snapshot, mode === "live" ? null : cursorSeq);
  const groupNodes = buildGroupNodes(snapshot);
  const members = membersById(snapshot);
  const membersOnNodes = membersByNodeKey(groupNodes, members);
  const groups = currentGroups(snapshot);
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const isPlaying = mode === "playing" && online && messageCount >= 2;
  const isReplayHistory = mode !== "live";
  const currentSeq = frame.cursorSeq;
  const currentIndex =
    currentSeq === null ? -1 : messages.findIndex((message) => message.seq === currentSeq);
  const atStart = currentIndex <= 0;
  const atEnd = currentIndex < 0 || currentIndex >= messageCount - 1;
  const canPlay = messageCount >= 2 && online;
  const hasBroadcast = messages
    .slice(0, currentIndex + 1)
    .some((message) => message.mentions.includes("all"));
  const doneGroups = groups.filter((group) => group.status === "done").length;
  const progressLabel =
    groups.length === 0
      ? m(graphCopy.noWorkGroupsYet)
      : gt`Done ${{ done: doneGroups }} / ${{ total: groups.length }}`;
  const selectedNode =
    selected === null ? null : (frame.nodes.find((node) => node.key === selected) ?? null);
  const selectedMember =
    selectedNode !== null && selectedNode.memberId !== null
      ? (members.get(selectedNode.memberId) ?? null)
      : null;
  if (selected !== null && selectedNode === null) {
    setSelected(null);
  }
  if (mode !== "live" && firstSeq === null) {
    setMode("live");
    setCursorSeq(null);
    setDroppedNotice(null);
    setAnnouncement("");
  } else if (mode !== "live" && cursorSeq !== currentSeq && firstSeq !== null) {
    setMode("paused");
    setCursorSeq(currentSeq);
    setDroppedNotice(currentSeq);
  } else if (mode === "playing" && !isPlaying) {
    setMode("paused");
  }

  const advancePlayback = useEffectEvent((scheduledSeq: number | null) => {
    if (scheduledSeq !== cursorSeq) return;
    const following = messages[currentIndex + 1];
    if (following === undefined || following.seq === lastSeq) {
      setMode("live");
      setCursorSeq(null);
      if (lastSeq !== null) {
        setAnnouncement(gt`Playback finished at #${{ seq: lastSeq }}`);
      }
    } else {
      setCursorSeq(following.seq);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules one playback step in the owning window and cancels it when the document hides or the frame exits
  useLayoutEffect(() => {
    if (!isPlaying) return;
    const ownerDocument = containerRef.current?.ownerDocument;
    const ownerWindow = ownerDocument?.defaultView;
    if (!ownerDocument || !ownerWindow) return;

    let current = true;
    const timer = ownerWindow.setTimeout(() => {
      if (current && ownerDocument.visibilityState !== "hidden") advancePlayback(cursorSeq);
    }, SPEED_INTERVAL_MS[speed]);
    const cancel = () => {
      current = false;
      ownerWindow.clearTimeout(timer);
    };
    const onVisibilityChange = () => {
      if (ownerDocument.visibilityState !== "hidden") return;
      cancel();
      setMode("paused");
    };
    ownerDocument.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancel();
      ownerDocument.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isPlaying, speed, cursorSeq]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes the graph container so the group columns fit its available width
  useEffect(() => {
    const node = containerRef.current;
    if (node === null) return;
    const measure = () => {
      setMeasuredWidth(node.getBoundingClientRect().width);
    };
    measure();
    return observeResize(node, measure);
  }, []);

  const layoutWidth = measuredWidth > 0 ? measuredWidth : MIN_GRAPH_WIDTH;
  const groupLayout = layoutGroups(
    snapshot,
    layoutWidth,
    m(graphCopy.allMembers),
    m(graphCopy.ungroupedMembers),
  );
  const groupPlacements = new Map<NodeKey, PlacedGroupNode>();
  for (const section of groupLayout.sections) {
    for (const node of section.nodes) groupPlacements.set(node.key, node);
  }
  const memberKeys = frame.nodes.filter((node) => node.memberId !== null).map((node) => node.key);
  const mentionsLayout = layoutMentions(
    layoutWidth,
    memberKeys,
    frame.nodes.some((node) => node.key === "user"),
    frame.nodes.some((node) => node.key === "system"),
  );
  const mentionPlacements = new Map<NodeKey, MentionPlacement>();
  for (const placement of mentionsLayout.placements) {
    mentionPlacements.set(placement.key, placement);
  }
  const frameNodes = new Map<NodeKey, GraphFrame["nodes"][number]>();
  for (const node of frame.nodes) frameNodes.set(node.key, node);
  const routeEdges = frame.edges.filter((edge) => edge.kind === "route");
  const workEdges = frame.edges.filter((edge) => edge.kind === "work");
  const geometries = routeGeometry(
    mentionPlacements,
    routeEdges,
    mentionsLayout.narrow,
    mentionsLayout.width,
  );
  const selectedRoutes =
    selected === null
      ? []
      : routeEdges.filter((edge) => edge.from === selected || edge.to === selected);
  const activeGroupKeys = new Set<NodeKey>();
  if (selected !== null) activeGroupKeys.add(selected);
  for (const edge of routeEdges) {
    if (edge.tone !== "recent") continue;
    activeGroupKeys.add(edge.from);
    activeGroupKeys.add(edge.to);
  }

  function nodeLabel(key: NodeKey): string {
    if (key === "coordinator") return m(identityCopy.coordinator);
    if (key === "user") return m(identityCopy.user);
    if (key === "system") return m(identityCopy.system);
    const member = membersOnNodes.get(key);
    return member === undefined ? key : `@${member.name}`;
  }

  function activityLabel(node: GraphFrame["nodes"][number]): string {
    if (node.activity === "sent" && node.lastSentSeq !== null) {
      return gt`Sent #${{ seq: node.lastSentSeq }}`;
    }
    if (node.activity === "mentioned" && node.lastMentionSeq !== null) {
      return gt`Mentioned #${{ seq: node.lastMentionSeq }}`;
    }
    return m(graphCopy.quietInThisFrame);
  }

  function announcePaused(seq: number | null) {
    if (seq === null) {
      setAnnouncement(m(graphCopy.noMessagesToReplayYet));
      return;
    }
    setAnnouncement(gt`Paused #${{ seq }}`);
  }

  function moveToIndex(index: number) {
    if (messageCount === 0) return;
    const target = messages[Math.min(Math.max(index, 0), messageCount - 1)];
    if (target === undefined) return;
    setMode("paused");
    setCursorSeq(target.seq);
    setDroppedNotice(null);
    announcePaused(target.seq);
  }

  function togglePlayback() {
    if (!canPlay) return;
    if (isPlaying) {
      setMode("paused");
      announcePaused(currentSeq);
      return;
    }
    if (containerRef.current?.ownerDocument.visibilityState === "hidden") return;
    const index = mode === "live" || atEnd ? 0 : currentIndex;
    const target = messages[index];
    if (target === undefined) return;
    setDroppedNotice(null);
    setMode("playing");
    setCursorSeq(target.seq);
    setAnnouncement("");
  }

  function goLive() {
    if (!online || messageCount === 0) return;
    setMode("live");
    setCursorSeq(null);
    setDroppedNotice(null);
    setAnnouncement(m(graphCopy.live));
  }

  function changeSpeed(values: readonly string[]) {
    const raw = values.at(-1);
    const next: PlaybackSpeed = raw === "0.5" ? 0.5 : raw === "2" ? 2 : 1;
    setSpeed(next);
  }

  function selectNode(key: NodeKey) {
    const next = selected === key ? null : key;
    setSelected(next);
    if (next !== null && isPlaying) {
      setMode("paused");
      announcePaused(currentSeq);
    }
  }

  function handleRootKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || selected === null) return;
    event.stopPropagation();
    setSelected(null);
  }

  const currentMessage = currentIndex < 0 ? undefined : messages[currentIndex];
  const positionValueText =
    currentMessage === undefined
      ? m(graphCopy.noMessages)
      : gt`#${{ seq: currentMessage.seq }}, ${{ time: formatFullTimestamp(DateTime.formatIso(currentMessage.createdAt), "locale") }}`;
  const duration = formatDuration(frame.durationSeconds, locale);
  const durationLabel = gt`Duration ${{ duration }}`;
  const positionLabel =
    currentSeq === null
      ? m(graphCopy.noMessages)
      : isPlaying
        ? gt`Playing #${{ seq: currentSeq }}`
        : mode === "live"
          ? gt`Following #${{ seq: currentSeq }}`
          : gt`Paused #${{ seq: currentSeq }}`;
  const rangeNote =
    firstSeq === null || lastSeq === null
      ? m(graphCopy.noMessagesYet)
      : mode === "live"
        ? gt`Live through #${{ seq: lastSeq }}`
        : gt`Showing #${{ first: firstSeq }} to #${{ last: lastSeq }}`;
  const selectedGroups = selectedNode?.groupIds.flatMap((id) => groupsById.get(id) ?? []) ?? [];
  const selectedDone = selectedGroups.filter((group) => group.status === "done").length;
  const routeList =
    selectedRoutes.length === 0 ? null : (
      <ul className="mt-2 grid gap-1 text-xs">
        {selectedRoutes.map((edge) => (
          <li key={`${edge.from}>${edge.to}`} className="flex flex-wrap items-center gap-1">
            <span>{nodeLabel(edge.from)}</span>
            <span aria-hidden="true">→</span>
            <span>{nodeLabel(edge.to)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {gt`${plural(
                { count: edge.count },
                {
                  one: part`${{ count: edge.count }} mention`,
                  other: part`${{ count: edge.count }} mentions`,
                },
              )}`}
            </span>
            <span aria-hidden="true">·</span>
            <span>{edge.seq === null ? m(graphCopy.none) : gt`#${{ seq: edge.seq }}`}</span>
            {edge.tone === "pending" ? (
              <span className="text-warning-foreground">{m(legendCopy.pending)}</span>
            ) : null}
          </li>
        ))}
      </ul>
    );
  const titleId = `${baseId}-title`;
  const descriptionId = `${baseId}-desc`;

  return (
    <div
      ref={containerRef}
      className="@container grid min-w-0 gap-3"
      data-crew-graph-view={view}
      onKeyDown={handleRootKeyDown}
    >
      <ToggleGroup
        aria-label={m(graphCopy.graphView)}
        value={[view]}
        onValueChange={(values) => {
          const next = values.at(-1);
          if (next === "groups" || next === "mentions") setView(next);
        }}
      >
        <ToggleGroupItem value="groups">{m(viewCopy.groups)}</ToggleGroupItem>
        <ToggleGroupItem value="mentions">{m(viewCopy.mentions)}</ToggleGroupItem>
      </ToggleGroup>
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 @min-[520px]:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
        <div className="col-span-2 flex items-center gap-1 @min-[520px]:col-span-1">
          <Button
            size="icon"
            variant="ghost"
            aria-label={m(graphCopy.jumpToStart)}
            title={m(graphCopy.jumpToStart)}
            disabled={messageCount < 2 || atStart}
            onClick={() => moveToIndex(0)}
          >
            <ChevronsLeftIcon aria-hidden="true" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={m(graphCopy.previousMessage)}
            title={m(graphCopy.previousMessage)}
            disabled={messageCount < 2 || atStart}
            onClick={() => moveToIndex(currentIndex - 1)}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <Button
            size="icon"
            variant={isPlaying ? "secondary" : "ghost"}
            aria-label={isPlaying ? m(graphCopy.pause) : m(graphCopy.play)}
            title={isPlaying ? m(graphCopy.pause) : m(graphCopy.play)}
            disabled={!canPlay}
            onClick={togglePlayback}
          >
            {isPlaying ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={m(graphCopy.nextMessage)}
            title={m(graphCopy.nextMessage)}
            disabled={messageCount < 2 || atEnd}
            onClick={() => moveToIndex(currentIndex + 1)}
          >
            <ChevronRightIcon aria-hidden="true" />
          </Button>
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(0, messageCount - 1)}
          step={1}
          value={Math.max(0, currentIndex)}
          disabled={messageCount < 2}
          aria-label={m(graphCopy.playbackPosition)}
          aria-valuetext={positionValueText}
          className="col-span-2 col-start-1 row-start-2 h-8 w-full min-w-0 cursor-pointer accent-primary disabled:cursor-not-allowed @min-[520px]:col-span-1 @min-[520px]:col-start-2 @min-[520px]:row-start-1"
          onChange={(event) => moveToIndex(event.currentTarget.valueAsNumber)}
        />
        <Toggle
          className="col-start-3 row-start-1 justify-self-start"
          size="sm"
          variant="pill"
          pressed={mode === "live"}
          disabled={!online || messageCount === 0}
          onPressedChange={() => goLive()}
        >
          <span aria-hidden="true" className="text-success">
            ●
          </span>
          <span>{m(graphCopy.live)}</span>
        </Toggle>
        <ToggleGroup
          className="col-start-3 row-start-2 @min-[520px]:col-start-4 @min-[520px]:row-start-1"
          aria-label={m(graphCopy.playbackSpeed)}
          value={[String(speed)]}
          onValueChange={changeSpeed}
        >
          {SPEEDS.map((option) => (
            <ToggleGroupItem key={option} value={String(option)}>
              {`${option}x`}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground @min-[880px]:justify-end">
        <span className="tabular-nums">
          {gt`${plural(
            { count: messageCount },
            {
              one: part`${{ count: messageCount }} message`,
              other: part`${{ count: messageCount }} messages`,
            },
          )}`}
        </span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{durationLabel}</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums" data-playback-position>
          {positionLabel}
        </span>
        {online ? null : (
          <span className="text-warning-foreground" data-offline-note>
            {m(graphCopy.offlineShowingTheLastSyncedSnapshot)}
          </span>
        )}
      </div>
      {messageCount === 0 ? (
        <p className="text-xs text-muted-foreground">{m(graphCopy.noMessagesToReplayYet)}</p>
      ) : null}
      {firstSeq !== null && firstSeq > 1 ? (
        <p className="text-xs text-warning-foreground" data-window-notice>
          {gt`Recent messages only, starting from #${{ seq: firstSeq }}`}
        </p>
      ) : null}
      {hasBroadcast ? (
        <p className="text-xs text-muted-foreground" data-broadcast-notice>
          {m(graphCopy.broadcastsExpandToCurrentActiveRoster)}
        </p>
      ) : null}
      {droppedNotice === null ? null : (
        <p className="text-xs text-warning-foreground" data-anchor-notice>
          {gt`Anchored message left the window; moved to #${{ seq: droppedNotice }}`}
        </p>
      )}
      <p className="text-xs text-muted-foreground" data-work-note>
        {m(graphCopy.workMapAndMergeProgressShowTheCurrentSnapshotNotThisFrame)}
      </p>
      <div className="max-h-[min(60vh,34rem)] min-w-0 overflow-y-auto">
        {view === "groups" ? (
          <svg
            viewBox={`0 0 ${groupLayout.width} ${groupLayout.height}`}
            className="block h-auto w-full min-w-0"
            role="group"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
          >
            <title id={titleId}>{m(graphCopy.currentMembersAndWorkGroups)}</title>
            <desc id={descriptionId}>
              {m(graphCopy.workLinksConnectTheCoordinatorToTheMembersOfEachGroup)}
            </desc>
            {renderMarkers(baseId)}
            <g aria-hidden="true">
              {workEdges.map((edge) => {
                const target = groupPlacements.get(edge.to);
                if (target === undefined) return null;
                const active = activeGroupKeys.has(edge.to);
                return (
                  <path
                    key={`${edge.from}:${edge.to}`}
                    data-edge-kind="work"
                    fill="none"
                    d={`M ${groupLayout.coordinator.cx} ${groupLayout.coordinator.cy} H ${target.cx < groupLayout.width / 2 ? 6 : groupLayout.width - 6} V ${target.cy} H ${target.cx}`}
                    strokeLinejoin="round"
                    className={TONE_STROKE[edge.tone]}
                    strokeWidth={TONE_WIDTH[edge.tone] + (active ? 0.5 : 0)}
                    strokeDasharray={TONE_DASH[edge.tone]}
                    opacity={active ? 0.85 : 0.3}
                    strokeLinecap="round"
                  />
                );
              })}
            </g>
            <g aria-hidden="true">
              {groupLayout.sections.map((section, index) => {
                const clipId = `${baseId}-section-${index}`;
                const mask = {
                  x: 12,
                  y: section.titleY - 13,
                  width: groupLayout.width - 24,
                  height: 18,
                };
                const label = truncateTitle(section.title, mask.width - 16);
                return (
                  <g key={section.key}>
                    <clipPath id={clipId}>
                      <rect {...mask} x={mask.x + 4} width={mask.width - 8} />
                    </clipPath>
                    <rect {...mask} rx={5} className="fill-background" />
                    <text
                      clipPath={`url(#${clipId})`}
                      x={roundCoordinate(groupLayout.width / 2)}
                      y={section.titleY}
                      textAnchor="middle"
                      fontSize={12}
                      className="fill-muted-foreground"
                    >
                      {label !== section.title && <title>{section.title}</title>}
                      {label}
                    </text>
                  </g>
                );
              })}
            </g>
            <g>
              {groupLayout.sections.flatMap((section) =>
                section.nodes.map((placement) => {
                  const node = groupNodes.find((entry) => entry.key === placement.key);
                  const member = node?.memberId == null ? undefined : members.get(node.memberId);
                  const label = nodeLabel(placement.key);
                  const selectedHere = selected === placement.key;
                  return (
                    <g
                      key={placement.key}
                      data-node-key={placement.key}
                      role="button"
                      tabIndex={0}
                      aria-label={label}
                      aria-pressed={selectedHere}
                      className="cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-ring"
                      onClick={() => selectNode(placement.key)}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        selectNode(placement.key);
                      }}
                    >
                      {selectedHere ? (
                        <polygon
                          points={hexagonPoints(placement.cx, placement.cy, MEMBER_HEX_RADIUS + 6)}
                          fill="none"
                          className="stroke-foreground"
                          strokeWidth={2}
                        />
                      ) : null}
                      <polygon
                        points={hexagonPoints(placement.cx, placement.cy, MEMBER_HEX_RADIUS)}
                        className={
                          selectedHere
                            ? "fill-background stroke-foreground"
                            : "fill-background stroke-border"
                        }
                        strokeWidth={selectedHere ? 2 : 1}
                      />
                      {member === undefined ? null : (
                        <MemberCrewIcon
                          x={placement.cx - 12}
                          y={placement.cy - 22}
                          size="md"
                          name={member.name}
                          preset={member.preset}
                          {...(isReplayHistory ? {} : { status: member.status })}
                          aria-hidden="true"
                        />
                      )}
                      <text
                        x={roundCoordinate(placement.cx)}
                        y={roundCoordinate(placement.cy + 18)}
                        textAnchor="middle"
                        fontSize={12}
                        className="fill-foreground"
                      >
                        {truncateLabel(label)}
                      </text>
                    </g>
                  );
                }),
              )}
              <g
                data-node-key="coordinator"
                role="button"
                tabIndex={0}
                aria-label={m(identityCopy.coordinator)}
                aria-pressed={selected === "coordinator"}
                className="cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => selectNode("coordinator")}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  selectNode("coordinator");
                }}
              >
                {selected === "coordinator" ? (
                  <polygon
                    points={hexagonPoints(
                      groupLayout.coordinator.cx,
                      groupLayout.coordinator.cy,
                      groupLayout.coordinator.radius + 6,
                    )}
                    fill="none"
                    className="stroke-foreground"
                    strokeWidth={2}
                  />
                ) : null}
                <polygon
                  points={hexagonPoints(
                    groupLayout.coordinator.cx,
                    groupLayout.coordinator.cy,
                    groupLayout.coordinator.radius,
                  )}
                  className={
                    selected === "coordinator"
                      ? "fill-background stroke-foreground"
                      : "fill-background stroke-border"
                  }
                  strokeWidth={selected === "coordinator" ? 2 : 1}
                />
                <CoordinatorCrewIcon
                  x={groupLayout.coordinator.cx - 16}
                  y={groupLayout.coordinator.cy - 34}
                  size="lg"
                  aria-hidden="true"
                />
                <text
                  x={roundCoordinate(groupLayout.coordinator.cx)}
                  y={roundCoordinate(groupLayout.coordinator.cy + 20)}
                  textAnchor="middle"
                  fontSize={13}
                  className="fill-foreground"
                >
                  {m(identityCopy.coordinator)}
                </text>
                <text
                  x={roundCoordinate(groupLayout.coordinator.cx)}
                  y={roundCoordinate(
                    groupLayout.coordinator.cy + 22 + groupLayout.coordinator.radius,
                  )}
                  textAnchor="middle"
                  fontSize={11}
                  className="fill-muted-foreground"
                >
                  {progressLabel}
                </text>
              </g>
            </g>
          </svg>
        ) : (
          <svg
            viewBox={`0 0 ${mentionsLayout.width} ${mentionsLayout.height}`}
            className="block h-auto w-full min-w-0"
            role="group"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
          >
            <title id={titleId}>{m(graphCopy.directedMentionsBetweenMembers)}</title>
            <desc id={descriptionId}>{m(graphCopy.arrowsReplayTheMentionsOfTheCurrentFrame)}</desc>
            {renderMarkers(baseId)}
            <g aria-hidden="true">
              {geometries.map(({ edge, path }) => {
                const active =
                  selected !== null && (edge.from === selected || edge.to === selected);
                const dimmed = selected !== null && !active;
                const opacity = dimmed
                  ? 0.12
                  : edge.tone === "recent"
                    ? 0.95
                    : routeEdges.length > 8
                      ? 0.4
                      : 0.6;
                return (
                  <path
                    key={`${edge.from}>${edge.to}`}
                    data-edge-kind="route"
                    data-edge-from={edge.from}
                    data-edge-to={edge.to}
                    data-edge-active={active}
                    data-edge-tone={edge.tone}
                    d={path}
                    fill="none"
                    className={TONE_STROKE[edge.tone]}
                    strokeWidth={TONE_WIDTH[edge.tone] + (active ? 0.75 : 0)}
                    strokeDasharray={TONE_DASH[edge.tone]}
                    opacity={opacity}
                    strokeLinecap="round"
                    markerEnd={`url(#${baseId}-${edge.tone})`}
                  />
                );
              })}
            </g>
            <g>
              {mentionsLayout.placements.map((placement) => {
                const node = frameNodes.get(placement.key);
                if (node === undefined) return null;
                const member = node.memberId === null ? undefined : members.get(node.memberId);
                const label = nodeLabel(placement.key);
                const selectedHere = selected === placement.key;
                return (
                  <g
                    key={placement.key}
                    data-node-key={placement.key}
                    role="button"
                    tabIndex={0}
                    aria-label={label}
                    aria-pressed={selectedHere}
                    className="cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => selectNode(placement.key)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      selectNode(placement.key);
                    }}
                  >
                    {selectedHere ? (
                      <circle
                        cx={roundCoordinate(placement.cx)}
                        cy={roundCoordinate(placement.cy)}
                        r={placement.radius + 6}
                        fill="none"
                        className="stroke-foreground"
                        strokeWidth={2}
                      />
                    ) : null}
                    <circle
                      cx={roundCoordinate(placement.cx)}
                      cy={roundCoordinate(placement.cy)}
                      r={placement.radius}
                      className={
                        selectedHere
                          ? "fill-background stroke-foreground"
                          : "fill-background stroke-border"
                      }
                      strokeWidth={selectedHere ? 2 : 1}
                    />
                    {placement.key === "coordinator" ? (
                      <>
                        <CoordinatorCrewIcon
                          x={placement.cx - 16}
                          y={placement.cy - 26}
                          size="lg"
                          aria-hidden="true"
                        />
                        <text
                          x={roundCoordinate(placement.cx)}
                          y={roundCoordinate(placement.cy + 16)}
                          textAnchor="middle"
                          fontSize={12}
                          className="fill-foreground"
                        >
                          {m(identityCopy.coordinator)}
                        </text>
                      </>
                    ) : member === undefined ? (
                      <>
                        {placement.key === "user" ? (
                          <UserIcon
                            x={placement.cx - 10}
                            y={placement.cy - 17}
                            width={20}
                            height={20}
                            className="text-muted-foreground"
                            aria-hidden="true"
                          />
                        ) : (
                          <MonitorIcon
                            x={placement.cx - 10}
                            y={placement.cy - 17}
                            width={20}
                            height={20}
                            className="text-muted-foreground"
                            aria-hidden="true"
                          />
                        )}
                        <text
                          x={roundCoordinate(placement.cx)}
                          y={roundCoordinate(placement.cy + 14)}
                          textAnchor="middle"
                          fontSize={11}
                          className="fill-muted-foreground"
                        >
                          {truncateLabel(label)}
                        </text>
                      </>
                    ) : (
                      <>
                        <MemberCrewIcon
                          x={placement.cx - 12}
                          y={placement.cy - 12}
                          size="md"
                          name={member.name}
                          preset={member.preset}
                          {...(isReplayHistory ? {} : { status: member.status })}
                          aria-hidden="true"
                        />
                        <text
                          x={roundCoordinate(placement.cx)}
                          y={roundCoordinate(placement.cy + placement.radius + 14)}
                          textAnchor="middle"
                          fontSize={12}
                          className="fill-foreground"
                        >
                          {truncateLabel(label)}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}
      </div>
      {view === "groups" && memberKeys.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-empty-members>
          {m(graphCopy.noMembersYet)}
        </p>
      ) : null}
      {view === "mentions" && routeEdges.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-empty-mentions>
          {m(graphCopy.noMentionRelationshipsYet)}
        </p>
      ) : null}
      <div>
        <ul
          aria-label={m(graphCopy.graphLegend)}
          className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
        >
          {LEGEND.map(({ tone, label }) => (
            <li key={tone} className="flex items-center gap-1.5">
              <svg
                aria-hidden="true"
                viewBox="0 0 34 8"
                className={`h-2 w-8 ${
                  tone === "done"
                    ? "text-success"
                    : tone === "recent"
                      ? "text-info"
                      : tone === "pending"
                        ? "text-warning"
                        : "text-muted-foreground"
                }`}
              >
                <line
                  x1={1}
                  y1={4}
                  x2={27}
                  y2={4}
                  stroke="currentColor"
                  strokeWidth={TONE_WIDTH[tone]}
                  strokeDasharray={TONE_DASH[tone]}
                  strokeLinecap="round"
                />
                <path d="M27 1 L33 4 L27 7 Z" fill="currentColor" />
              </svg>
              <span>{m(label)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-muted-foreground">{rangeNote}</p>
      </div>
      <ul aria-label={m(graphCopy.graphNodes)} className="grid gap-1">
        {frame.nodes.map((node) => (
          <li key={node.key}>
            <Button
              size="xs"
              variant={selected === node.key ? "secondary" : "ghost"}
              className="w-full justify-start"
              aria-label={nodeLabel(node.key)}
              aria-describedby={`${baseId}-activity-${node.key}`}
              aria-pressed={selected === node.key}
              onClick={() => selectNode(node.key)}
            >
              <span className="truncate">{nodeLabel(node.key)}</span>
              <span id={`${baseId}-activity-${node.key}`} className="text-xs text-muted-foreground">
                {activityLabel(node)}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      {selectedNode === null || selectedMember === null ? null : (
        <section
          aria-label={nodeLabel(selectedNode.key)}
          className="rounded-lg border border-border p-3"
        >
          <h3 className="text-sm font-medium">{nodeLabel(selectedNode.key)}</h3>
          <dl className="mt-2 grid gap-1 text-xs">
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.groups)}</dt>
              <dd>
                {selectedGroups.length === 0 ? (
                  m(graphCopy.none)
                ) : (
                  <>
                    <span>{gt`Done ${{ done: selectedDone }} / ${{ total: selectedGroups.length }}`}</span>
                    <ul>
                      {selectedGroups.map((group) => (
                        <li key={group.id} className="wrap-anywhere">
                          {group.title} · {m(groupLabels[group.status])}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </dd>
            </div>
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.role)}</dt>
              <dd>{selectedMember.preset ?? selectedMember.role}</dd>
            </div>
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.status)}</dt>
              <dd>
                {m(statusCopy[selectedMember.status])}
                {isReplayHistory ? (
                  <span className="text-muted-foreground">
                    {" "}
                    {m(graphCopy.currentStatusNotThisFrame)}
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.workRelationship)}</dt>
              <dd>
                {m(
                  workToneCopy[
                    workEdges.find((edge) => edge.to === selectedNode.key)?.tone ?? "neutral"
                  ],
                )}
              </dd>
            </div>
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.lastSent)}</dt>
              <dd>
                {selectedNode.lastSentSeq === null
                  ? m(graphCopy.none)
                  : gt`#${{ seq: selectedNode.lastSentSeq }}`}
              </dd>
            </div>
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.lastMentioned)}</dt>
              <dd>
                {selectedNode.lastMentionSeq === null
                  ? m(graphCopy.none)
                  : gt`#${{ seq: selectedNode.lastMentionSeq }}`}
              </dd>
            </div>
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.inThisFrame)}</dt>
              <dd>{activityLabel(selectedNode)}</dd>
            </div>
          </dl>
          {routeList}
          {onOpenBoardMember === undefined && onSelectMember === undefined ? null : (
            <div className="mt-2 flex flex-wrap gap-2">
              {onOpenBoardMember === undefined ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onOpenBoardMember(selectedMember.id)}
                >
                  {m(graphCopy.viewMessages)}
                </Button>
              )}
              {onSelectMember === undefined ? null : (
                <Button size="sm" variant="ghost" onClick={() => onSelectMember(selectedMember.id)}>
                  {m(graphCopy.inspectMember)}
                </Button>
              )}
            </div>
          )}
        </section>
      )}
      {selectedNode === null || selectedMember !== null ? null : (
        <section
          aria-label={nodeLabel(selectedNode.key)}
          className="rounded-lg border border-border p-3"
        >
          <h3 className="text-sm font-medium">{nodeLabel(selectedNode.key)}</h3>
          <dl className="mt-2 grid gap-1 text-xs">
            {selectedNode.key === "coordinator" ? (
              <div className="flex flex-wrap gap-1">
                <dt className="text-muted-foreground">{m(graphCopy.workGroups)}</dt>
                <dd>{progressLabel}</dd>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.lastSent)}</dt>
              <dd>
                {selectedNode.lastSentSeq === null
                  ? m(graphCopy.none)
                  : gt`#${{ seq: selectedNode.lastSentSeq }}`}
              </dd>
            </div>
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.lastMentioned)}</dt>
              <dd>
                {selectedNode.lastMentionSeq === null
                  ? m(graphCopy.none)
                  : gt`#${{ seq: selectedNode.lastMentionSeq }}`}
              </dd>
            </div>
            <div className="flex flex-wrap gap-1">
              <dt className="text-muted-foreground">{m(graphCopy.inThisFrame)}</dt>
              <dd>{activityLabel(selectedNode)}</dd>
            </div>
          </dl>
          {routeList}
        </section>
      )}
      <p aria-live="polite" className="sr-only" data-announcement>
        {droppedNotice === null
          ? announcement
          : gt`Anchored message left the window; moved to #${{ seq: droppedNotice }}`}
      </p>
    </div>
  );
}
