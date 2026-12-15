import {
  SwarmFailure,
  ProjectId,
  ThreadId,
  type Swarm,
  type SwarmGroup,
  type SwarmHaltReason,
  SwarmId,
  type SwarmMember,
  SwarmMemberId,
  type SwarmMemberStatus,
  type SwarmMessage,
  type SwarmMessageKind,
  SwarmMessageId,
  type SwarmMention,
  type SwarmOverview,
  type SwarmStatus,
  SwarmTimelineEntry,
  type SwarmWorkspaceMode,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";

export type SwarmPatch = {
  readonly swarmId: SwarmId;
  readonly title?: string;
  readonly status?: SwarmStatus;
  readonly totalTurnsUsed?: number;
  readonly coordinatorCursorSeq?: number;
  readonly haltedReason?: SwarmHaltReason | null;
  readonly updatedAt?: DateTime.Utc;
};

export type SwarmMemberPatch = {
  readonly memberId: SwarmMemberId;
  readonly status?: SwarmMemberStatus;
  readonly turnsUsed?: number;
  readonly incrementTurns?: boolean;
  readonly boardCursorSeq?: number;
  readonly lastDeliveredSeq?: number;
  readonly lastActiveAt?: DateTime.Utc | null;
  readonly childThreadId?: ThreadId | null;
  readonly providerInstanceId?: SwarmMember["providerInstanceId"];
  readonly model?: string;
  readonly options?: ReadonlyArray<SwarmMember["options"][number]>;
  readonly baseRef?: string | null;
  readonly forkedFrom?: string | null;
  readonly mergeStartedAt?: DateTime.Utc | null;
  readonly mergedAt?: DateTime.Utc | null;
};

export interface SwarmAppendMessageInput {
  readonly swarmId: SwarmId;
  readonly sender: string;
  readonly memberId: SwarmMemberId | null;
  readonly mentions: ReadonlyArray<SwarmMention>;
  readonly body: string;
  readonly kind: SwarmMessageKind;
  readonly autoMirrored: boolean;
}

export interface SwarmOverviewPatch {
  readonly swarmId: SwarmId;
  readonly goalMarkdown?: string;
  readonly groups?: ReadonlyArray<SwarmGroup>;
  readonly timeline?: ReadonlyArray<SwarmTimelineEntry>;
}

interface SwarmRow {
  readonly swarmId: string;
  readonly parentThreadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly status: string;
  readonly maxTurns: number;
  readonly pairPingPong: number;
  readonly maxMembers: number;
  readonly totalTurnsUsed: number;
  readonly haltedReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface MemberRow {
  readonly memberId: string;
  readonly swarmId: string;
  readonly name: string;
  readonly preset: string | null;
  readonly role: string;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly optionsJson: string;
  readonly workspaceMode: string;
  readonly worktreePath: string | null;
  readonly childThreadId: string | null;
  readonly status: string;
  readonly createdBy: string;
  readonly turnsUsed: number;
  readonly lastActiveAt: string | null;
  readonly baseRef: string | null;
  readonly forkedFrom: string | null;
  readonly mergeStartedAt: string | null;
  readonly mergedAt: string | null;
}

interface MessageRow {
  readonly messageId: string;
  readonly swarmId: string;
  readonly seq: number;
  readonly sender: string;
  readonly memberId: string | null;
  readonly mentionsJson: string;
  readonly body: string;
  readonly kind: string;
  readonly autoMirrored: number;
  readonly createdAt: string;
}

interface OverviewRow {
  readonly revision: number;
  readonly goalMarkdown: string;
  readonly groupsJson: string;
  readonly timelineJson: string;
  readonly updatedAt: string;
}

const iso = (value: DateTime.Utc): string => DateTime.formatIso(value);

const fromIso = (value: string): DateTime.Utc => DateTime.makeUnsafe(value);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const jsonText = (value: unknown): string => encodeJson(value) as string;

const encodeTimelineJson = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(SwarmTimelineEntry)),
);
const decodeTimelineJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(SwarmTimelineEntry)),
);

const parseJson = <A>(text: string, fallback: A): A => {
  try {
    const value: unknown = JSON.parse(text);
    return value === null ? fallback : (value as A);
  } catch {
    return fallback;
  }
};

