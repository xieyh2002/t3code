import type { SwarmGroup, SwarmMember, SwarmMessage, SwarmSnapshot } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export type MemberId = SwarmMember["id"];
export type NodeKey = "coordinator" | "user" | "system" | `member:${MemberId}`;

export interface HiveNode {
  readonly key: NodeKey;
  readonly memberId: MemberId | null;
  readonly groupIds: readonly string[];
  readonly order: number;
}

export interface GraphEdge {
  readonly from: NodeKey;
  readonly to: NodeKey;
  readonly kind: "route" | "work";
  readonly tone: "recent" | "done" | "pending" | "neutral";
  readonly seq: number | null;
  readonly count: number;
}

export interface GraphFrame {
  readonly messageCount: number;
  readonly durationSeconds: number;
  readonly firstSeq: number | null;
  readonly lastSeq: number | null;
  readonly cursorSeq: number | null;
  readonly nodes: readonly (HiveNode & {
    readonly lastSentSeq: number | null;
    readonly lastMentionSeq: number | null;
    readonly activity: "sent" | "mentioned" | "quiet";
  })[];
  readonly edges: readonly GraphEdge[];
}

function memberKey(member: SwarmMember): NodeKey {
  return `member:${member.id}` as NodeKey;
}

function currentMemberList(snapshot: SwarmSnapshot): readonly SwarmMember[] {
  return snapshot.members.filter((member) => member.swarmId === snapshot.swarm.id);
}

function memberDone(member: SwarmMember, groups: readonly SwarmGroup[]): boolean {
  return (
    member.mergedAt != null ||
    groups.some((group) => group.owner === member.name && group.status === "done")
  );
}

export function buildHiveNodes(snapshot: SwarmSnapshot): readonly HiveNode[] {
  const members = currentMemberList(snapshot);
  const membersByName = new Map<string, SwarmMember>();
  for (const member of members) {
    if (!membersByName.has(member.name)) membersByName.set(member.name, member);
  }

  const placed = new Map<MemberId, { readonly member: SwarmMember; readonly groupIds: string[] }>();
  const orderedIds: MemberId[] = [];
  for (const group of snapshot.overview.groups) {
    if (group.owner === null || group.owner === "") continue;
    const member = membersByName.get(group.owner);
    if (member === undefined) continue;
    const existing = placed.get(member.id);
    if (existing === undefined) {
      placed.set(member.id, { member, groupIds: [group.id] });
      orderedIds.push(member.id);
    } else {
      existing.groupIds.push(group.id);
    }
  }
  for (const member of members) {
    if (placed.has(member.id)) continue;
    placed.set(member.id, { member, groupIds: [] });
    orderedIds.push(member.id);
  }

  const nodes: HiveNode[] = [{ key: "coordinator", memberId: null, groupIds: [], order: 0 }];
  for (const id of orderedIds) {
    const entry = placed.get(id);
    if (entry === undefined) continue;
    nodes.push({
      key: memberKey(entry.member),
      memberId: entry.member.id,
      groupIds: entry.groupIds,
      order: nodes.length,
    });
  }
  return nodes;
}

