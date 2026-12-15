import {
  ProjectId,
  ProviderInstanceId,
  SwarmId,
  SwarmMemberId,
  SwarmMessageId,
  ThreadId,
  type SwarmGroup,
  type SwarmMember,
  type SwarmMemberStatus,
  type SwarmMention,
  type SwarmMessage,
  type SwarmMessageKind,
  type SwarmSnapshot,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { buildHiveNodes, deriveGraphFrame, type GraphEdge, type GraphFrame } from "./graphLayout";

const swarmId = SwarmId.make("swarm-layout");
const baseMillis = Date.UTC(2026, 0, 1);
const at = (seconds: number) =>
  DateTime.makeUnsafe(new Date(baseMillis + seconds * 1000).toISOString());

function makeMember(
  id: string,
  name: string,
  options: {
    readonly status?: SwarmMemberStatus;
    readonly swarmId?: string;
    readonly mergedAt?: number | null;
    readonly mergeStartedAt?: number | null;
  } = {},
): SwarmMember {
  return {
    id: SwarmMemberId.make(id),
    swarmId: SwarmId.make(options.swarmId ?? swarmId),
    name,
    preset: null,
    role: "implementation",
    providerInstanceId: ProviderInstanceId.make("codex"),
    model: "gpt-6.2-sol",
    options: [],
    workspace: "worktree",
    worktreePath: null,
    childThreadId: null,
    status: options.status ?? "working",
    createdBy: "user",
    turnsUsed: 0,
    lastActiveAt: null,
    mergedAt: options.mergedAt == null ? null : at(options.mergedAt),
    mergeStartedAt: options.mergeStartedAt == null ? null : at(options.mergeStartedAt),
  };
}

function makeMessage(
  seq: number,
  options: {
    readonly id?: string;
    readonly sender?: string;
    readonly memberId?: string | null;
    readonly mentions?: readonly SwarmMention[];
    readonly at?: number;
    readonly swarmId?: string;
    readonly kind?: SwarmMessageKind;
  } = {},
): SwarmMessage {
  return {
    id: SwarmMessageId.make(options.id ?? `message-${seq}`),
    swarmId: SwarmId.make(options.swarmId ?? swarmId),
    seq,
    sender: options.sender ?? "user",
    memberId: options.memberId == null ? null : SwarmMemberId.make(options.memberId),
    mentions: [...(options.mentions ?? [])],
    body: `Message ${seq}`,
    kind: options.kind ?? "chat",
    autoMirrored: false,
    createdAt: at(options.at ?? 0),
  };
}

function makeGroup(
  id: string,
  owner: string | null,
  status: SwarmGroup["status"] = "todo",
): SwarmGroup {
  return { id, title: id.toUpperCase(), owner, status };
}

function makeSnapshot(options: {
  readonly members?: readonly SwarmMember[];
  readonly messages?: readonly SwarmMessage[];
  readonly groups?: readonly SwarmGroup[];
  readonly nextSeq?: number;
}): SwarmSnapshot {
  const time = at(0);
  return {
    swarm: {
      id: swarmId,
      parentThreadId: ThreadId.make("thread-parent"),
      projectId: ProjectId.make("project-1"),
      title: "Layout",
      status: "active",
      budget: { maxTurns: 40, pairPingPong: 3, maxMembers: 12 },
      totalTurnsUsed: 0,
      haltedReason: null,
      createdAt: time,
      updatedAt: time,
    },
    overview: {
      revision: 1,
      goalMarkdown: "",
      groups: [...(options.groups ?? [])],
      timeline: [],
      updatedAt: time,
    },
    members: [...(options.members ?? [])],
    messages: [...(options.messages ?? [])],
    nextSeq: options.nextSeq ?? 1,
  };
}

const memberKey = (id: string) => `member:${id}`;
const node = (frame: GraphFrame, key: string) => frame.nodes.find((entry) => entry.key === key);

function edge(
  frame: GraphFrame,
  from: string,
  to: string,
  kind: GraphEdge["kind"] = "route",
): GraphEdge | undefined {
  return frame.edges.find((entry) => entry.from === from && entry.to === to && entry.kind === kind);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

const memberA = makeMember("member-a", "a");
const memberB = makeMember("member-b", "b");

describe("deriveGraphFrame", () => {
  const acceptance = makeSnapshot({
    members: [memberA, memberB],
    // Out of order on purpose: the algorithm orders by seq, not wall clock.
    messages: [
      makeMessage(44, { sender: "system", at: 7 }),
      makeMessage(41, { sender: "coordinator", at: 0, mentions: ["a", "b"] }),
      makeMessage(43, { sender: "a", memberId: "member-a", at: 2, mentions: ["coordinator"] }),
    ],
    nextSeq: 45,
  });

  it("matches the §7.3 acceptance sample at live, start, gap, and next-step cursors", () => {
    const live = deriveGraphFrame(acceptance, null);
    expect(live).toMatchObject({
      messageCount: 3,
      durationSeconds: 7,
      firstSeq: 41,
      lastSeq: 44,
      cursorSeq: 44,
    });
    expect(live.edges.some((entry) => entry.kind === "route" && entry.tone === "recent")).toBe(
      false,
    );
    expect(edge(live, "coordinator", "member:member-a")).toMatchObject({
      seq: 41,
      count: 1,
      tone: "neutral",
    });
    expect(edge(live, "member:member-a", "coordinator")).toMatchObject({
      seq: 43,
      count: 1,
      tone: "pending",
    });
    expect(edge(live, "coordinator", "member:member-b")).toMatchObject({
      seq: 41,
      count: 1,
      tone: "pending",
    });
    expect(node(live, "system")).toBeUndefined();
    expect(live.nodes.every((entry) => entry.activity === "quiet")).toBe(true);
    expect(node(live, "user")).toBeUndefined();

    const start = deriveGraphFrame(acceptance, 41);
    expect(start).toMatchObject({
      messageCount: 3,
      durationSeconds: 7,
      firstSeq: 41,
      lastSeq: 44,
      cursorSeq: 41,
    });
    expect(
      start.edges
        .filter((entry) => entry.kind === "route" && entry.tone === "recent")
        .map((entry) => `${entry.from}->${entry.to}`)
        .toSorted(),
    ).toEqual(["coordinator->member:member-a", "coordinator->member:member-b"]);
    expect(start.edges.some((entry) => entry.from === memberKey("member-a"))).toBe(false);
    expect(node(start, "member:member-a")).toMatchObject({
      lastSentSeq: null,
      lastMentionSeq: 41,
      activity: "mentioned",
    });
    expect(node(start, "coordinator")?.activity).toBe("sent");
    expect(node(start, "member:member-b")?.activity).toBe("mentioned");
    expect(node(start, "user")).toBeUndefined();
    expect(node(start, "system")).toBeUndefined();

    const gap = deriveGraphFrame(acceptance, 42);
    expect(gap).toEqual(start);

    const next = deriveGraphFrame(acceptance, 43);
    expect(edge(next, "member:member-a", "coordinator")).toMatchObject({
      seq: 43,
      tone: "recent",
    });
    expect(edge(next, "coordinator", "member:member-a")).toMatchObject({ tone: "neutral" });
    expect(edge(next, "coordinator", "member:member-b")).toMatchObject({ tone: "pending" });
    expect(node(next, "member:member-a")).toMatchObject({
      lastSentSeq: 43,
      lastMentionSeq: 41,
      activity: "sent",
    });
    expect(node(next, "coordinator")?.activity).toBe("mentioned");
    expect(node(next, "member:member-b")?.activity).toBe("quiet");
    expect(node(next, "system")).toBeUndefined();
  });

  it("clears the pending route when the coordinator speaks at #45", () => {
    const frame = deriveGraphFrame(
      {
        ...acceptance,
        messages: [...acceptance.messages, makeMessage(45, { sender: "coordinator", at: 8 })],
        nextSeq: 46,
      },
      45,
    );
    expect(edge(frame, "member:member-a", "coordinator")?.tone).toBe("neutral");
    expect(node(frame, "coordinator")).toMatchObject({
      lastSentSeq: 45,
      lastMentionSeq: 43,
      activity: "sent",
    });
    expect(node(frame, "member:member-a")?.activity).toBe("quiet");
    expect(node(frame, "member:member-b")?.activity).toBe("quiet");
  });

  it("clamps a cursor to the window edges", () => {
    expect(deriveGraphFrame(acceptance, 0).cursorSeq).toBe(41);
    expect(deriveGraphFrame(acceptance, 99).cursorSeq).toBe(44);
  });

  it("expands all to live non-killed members and the coordinator without the sender", () => {
    const broadcast = makeSnapshot({
      members: [
        makeMember("m-a", "a"),
        makeMember("m-b", "b", { status: "killed" }),
        makeMember("m-c", "c", { status: "waiting" }),
        makeMember("m-x", "x", { swarmId: "swarm-other" }),
      ],
      messages: [
        makeMessage(1, { sender: "a", memberId: "m-a", mentions: ["all"] }),
        makeMessage(2, { sender: "coordinator", mentions: ["all"], at: 1 }),
        makeMessage(3, { sender: "b", memberId: "m-b", mentions: ["all"], at: 2 }),
      ],
    });

    const fromMember = deriveGraphFrame(broadcast, 1);
    expect(
      fromMember.edges
        .filter((entry) => entry.kind === "route" && entry.from === memberKey("m-a"))
        .map((entry) => entry.to)
        .toSorted(),
    ).toEqual(["coordinator", "member:m-c"]);
    expect(node(fromMember, "member:m-c")?.lastMentionSeq).toBe(1);
    expect(node(fromMember, "member:m-b")?.lastMentionSeq).toBeNull();
    expect(node(fromMember, "system")).toBeUndefined();

    const fromCoordinator = deriveGraphFrame(broadcast, 2);
    expect(
      fromCoordinator.edges
        .filter((entry) => entry.kind === "route" && entry.from === "coordinator")
        .map((entry) => entry.to)
        .toSorted(),
    ).toEqual(["member:m-a", "member:m-c"]);
    expect(node(fromCoordinator, "user")).toBeUndefined();

    const fromKilled = deriveGraphFrame(broadcast, 3);
    expect(
      fromKilled.edges
        .filter((entry) => entry.kind === "route" && entry.from === memberKey("m-b"))
        .map((entry) => entry.to)
        .toSorted(),
    ).toEqual(["coordinator", "member:m-a", "member:m-c"]);
    expect(node(fromKilled, "member:m-c")?.activity).toBe("mentioned");
  });

  it("keeps explicit mentions to killed members and prefers memberId over a shared name", () => {
    const disambiguation = makeSnapshot({
      members: [
        makeMember("m-a", "a"),
        makeMember("m-b", "b", { status: "killed" }),
        makeMember("m-sys", "system"),
      ],
      messages: [
        makeMessage(1, { sender: "a", memberId: "m-a", mentions: ["b"], at: 0 }),
        makeMessage(2, { sender: "system", at: 1 }),
        makeMessage(3, { sender: "system", memberId: "m-sys", mentions: ["coordinator"], at: 2 }),
        makeMessage(4, { sender: "a", memberId: "m-a", mentions: ["system"], at: 3 }),
        makeMessage(5, { sender: "a", memberId: "m-ghost", mentions: ["coordinator"], at: 4 }),
      ],
    });

    const frame = deriveGraphFrame(disambiguation, 4);
    expect(edge(frame, "member:m-a", "member:m-b")).toMatchObject({
      seq: 1,
      count: 1,
      tone: "pending",
    });
    expect(node(frame, "member:m-b")).toMatchObject({
      lastSentSeq: null,
      lastMentionSeq: 1,
      activity: "quiet",
    });
    expect(edge(frame, "member:m-a", "member:m-sys")).toMatchObject({
      seq: 4,
      tone: "recent",
    });
    expect(edge(frame, "member:m-a", "system")).toBeUndefined();
    expect(node(frame, "system")).toBeUndefined();
    expect(node(frame, "member:m-sys")).toMatchObject({
      lastSentSeq: 3,
      lastMentionSeq: 4,
      activity: "mentioned",
    });

    const ghost = deriveGraphFrame(disambiguation, null);
    expect(ghost.messageCount).toBe(5);
    expect(ghost.cursorSeq).toBe(5);
    expect(ghost.edges.some((entry) => entry.seq === 5)).toBe(false);
    expect(node(ghost, "member:m-a")?.lastSentSeq).toBe(4);
    expect(node(ghost, "coordinator")?.lastMentionSeq).toBe(5);
  });

  it("classifies work connections as done, pending, then neutral", () => {
    const work = makeSnapshot({
      members: [
        makeMember("m-merged", "merged", { status: "working", mergedAt: 5 }),
        makeMember("m-groupdone", "groupdone", { status: "waiting" }),
        makeMember("m-working", "working"),
        makeMember("m-pending", "pending", { status: "pending" }),
        makeMember("m-merging", "merging", { status: "waiting", mergeStartedAt: 5 }),
        makeMember("m-idle", "idle", { status: "waiting" }),
      ],
      groups: [makeGroup("g-done", "groupdone", "done"), makeGroup("g-todo", "groupdone", "todo")],
    });

    const frame = deriveGraphFrame(work, null);
    const workTone = (key: string) => edge(frame, "coordinator", key, "work");
    expect(workTone("member:m-merged")).toMatchObject({ tone: "done", seq: null, count: 1 });
    expect(workTone("member:m-groupdone")).toMatchObject({ tone: "done", count: 2 });
    expect(workTone("member:m-working")).toMatchObject({ tone: "pending", count: 1 });
    expect(workTone("member:m-pending")).toMatchObject({ tone: "pending", count: 1 });
    expect(workTone("member:m-merging")).toMatchObject({ tone: "pending", count: 1 });
    expect(workTone("member:m-idle")).toMatchObject({ tone: "neutral", count: 1 });
    expect(frame.edges.filter((entry) => entry.kind === "work")).toHaveLength(6);
  });

  it("orders by seq regardless of wall clock and floors the duration at zero", () => {
    const timing = makeSnapshot({
      members: [memberA, memberB],
      messages: [
        makeMessage(3, { sender: "a", memberId: "member-a", at: 2, mentions: ["b"] }),
        makeMessage(1, { sender: "a", memberId: "member-a", at: 7, mentions: ["b"] }),
        makeMessage(2, { sender: "b", memberId: "member-b", at: 7, mentions: ["a"] }),
      ],
    });
    const frame = deriveGraphFrame(timing, null);
    expect([frame.firstSeq, frame.lastSeq, frame.cursorSeq]).toEqual([1, 3, 3]);
    expect(frame.durationSeconds).toBe(0);

    const floored = makeSnapshot({
      messages: [makeMessage(1, { at: 0 }), makeMessage(2, { at: 2.9 })],
    });
    expect(deriveGraphFrame(floored, null).durationSeconds).toBe(2);

    const single = makeSnapshot({ messages: [makeMessage(1, { at: 10 })] });
    expect(deriveGraphFrame(single, null).durationSeconds).toBe(0);
  });

  it("returns null sequence pointers for an empty window", () => {
    const empty = deriveGraphFrame(makeSnapshot({}), 12);
    expect(empty).toMatchObject({
      messageCount: 0,
      durationSeconds: 0,
      firstSeq: null,
      lastSeq: null,
      cursorSeq: null,
    });
    expect(empty.nodes.map((entry) => entry.key)).toEqual(["coordinator"]);
    expect(empty.edges).toEqual([]);
  });

  it("handles a 500-message window and defends against duplicates and foreign swarms", () => {
    const messages = Array.from({ length: 500 }, (_, index) =>
      makeMessage(index + 6, { at: index }),
    );
    const windowed = deriveGraphFrame(makeSnapshot({ messages, nextSeq: 900 }), null);
    expect([
      windowed.messageCount,
      windowed.firstSeq,
      windowed.lastSeq,
      windowed.cursorSeq,
    ]).toEqual([500, 6, 505, 505]);
    expect(deriveGraphFrame(makeSnapshot({ messages }), 1).cursorSeq).toBe(6);

    const messy = makeSnapshot({
      messages: [
        makeMessage(2, { at: 1 }),
        makeMessage(1, { at: 2 }),
        makeMessage(1, { id: "duplicate-seq", at: 5 }),
        makeMessage(3, { id: "message-2", at: 0 }),
        makeMessage(4, { swarmId: "swarm-other", at: 0 }),
      ],
      members: [],
      nextSeq: 999,
    });
    const frame = deriveGraphFrame(messy, null);
    expect(frame.messageCount).toBe(2);
    expect([frame.firstSeq, frame.lastSeq, frame.cursorSeq]).toEqual([1, 2, 2]);
    expect(frame.edges).toEqual([]);
  });

  it("counts bidirectional routes independently", () => {
    const bidirectional = makeSnapshot({
      members: [memberA, memberB],
      messages: [
        makeMessage(1, { sender: "a", memberId: "member-a", mentions: ["b"] }),
        makeMessage(2, { sender: "b", memberId: "member-b", mentions: ["a"], at: 1 }),
        makeMessage(3, { sender: "a", memberId: "member-a", mentions: ["b"], at: 2 }),
      ],
    });
    const frame = deriveGraphFrame(bidirectional, 3);
    expect(edge(frame, "member:member-a", "member:member-b")).toMatchObject({
      count: 2,
      seq: 3,
      tone: "recent",
    });
    expect(edge(frame, "member:member-b", "member:member-a")).toMatchObject({
      count: 1,
      seq: 2,
      tone: "neutral",
    });
  });

  it("does not mutate a deeply frozen snapshot and stays deterministic", () => {
    const snapshot = deepFreeze(
      makeSnapshot({
        members: [memberA, memberB],
        groups: [makeGroup("g-1", "a", "done"), makeGroup("g-2", "b")],
        messages: [
          makeMessage(1, { sender: "coordinator", mentions: ["a"], at: 0 }),
          makeMessage(2, { sender: "a", memberId: "member-a", mentions: ["b"], at: 1 }),
          makeMessage(3, { sender: "system", at: 2 }),
        ],
      }),
    );

    const frame = deriveGraphFrame(snapshot, 2);
    expect(deriveGraphFrame(snapshot, 2)).toEqual(frame);
    expect(buildHiveNodes(snapshot)).toEqual(buildHiveNodes(snapshot));
    expect(snapshot.messages.map((entry) => entry.seq)).toEqual([1, 2, 3]);
    expect(snapshot.overview.groups.map((entry) => entry.id)).toEqual(["g-1", "g-2"]);
  });
});

describe("buildHiveNodes", () => {
  it("places members by first owned group, keeps every owned group id, and appends the rest", () => {
    const hive = makeSnapshot({
      members: [
        makeMember("m-a", "a"),
        makeMember("m-b", "b"),
        makeMember("m-c", "c", { status: "waiting" }),
        makeMember("m-d", "d", { status: "killed" }),
        makeMember("m-x", "x", { swarmId: "swarm-other" }),
      ],
      groups: [
        makeGroup("g-1", "a"),
        makeGroup("g-2", null),
        makeGroup("g-3", "c"),
        makeGroup("g-4", "a"),
        makeGroup("g-5", "ghost"),
        makeGroup("g-6", ""),
        makeGroup("g-7", "b"),
      ],
    });

    const nodes = buildHiveNodes(hive);
    expect(nodes).toEqual([
      { key: "coordinator", memberId: null, groupIds: [], order: 0 },
      { key: "member:m-a", memberId: "m-a", groupIds: ["g-1", "g-4"], order: 1 },
      { key: "member:m-c", memberId: "m-c", groupIds: ["g-3"], order: 2 },
      { key: "member:m-b", memberId: "m-b", groupIds: ["g-7"], order: 3 },
      { key: "member:m-d", memberId: "m-d", groupIds: [], order: 4 },
    ]);
    expect(nodes.some((entry) => entry.key === "user" || entry.key === "system")).toBe(false);
  });

  it("adds user and system as peripheral frame nodes only when they participate in a route", () => {
    const hive = makeSnapshot({
      members: [memberA],
      groups: [makeGroup("g-1", "a")],
    });
    const idle = deriveGraphFrame(hive, null);
    expect(idle.nodes.map((entry) => entry.key)).toEqual(["coordinator", "member:member-a"]);

    const active = deriveGraphFrame(
      { ...hive, messages: [makeMessage(1, { sender: "user", mentions: ["a"], at: 0 })] },
      null,
    );
    expect(active.nodes.map((entry) => entry.key)).toEqual([
      "coordinator",
      "member:member-a",
      "user",
    ]);
    expect(node(active, "user")).toMatchObject({
      memberId: null,
      groupIds: [],
      order: 2,
      lastSentSeq: 1,
      activity: "sent",
    });
  });
});