const toSwarm = (row: SwarmRow): Swarm => ({
  id: SwarmId.make(row.swarmId),
  parentThreadId: ThreadId.make(row.parentThreadId),
  projectId: ProjectId.make(row.projectId),
  title: row.title,
  status: row.status as SwarmStatus,
  budget: {
    maxTurns: row.maxTurns,
    pairPingPong: row.pairPingPong,
    maxMembers: row.maxMembers,
  },
  totalTurnsUsed: row.totalTurnsUsed,
  haltedReason: row.haltedReason as SwarmHaltReason | null,
  createdAt: fromIso(row.createdAt),
  updatedAt: fromIso(row.updatedAt),
});

const toMember = (row: MemberRow): SwarmMember => ({
  id: SwarmMemberId.make(row.memberId),
  swarmId: SwarmId.make(row.swarmId),
  name: row.name,
  preset: row.preset as SwarmMember["preset"],
  role: row.role as SwarmMember["role"],
  providerInstanceId: row.providerInstanceId as SwarmMember["providerInstanceId"],
  model: row.model,
  options: parseJson(row.optionsJson, []),
  workspace: row.workspaceMode as SwarmWorkspaceMode,
  worktreePath: row.worktreePath,
  childThreadId: row.childThreadId === null ? null : ThreadId.make(row.childThreadId),
  status: row.status as SwarmMemberStatus,
  createdBy: row.createdBy,
  turnsUsed: row.turnsUsed,
  lastActiveAt: row.lastActiveAt === null ? null : fromIso(row.lastActiveAt),
  baseRef: row.baseRef,
  forkedFrom: row.forkedFrom,
  mergeStartedAt: row.mergeStartedAt === null ? null : fromIso(row.mergeStartedAt),
  mergedAt: row.mergedAt === null ? null : fromIso(row.mergedAt),
});

const toMessage = (row: MessageRow): SwarmMessage => ({
  id: SwarmMessageId.make(row.messageId),
  swarmId: SwarmId.make(row.swarmId),
  seq: row.seq,
  sender: row.sender,
  memberId: row.memberId === null ? null : SwarmMemberId.make(row.memberId),
  mentions: parseJson<ReadonlyArray<SwarmMention>>(row.mentionsJson, []),
  body: row.body,
  kind: row.kind as SwarmMessageKind,
  autoMirrored: row.autoMirrored === 1,
  createdAt: fromIso(row.createdAt),
});

const toOverview = (row: OverviewRow): SwarmOverview => ({
  revision: row.revision,
  goalMarkdown: row.goalMarkdown,
  groups: parseJson<ReadonlyArray<SwarmGroup>>(row.groupsJson, []),
  timeline: decodeTimelineJson(row.timelineJson),
  updatedAt: fromIso(row.updatedAt),
});

const SWARM_COLUMNS = `
  swarm_id AS swarmId, parent_thread_id AS parentThreadId, project_id AS projectId,
  title, status, budget_max_turns AS maxTurns, budget_pair_ping_pong AS pairPingPong,
  budget_max_members AS maxMembers, total_turns_used AS totalTurnsUsed,
  halted_reason AS haltedReason, created_at AS createdAt, updated_at AS updatedAt
`;

const MEMBER_COLUMNS = `
  member_id AS memberId, swarm_id AS swarmId, name, preset, role,
  provider_instance_id AS providerInstanceId, model, options_json AS optionsJson,
  workspace_mode AS workspaceMode, worktree_path AS worktreePath,
  child_thread_id AS childThreadId, status, created_by AS createdBy,
  turns_used AS turnsUsed, last_active_at AS lastActiveAt,
  base_ref AS baseRef, forked_from AS forkedFrom,
  merge_started_at AS mergeStartedAt, merged_at AS mergedAt
`;

const MESSAGE_COLUMNS = `
  message_id AS messageId, swarm_id AS swarmId, seq, sender, member_id AS memberId,
  mentions_json AS mentionsJson, body, kind, auto_mirrored AS autoMirrored,
  created_at AS createdAt
`;