interface RouteAccumulator {
  readonly from: NodeKey;
  readonly to: NodeKey;
  count: number;
  seq: number;
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

export function deriveGraphFrame(snapshot: SwarmSnapshot, cursorSeq: number | null): GraphFrame {
  const members = currentMemberList(snapshot);
  const membersById = new Map<MemberId, SwarmMember>();
  const membersByKey = new Map<NodeKey, SwarmMember>();
  const membersByName = new Map<string, SwarmMember>();
  for (const member of members) {
    const key = memberKey(member);
    if (!membersById.has(member.id)) membersById.set(member.id, member);
    if (!membersByKey.has(key)) membersByKey.set(key, member);
    if (!membersByName.has(member.name)) membersByName.set(member.name, member);
  }
  const groups = snapshot.overview.groups;

  const seenIds = new Set<string>();
  const seenSeqs = new Set<number>();
  const window: SwarmMessage[] = [];
  for (const message of snapshot.messages
    .filter((entry) => entry.swarmId === snapshot.swarm.id)
    .toSorted((left, right) => left.seq - right.seq)) {
    if (seenIds.has(message.id) || seenSeqs.has(message.seq)) continue;
    seenIds.add(message.id);
    seenSeqs.add(message.seq);
    window.push(message);
  }

  const messageCount = window.length;
  const first = window[0];
  const last = window[messageCount - 1];
  const firstSeq = first?.seq ?? null;
  const lastSeq = last?.seq ?? null;
  const durationSeconds =
    messageCount < 2 || first === undefined || last === undefined
      ? 0
      : Math.max(
          0,
          Math.floor(
            (DateTime.toEpochMillis(last.createdAt) - DateTime.toEpochMillis(first.createdAt)) /
              1000,
          ),
        );

  let resolvedCursorSeq: number | null = null;
  let prefixLength = 0;
  if (firstSeq !== null && lastSeq !== null) {
    const target = cursorSeq === null ? lastSeq : Math.min(Math.max(cursorSeq, firstSeq), lastSeq);
    for (let index = messageCount - 1; index >= 0; index -= 1) {
      const message = window[index];
      if (message !== undefined && message.seq <= target) {
        resolvedCursorSeq = message.seq;
        prefixLength = index + 1;
        break;
      }
    }
  }

  const lastSentSeq = new Map<NodeKey, number>();
  const lastMentionSeq = new Map<NodeKey, number>();
  const routeParticipants = new Set<NodeKey>();
  const routes = new Map<string, RouteAccumulator>();

  const resolveSender = (message: SwarmMessage): NodeKey | null => {
    if (message.memberId !== null) {
      const member = membersById.get(message.memberId);
      return member === undefined ? null : memberKey(member);
    }
    if (message.sender === "user") return "user";
    if (message.sender === "system") return "system";
    if (message.sender === "coordinator" || message.sender.startsWith("coordinator-")) {
      return "coordinator";
    }
    const member = membersByName.get(message.sender);
    return member === undefined ? null : memberKey(member);
  };

  const resolveTargets = (message: SwarmMessage): readonly NodeKey[] => {
    const targets = new Set<NodeKey>();
    for (const mention of message.mentions) {
      if (mention === "coordinator") {
        targets.add("coordinator");
        continue;
      }
      if (mention === "all") {
        targets.add("coordinator");
        for (const member of members) {
          if (member.status !== "killed") targets.add(memberKey(member));
        }
        continue;
      }
      const member = membersByName.get(mention);
      if (member !== undefined) targets.add(memberKey(member));
    }
    return [...targets];
  };

  const bump = (map: Map<NodeKey, number>, key: NodeKey, seq: number) => {
    const previous = map.get(key);
    if (previous === undefined || seq > previous) map.set(key, seq);
  };

  for (let index = 0; index < prefixLength; index += 1) {
    const message = window[index];
    if (message === undefined) continue;
    const from = resolveSender(message);
    if (from !== null) bump(lastSentSeq, from, message.seq);
    for (const to of resolveTargets(message)) {
      if (to === from) continue;
      bump(lastMentionSeq, to, message.seq);
      if (from === null) continue;
      routeParticipants.add(from);
      routeParticipants.add(to);
      const key = `${from}\u0000${to}`;
      const existing = routes.get(key);
      if (existing === undefined) {
        routes.set(key, { from, to, count: 1, seq: message.seq });
      } else {
        existing.count += 1;
        if (message.seq > existing.seq) existing.seq = message.seq;
      }
    }
  }

  const decorate = (node: HiveNode): GraphFrame["nodes"][number] => {
    const sent = lastSentSeq.get(node.key) ?? null;
    const mentioned = lastMentionSeq.get(node.key) ?? null;
    return {
      ...node,
      lastSentSeq: sent,
      lastMentionSeq: mentioned,
      activity:
        resolvedCursorSeq !== null && sent === resolvedCursorSeq
          ? "sent"
          : resolvedCursorSeq !== null && mentioned === resolvedCursorSeq
            ? "mentioned"
            : "quiet",
    };
  };

  const hiveNodes = buildHiveNodes(snapshot);
  const nodes: GraphFrame["nodes"][number][] = hiveNodes.map(decorate);
  for (const key of ["user", "system"] as const) {
    if (!routeParticipants.has(key)) continue;
    nodes.push(decorate({ key, memberId: null, groupIds: [], order: nodes.length }));
  }

  const workEdges: GraphEdge[] = [];
  for (const node of hiveNodes) {
    if (node.memberId === null) continue;
    const member = membersById.get(node.memberId);
    if (member === undefined) continue;
    workEdges.push({
      from: "coordinator",
      to: node.key,
      kind: "work",
      tone: memberDone(member, groups)
        ? "done"
        : member.mergeStartedAt != null ||
            member.status === "working" ||
            member.status === "pending"
          ? "pending"
          : "neutral",
      seq: null,
      count: Math.max(1, node.groupIds.length),
    });
  }

  const relatedMember = (route: RouteAccumulator): SwarmMember | null => {
    const direct = membersByKey.get(route.to);
    if (direct !== undefined) return direct;
    return route.to === "coordinator" ? (membersByKey.get(route.from) ?? null) : null;
  };

  const routeEdges = [...routes.values()]
    .toSorted(
      (left, right) =>
        left.seq - right.seq ||
        compareText(left.from, right.from) ||
        compareText(left.to, right.to),
    )
    .map((route): GraphEdge => {
      const pending = (lastSentSeq.get(route.to) ?? Number.NEGATIVE_INFINITY) <= route.seq;
      const related = relatedMember(route);
      return {
        from: route.from,
        to: route.to,
        kind: "route",
        tone:
          route.seq === resolvedCursorSeq
            ? "recent"
            : pending
              ? "pending"
              : related !== null && memberDone(related, groups)
                ? "done"
                : "neutral",
        seq: route.seq,
        count: route.count,
      };
    });

  return {
    messageCount,
    durationSeconds,
    firstSeq,
    lastSeq,
    cursorSeq: resolvedCursorSeq,
    nodes,
    edges: [...workEdges, ...routeEdges],
  };
}