const MIGRATION_STATEMENTS: ReadonlyArray<string> = [
  "PRAGMA foreign_keys = ON",
  "PRAGMA journal_mode = WAL",
  `CREATE TABLE IF NOT EXISTS swarms (
    swarm_id TEXT PRIMARY KEY,
    parent_thread_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active','paused','stopped','completed')),
    budget_max_turns INTEGER NOT NULL DEFAULT 40 CHECK (budget_max_turns BETWEEN 1 AND 500),
    budget_pair_ping_pong INTEGER NOT NULL DEFAULT 3 CHECK (budget_pair_ping_pong BETWEEN 1 AND 50),
    budget_max_members INTEGER NOT NULL DEFAULT 12 CHECK (budget_max_members BETWEEN 1 AND 24),
    total_turns_used INTEGER NOT NULL DEFAULT 0,
    coordinator_cursor_seq INTEGER NOT NULL DEFAULT 0,
    halted_reason TEXT CHECK (halted_reason IS NULL OR halted_reason IN
      ('budget_turns','budget_pair','emergency_stop','coordinator','user')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS swarm_members (
    member_id TEXT PRIMARY KEY,
    swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    preset TEXT,
    role TEXT NOT NULL CHECK (role IN ('implementation','research','review','design','test','general')),
    provider_instance_id TEXT NOT NULL,
    model TEXT NOT NULL,
    options_json TEXT NOT NULL DEFAULT '[]',
    workspace_mode TEXT NOT NULL CHECK (workspace_mode IN ('inherit','worktree')),
    worktree_path TEXT,
    child_thread_id TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending','working','waiting','stopped','killed')),
    created_by TEXT NOT NULL,
    turns_used INTEGER NOT NULL DEFAULT 0,
    board_cursor_seq INTEGER NOT NULL DEFAULT 0,
    last_active_at TEXT,
    base_ref TEXT,
    forked_from TEXT,
    merge_started_at TEXT,
    merged_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS swarm_messages (
    message_id TEXT PRIMARY KEY,
    swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE,
    seq INTEGER NOT NULL CHECK (seq >= 1),
    sender TEXT NOT NULL,
    member_id TEXT,
    mentions_json TEXT NOT NULL DEFAULT '[]',
    body TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('brief','chat','status','system')),
    auto_mirrored INTEGER NOT NULL DEFAULT 0 CHECK (auto_mirrored IN (0,1)),
    reply_to_seq INTEGER,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS swarm_overview (
    swarm_id TEXT PRIMARY KEY REFERENCES swarms(swarm_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 1,
    goal_markdown TEXT NOT NULL DEFAULT '',
    groups_json TEXT NOT NULL DEFAULT '[]',
    timeline_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS swarms_active_parent
    ON swarms(parent_thread_id) WHERE status IN ('active','paused')`,
  "CREATE INDEX IF NOT EXISTS swarms_project_status ON swarms(project_id, status)",
  "CREATE UNIQUE INDEX IF NOT EXISTS swarm_members_name ON swarm_members(swarm_id, name)",
  `CREATE UNIQUE INDEX IF NOT EXISTS swarm_members_thread
    ON swarm_members(child_thread_id)
    WHERE child_thread_id IS NOT NULL AND status <> 'killed'`,
  "CREATE INDEX IF NOT EXISTS swarm_members_status ON swarm_members(swarm_id, status)",
  "CREATE INDEX IF NOT EXISTS swarm_messages_sender ON swarm_messages(swarm_id, sender, seq)",
  "CREATE INDEX IF NOT EXISTS swarm_messages_brief ON swarm_messages(member_id, seq) WHERE kind = 'brief'",
  "CREATE UNIQUE INDEX IF NOT EXISTS swarm_messages_seq ON swarm_messages(swarm_id, seq)",
];

export class SwarmStore extends Context.Service<
  SwarmStore,
  {
    readonly migrate: Effect.Effect<void>;
    readonly insertSwarm: (swarm: Swarm, coordinatorCursorSeq: number) => Effect.Effect<void>;
    readonly updateSwarm: (patch: SwarmPatch) => Effect.Effect<void>;
    readonly getSwarm: (swarmId: SwarmId) => Effect.Effect<Swarm | null>;
    readonly listSwarms: (input: {
      readonly projectId?: ProjectId | undefined;
      readonly parentThreadId?: ThreadId | undefined;
    }) => Effect.Effect<ReadonlyArray<Swarm>>;
    readonly insertMembers: (
      members: ReadonlyArray<SwarmMember>,
      boardCursorSeq: number,
    ) => Effect.Effect<void, SwarmFailure>;
    readonly updateMember: (patch: SwarmMemberPatch) => Effect.Effect<void>;
    readonly listMembers: (swarmId: SwarmId) => Effect.Effect<ReadonlyArray<SwarmMember>>;
    readonly memberBoardCursor: (memberId: SwarmMemberId) => Effect.Effect<number>;
    readonly postedSince: (member: SwarmMember, afterSeq: number) => Effect.Effect<boolean>;
    readonly memberLastDelivered: (memberId: SwarmMemberId) => Effect.Effect<number>;
    readonly coordinatorCursor: (swarmId: SwarmId) => Effect.Effect<number>;
    readonly refundTurn: (id: SwarmId) => Effect.Effect<void>;
    readonly tryReserveTurn: (swarmId: SwarmId) => Effect.Effect<boolean>;
    readonly pauseIfActive: (swarmId: SwarmId, reason: SwarmHaltReason) => Effect.Effect<boolean>;
    readonly appendMessage: (input: SwarmAppendMessageInput) => Effect.Effect<SwarmMessage>;
    readonly firstBrief: (memberId: SwarmMemberId) => Effect.Effect<string | undefined>;
    readonly recentPosts: (
      swarmId: SwarmId,
      sender: string,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<string>>;
    readonly readMessages: (input: {
      readonly swarmId: SwarmId;
      readonly afterSeq: number;
      readonly limit?: number;
    }) => Effect.Effect<ReadonlyArray<SwarmMessage>>;
    readonly latestMessageSeq: (swarmId: SwarmId) => Effect.Effect<number>;
    readonly upsertOverview: (input: SwarmOverviewPatch) => Effect.Effect<SwarmOverview>;
    readonly getOverview: (swarmId: SwarmId) => Effect.Effect<SwarmOverview | null>;
    readonly deleteSwarm: (swarmId: SwarmId) => Effect.Effect<void>;
  }
>()("t3/swarm/SwarmStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const migrate: SwarmStore["Service"]["migrate"] = Effect.gen(function* () {
    const [row] = yield* sql<{ readonly user_version: number }>`PRAGMA user_version`;
    const version = row?.user_version ?? 0;
    for (const statement of MIGRATION_STATEMENTS) {
      yield* sql.unsafe(statement);
    }
    if (version < 2) {
      const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(swarm_members)`;
      if (!columns.some((column) => column.name === "last_delivered_seq")) {
        yield* sql.unsafe(
          "ALTER TABLE swarm_members ADD COLUMN last_delivered_seq INTEGER NOT NULL DEFAULT 0",
        );
      }
    }
    if (version < 3) {
      const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(swarm_members)`;
      for (const column of ["base_ref", "forked_from", "merge_started_at", "merged_at"]) {
        if (!columns.some((existing) => existing.name === column)) {
          yield* sql.unsafe(`ALTER TABLE swarm_members ADD COLUMN ${column} TEXT`);
        }
      }
    }
    yield* sql.unsafe("PRAGMA user_version = 3");
    const [mode] = yield* sql<{ readonly journal_mode: string }>`PRAGMA journal_mode`;
    if (mode !== undefined && mode.journal_mode !== "wal" && mode.journal_mode !== "memory") {
      return yield* Effect.die(
        `swarm.sqlite must run in WAL mode, got ${mode.journal_mode} instead.`,
      );
    }
  }).pipe(Effect.orDie, Effect.withSpan("SwarmStore.migrate"));

  const insertSwarm: SwarmStore["Service"]["insertSwarm"] = (swarm, coordinatorCursorSeq) =>
    sql`INSERT INTO swarms ${sql.insert({
      swarm_id: swarm.id,
      parent_thread_id: swarm.parentThreadId,
      project_id: swarm.projectId,
      title: swarm.title,
      status: swarm.status,
      budget_max_turns: swarm.budget.maxTurns,
      budget_pair_ping_pong: swarm.budget.pairPingPong,
      budget_max_members: swarm.budget.maxMembers,
      total_turns_used: swarm.totalTurnsUsed,
      coordinator_cursor_seq: coordinatorCursorSeq,
      halted_reason: swarm.haltedReason,
      created_at: iso(swarm.createdAt),
      updated_at: iso(swarm.updatedAt),
    })}`.pipe(Effect.asVoid, Effect.orDie, Effect.withSpan("SwarmStore.insertSwarm"));

  const updateSwarmImpl = Effect.fn("SwarmStore.updateSwarm")(function* (patch: SwarmPatch) {
    const now = patch.updatedAt ?? (yield* DateTime.now);
    const sets = [];
    if (patch.title !== undefined) sets.push(sql`title = ${patch.title}`);
    if (patch.status !== undefined) sets.push(sql`status = ${patch.status}`);
    if (patch.totalTurnsUsed !== undefined) {
      sets.push(sql`total_turns_used = ${patch.totalTurnsUsed}`);
    }
    if (patch.coordinatorCursorSeq !== undefined) {
      sets.push(
        sql`coordinator_cursor_seq = MAX(coordinator_cursor_seq, ${patch.coordinatorCursorSeq})`,
      );
    }
    if (patch.haltedReason !== undefined) {
      sets.push(sql`halted_reason = ${patch.haltedReason}`);
    }
    sets.push(sql`updated_at = ${iso(now)}`);
    yield* sql`UPDATE swarms SET ${sql.join(", ", false)(sets)} WHERE swarm_id = ${patch.swarmId}`;
  });

  const getSwarm: SwarmStore["Service"]["getSwarm"] = (swarmId) =>
    Effect.map(
      sql.unsafe<SwarmRow>(`SELECT ${SWARM_COLUMNS} FROM swarms WHERE swarm_id = ?`, [swarmId]),
      (rows) => (rows[0] === undefined ? null : toSwarm(rows[0])),
    ).pipe(Effect.orDie, Effect.withSpan("SwarmStore.getSwarm"));

  const listSwarmsImpl = Effect.fn("SwarmStore.listSwarms")(function* (input: {
    readonly projectId?: ProjectId | undefined;
    readonly parentThreadId?: ThreadId | undefined;
  }) {
    const conditions: Array<string> = [];
    const params: Array<unknown> = [];
    if (input.projectId !== undefined) {
      conditions.push("project_id = ?");
      params.push(input.projectId);
    }
    if (input.parentThreadId !== undefined) {
      conditions.push("parent_thread_id = ?");
      params.push(input.parentThreadId);
    }
    const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
    const rows = yield* sql.unsafe<SwarmRow>(
      `SELECT ${SWARM_COLUMNS} FROM swarms ${where} ORDER BY created_at DESC`,
      params,
    );
    return rows.map(toSwarm);
  });

  const insertMembers: SwarmStore["Service"]["insertMembers"] = (members, boardCursorSeq) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          for (const member of members) {
            const inserted = yield* sql<{
              member_id: string;
            }>`INSERT INTO swarm_members ${sql.insert({
              member_id: member.id,
              swarm_id: member.swarmId,
              name: member.name,
              preset: member.preset,
              role: member.role,
              provider_instance_id: member.providerInstanceId,
              model: member.model,
              options_json: jsonText(member.options),
              workspace_mode: member.workspace,
              worktree_path: member.worktreePath,
              child_thread_id: member.childThreadId,
              status: member.status,
              created_by: member.createdBy,
              turns_used: member.turnsUsed,
              board_cursor_seq: boardCursorSeq,
              last_delivered_seq: 0,
              last_active_at: member.lastActiveAt === null ? null : iso(member.lastActiveAt),
              base_ref: member.baseRef ?? null,
              forked_from: member.forkedFrom ?? null,
              merge_started_at: member.mergeStartedAt == null ? null : iso(member.mergeStartedAt),
              merged_at: member.mergedAt == null ? null : iso(member.mergedAt),
              created_at: iso(yield* DateTime.now),
            })} ON CONFLICT DO NOTHING RETURNING member_id`;
            if (!inserted.length)
              return yield* new SwarmFailure({
                code: "name_taken",
                message: "成员花名或线程已被占用。",
              });
          }
        }),
      )
      .pipe(
        Effect.catchTags({ SqlError: Effect.die }),
        Effect.withSpan("SwarmStore.insertMembers"),
      );

  const updateMemberImpl = Effect.fn("SwarmStore.updateMember")(function* (
    patch: SwarmMemberPatch,
  ) {
    const sets = [];
    if (patch.status !== undefined) sets.push(sql`status = ${patch.status}`);
    if (patch.incrementTurns) sets.push(sql`turns_used = turns_used + 1`);
    if (patch.lastDeliveredSeq !== undefined)
      sets.push(sql`last_delivered_seq = MAX(last_delivered_seq, ${patch.lastDeliveredSeq})`);
    if (patch.turnsUsed !== undefined) sets.push(sql`turns_used = ${patch.turnsUsed}`);
    if (patch.boardCursorSeq !== undefined) {
      sets.push(sql`board_cursor_seq = ${patch.boardCursorSeq}`);
    }
    if (patch.lastActiveAt !== undefined) {
      sets.push(
        sql`last_active_at = ${patch.lastActiveAt === null ? null : iso(patch.lastActiveAt)}`,
      );
    }
    if (patch.childThreadId !== undefined) {
      sets.push(sql`child_thread_id = ${patch.childThreadId}`);
    }
    if (patch.providerInstanceId !== undefined) {
      sets.push(sql`provider_instance_id = ${patch.providerInstanceId}`);
    }
    if (patch.model !== undefined) sets.push(sql`model = ${patch.model}`);
    if (patch.options !== undefined) {
      sets.push(sql`options_json = ${jsonText(patch.options)}`);
    }
    if (patch.baseRef !== undefined) sets.push(sql`base_ref = ${patch.baseRef}`);
    if (patch.forkedFrom !== undefined) sets.push(sql`forked_from = ${patch.forkedFrom}`);
    if (patch.mergeStartedAt !== undefined) {
      sets.push(
        sql`merge_started_at = ${patch.mergeStartedAt === null ? null : iso(patch.mergeStartedAt)}`,
      );
    }
    if (patch.mergedAt !== undefined) {
      sets.push(sql`merged_at = ${patch.mergedAt === null ? null : iso(patch.mergedAt)}`);
    }
    if (sets.length === 0) return;
    yield* sql`UPDATE swarm_members SET ${sql.join(", ", false)(sets)} WHERE member_id = ${patch.memberId}`;
  });

  const listMembers: SwarmStore["Service"]["listMembers"] = (swarmId) =>
    sql
      .unsafe<MemberRow>(
        `SELECT ${MEMBER_COLUMNS} FROM swarm_members WHERE swarm_id = ? ORDER BY created_at ASC`,
        [swarmId],
      )
      .pipe(
        Effect.map((rows) => rows.map(toMember)),
        Effect.orDie,
        Effect.withSpan("SwarmStore.listMembers"),
      );

  const memberBoardCursor: SwarmStore["Service"]["memberBoardCursor"] = (memberId) =>
    Effect.map(
      sql.unsafe<{ readonly cursor: number }>(
        "SELECT board_cursor_seq AS cursor FROM swarm_members WHERE member_id = ?",
        [memberId],
      ),
      (rows) => rows[0]?.cursor ?? 0,
    ).pipe(Effect.orDie, Effect.withSpan("SwarmStore.memberBoardCursor"));

  const memberLastDelivered: SwarmStore["Service"]["memberLastDelivered"] = (memberId) =>
    Effect.map(
      sql.unsafe<{ readonly cursor: number }>(
        "SELECT last_delivered_seq AS cursor FROM swarm_members WHERE member_id = ?",
        [memberId],
      ),
      (rows) => rows[0]?.cursor ?? 0,
    ).pipe(Effect.orDie, Effect.withSpan("SwarmStore.memberLastDelivered"));

  const tryReserveTurnImpl = Effect.fn("SwarmStore.tryReserveTurn")(function* (swarmId: SwarmId) {
    const rows = yield* sql.unsafe<{ readonly swarm_id: string }>(
      `UPDATE swarms SET total_turns_used = total_turns_used + 1
         WHERE swarm_id = ? AND status = 'active' AND total_turns_used < budget_max_turns
         RETURNING swarm_id`,
      [swarmId],
    );
    return rows.length > 0;
  });

  const tryReserveTurn: SwarmStore["Service"]["tryReserveTurn"] = (swarmId) =>
    tryReserveTurnImpl(swarmId).pipe(Effect.orDie);

  const pauseIfActiveImpl = Effect.fn("SwarmStore.pauseIfActive")(function* (
    swarmId: SwarmId,
    reason: SwarmHaltReason,
  ) {
    const rows = yield* sql.unsafe<{ readonly swarm_id: string }>(
      `UPDATE swarms SET status = 'paused', halted_reason = ?, updated_at = ?
         WHERE swarm_id = ? AND (status = 'active' OR (status = 'paused' AND ? = 'emergency_stop' AND halted_reason IS NOT 'emergency_stop'))
         RETURNING swarm_id`,
      [reason, iso(yield* DateTime.now), swarmId, reason],
    );
    return rows.length > 0;
  });

  const pauseIfActive: SwarmStore["Service"]["pauseIfActive"] = (swarmId, reason) =>
    pauseIfActiveImpl(swarmId, reason).pipe(Effect.orDie);

  const coordinatorCursor: SwarmStore["Service"]["coordinatorCursor"] = (swarmId) =>
    Effect.map(
      sql.unsafe<{ readonly cursor: number }>(
        "SELECT coordinator_cursor_seq AS cursor FROM swarms WHERE swarm_id = ?",
        [swarmId],
      ),
      (rows) => rows[0]?.cursor ?? 0,
    ).pipe(Effect.orDie, Effect.withSpan("SwarmStore.coordinatorCursor"));

  const appendMessage: SwarmStore["Service"]["appendMessage"] = (input) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const [next] = yield* sql<{ readonly seq: number }>`
            SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM swarm_messages WHERE swarm_id = ${input.swarmId}
          `;
          const message: SwarmMessage = {
            id: SwarmMessageId.make(yield* randomUuidV4),
            swarmId: input.swarmId,
            seq: next?.seq ?? 1,
            sender: input.sender,
            memberId: input.memberId,
            mentions: input.mentions,
            body: input.body,
            kind: input.kind,
            autoMirrored: input.autoMirrored,
            createdAt: yield* DateTime.now,
          };
          yield* sql`INSERT INTO swarm_messages ${sql.insert({
            message_id: message.id,
            swarm_id: message.swarmId,
            seq: message.seq,
            sender: message.sender,
            member_id: message.memberId,
            mentions_json: jsonText(message.mentions),
            body: message.body,
            kind: message.kind,
            auto_mirrored: message.autoMirrored ? 1 : 0,
            created_at: iso(message.createdAt),
          })}`;
          return message;
        }),
      )
      .pipe(Effect.orDie, Effect.withSpan("SwarmStore.appendMessage"));

  const readMessages: SwarmStore["Service"]["readMessages"] = (input) =>
    sql
      .unsafe<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM swarm_messages
         WHERE swarm_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`,
        [input.swarmId, input.afterSeq, input.limit ?? 50],
      )
      .pipe(
        Effect.map((rows) => rows.map(toMessage)),
        Effect.orDie,
        Effect.withSpan("SwarmStore.readMessages"),
      );

  const latestMessageSeq: SwarmStore["Service"]["latestMessageSeq"] = (swarmId) =>
    Effect.map(
      sql.unsafe<{ readonly seq: number }>(
        "SELECT COALESCE(MAX(seq), 0) AS seq FROM swarm_messages WHERE swarm_id = ?",
        [swarmId],
      ),
      (rows) => rows[0]?.seq ?? 0,
    ).pipe(Effect.orDie, Effect.withSpan("SwarmStore.latestMessageSeq"));

  const getOverview: SwarmStore["Service"]["getOverview"] = (swarmId) =>
    Effect.map(
      sql.unsafe<OverviewRow>(
        `SELECT revision, goal_markdown AS goalMarkdown, groups_json AS groupsJson,
                timeline_json AS timelineJson, updated_at AS updatedAt
         FROM swarm_overview WHERE swarm_id = ?`,
        [swarmId],
      ),
      (rows) => (rows[0] === undefined ? null : toOverview(rows[0])),
    ).pipe(Effect.orDie, Effect.withSpan("SwarmStore.getOverview"));

  const upsertOverview: SwarmStore["Service"]["upsertOverview"] = (patch) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const existing = yield* getOverview(patch.swarmId);
          const now = yield* DateTime.now;
          if (existing === null) {
            yield* sql`INSERT INTO swarm_overview ${sql.insert({
              swarm_id: patch.swarmId,
              revision: 1,
              goal_markdown: patch.goalMarkdown ?? "",
              groups_json: jsonText(patch.groups ?? []),
              timeline_json: encodeTimelineJson(patch.timeline ?? []),
              updated_at: iso(now),
            })}`;
          } else {
            yield* sql`UPDATE swarm_overview SET ${sql.join(
              ", ",
              false,
            )([
              sql`revision = ${existing.revision + 1}`,
              sql`goal_markdown = ${patch.goalMarkdown ?? existing.goalMarkdown}`,
              sql`groups_json = ${jsonText(patch.groups ?? existing.groups)}`,
              sql`timeline_json = ${encodeTimelineJson(patch.timeline ?? existing.timeline)}`,
              sql`updated_at = ${iso(now)}`,
            ])} WHERE swarm_id = ${patch.swarmId}`;
          }
          const overview = yield* getOverview(patch.swarmId);
          if (overview === null) {
            return yield* Effect.die("Swarm overview disappeared inside its transaction.");
          }
          return overview;
        }),
      )
      .pipe(Effect.orDie, Effect.withSpan("SwarmStore.upsertOverview"));

  const deleteSwarm: SwarmStore["Service"]["deleteSwarm"] = (swarmId) =>
    sql`DELETE FROM swarms WHERE swarm_id = ${swarmId}`.pipe(
      Effect.asVoid,
      Effect.orDie,
      Effect.withSpan("SwarmStore.deleteSwarm"),
    );

  const updateSwarm: SwarmStore["Service"]["updateSwarm"] = (patch) =>
    updateSwarmImpl(patch).pipe(Effect.orDie);
  const listSwarms: SwarmStore["Service"]["listSwarms"] = (input) =>
    listSwarmsImpl(input).pipe(Effect.orDie);
  const updateMember: SwarmStore["Service"]["updateMember"] = (patch) =>
    updateMemberImpl(patch).pipe(Effect.orDie);

  return SwarmStore.of({
    migrate,
    insertSwarm,
    updateSwarm,
    getSwarm,
    listSwarms,
    insertMembers,
    updateMember,
    listMembers,
    memberBoardCursor,
    postedSince: Effect.fn("SwarmStore.postedSince")((member: SwarmMember, afterSeq: number) =>
      sql`SELECT 1 FROM swarm_messages WHERE swarm_id = ${member.swarmId} AND seq > ${afterSeq} AND sender = ${member.name} LIMIT 1`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),
    memberLastDelivered,
    refundTurn: Effect.fn("SwarmStore.refundTurn")((id: SwarmId) =>
      sql`UPDATE swarms SET total_turns_used = total_turns_used - 1 WHERE swarm_id = ${id} AND total_turns_used > 0`.pipe(
        Effect.orDie,
        Effect.asVoid,
      ),
    ),
    tryReserveTurn,
    pauseIfActive,
    coordinatorCursor,
    appendMessage,
    firstBrief: Effect.fn("SwarmStore.firstBrief")((memberId: SwarmMemberId) =>
      sql<{
        body: string;
      }>`SELECT body FROM swarm_messages WHERE member_id = ${memberId} AND kind = 'brief' ORDER BY seq LIMIT 1`.pipe(
        Effect.map((rows) => rows[0]?.body),
        Effect.orDie,
      ),
    ),
    recentPosts: Effect.fn("SwarmStore.recentPosts")(
      (swarmId: SwarmId, sender: string, limit: number) =>
        sql<{
          body: string;
        }>`SELECT body FROM swarm_messages WHERE swarm_id = ${swarmId} AND sender = ${sender} ORDER BY seq DESC LIMIT ${limit}`.pipe(
          Effect.map((rows) => rows.map((row) => row.body).reverse()),
          Effect.orDie,
        ),
    ),
    readMessages,
    latestMessageSeq,
    upsertOverview,
    getOverview,
    deleteSwarm,
  });
});

const storeLayer: Layer.Layer<SwarmStore, never, SqlClient.SqlClient> = Layer.effect(
  SwarmStore,
  Effect.gen(function* () {
    const store = yield* make;
    yield* store.migrate;
    return store;
  }),
);

/** A store over an already-built SQLite client, so tests can read the schema it migrated. */
export const layerWithClient: Layer.Layer<SwarmStore, never, SqlClient.SqlClient> = storeLayer;

export const layerWithSqlite = (filename: string): Layer.Layer<SwarmStore> =>
  storeLayer.pipe(Layer.provide(NodeSqliteClient.layer({ filename })), Layer.orDie);

const layerSqlite: Layer.Layer<SqlClient.SqlClient, SqlError.SqlError, ServerConfig.ServerConfig> =
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      return NodeSqliteClient.layer({ filename: path.join(config.stateDir, "swarm.sqlite") });
    }),
  ).pipe(Layer.provide(Path.layer));

export const layer: Layer.Layer<SwarmStore, never, ServerConfig.ServerConfig> = storeLayer.pipe(
  Layer.provide(layerSqlite),
  Layer.orDie,
);
