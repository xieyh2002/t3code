import {
  CrewFailure,
  ProjectId,
  ThreadId,
  type Crew,
  type CrewGroup,
  type CrewHaltReason,
  CrewId,
  type CrewMember,
  CrewMemberId,
  type CrewMemberStatus,
  type CrewMessage,
  type CrewMessageKind,
  CrewMessageId,
  type CrewMention,
  type CrewOverview,
  type CrewStatus,
  CrewTimelineEntry,
  type CrewWorkspaceMode,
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

export type CrewPatch = {
  readonly crewId: CrewId;
  readonly title?: string;
  readonly status?: CrewStatus;
  readonly totalTurnsUsed?: number;
  readonly coordinatorCursorSeq?: number;
  readonly haltedReason?: CrewHaltReason | null;
  readonly updatedAt?: DateTime.Utc;
};

export type CrewMemberPatch = {
  readonly memberId: CrewMemberId;
  readonly status?: CrewMemberStatus;
  readonly turnsUsed?: number;
  readonly incrementTurns?: boolean;
  readonly boardCursorSeq?: number;
  readonly lastDeliveredSeq?: number;
  readonly lastActiveAt?: DateTime.Utc | null;
  readonly childThreadId?: ThreadId | null;
  readonly providerInstanceId?: CrewMember["providerInstanceId"];
  readonly model?: string;
  readonly options?: ReadonlyArray<CrewMember["options"][number]>;
  readonly baseRef?: string | null;
  readonly forkedFrom?: string | null;
  readonly mergeStartedAt?: DateTime.Utc | null;
  readonly mergedAt?: DateTime.Utc | null;
};

export interface CrewAppendMessageInput {
  readonly crewId: CrewId;
  readonly sender: string;
  readonly memberId: CrewMemberId | null;
  readonly mentions: ReadonlyArray<CrewMention>;
  readonly body: string;
  readonly kind: CrewMessageKind;
  readonly autoMirrored: boolean;
}

export interface CrewOverviewPatch {
  readonly crewId: CrewId;
  readonly goalMarkdown?: string;
  readonly groups?: ReadonlyArray<CrewGroup>;
  readonly timeline?: ReadonlyArray<CrewTimelineEntry>;
}

interface CrewRow {
  readonly crewId: string;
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
  readonly crewId: string;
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
  readonly crewId: string;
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
  Schema.fromJsonString(Schema.Array(CrewTimelineEntry)),
);
const decodeTimelineJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(CrewTimelineEntry)),
);

const parseJson = <A>(text: string, fallback: A): A => {
  try {
    const value: unknown = JSON.parse(text);
    return value === null ? fallback : (value as A);
  } catch {
    return fallback;
  }
};

const toCrew = (row: CrewRow): Crew => ({
  id: CrewId.make(row.crewId),
  parentThreadId: ThreadId.make(row.parentThreadId),
  projectId: ProjectId.make(row.projectId),
  title: row.title,
  status: row.status as CrewStatus,
  budget: {
    maxTurns: row.maxTurns,
    pairPingPong: row.pairPingPong,
    maxMembers: row.maxMembers,
  },
  totalTurnsUsed: row.totalTurnsUsed,
  haltedReason: row.haltedReason as CrewHaltReason | null,
  createdAt: fromIso(row.createdAt),
  updatedAt: fromIso(row.updatedAt),
});

const toMember = (row: MemberRow): CrewMember => ({
  id: CrewMemberId.make(row.memberId),
  crewId: CrewId.make(row.crewId),
  name: row.name,
  preset: row.preset as CrewMember["preset"],
  role: row.role as CrewMember["role"],
  providerInstanceId: row.providerInstanceId as CrewMember["providerInstanceId"],
  model: row.model,
  options: parseJson(row.optionsJson, []),
  workspace: row.workspaceMode as CrewWorkspaceMode,
  worktreePath: row.worktreePath,
  childThreadId: row.childThreadId === null ? null : ThreadId.make(row.childThreadId),
  status: row.status as CrewMemberStatus,
  createdBy: row.createdBy,
  turnsUsed: row.turnsUsed,
  lastActiveAt: row.lastActiveAt === null ? null : fromIso(row.lastActiveAt),
  baseRef: row.baseRef,
  forkedFrom: row.forkedFrom,
  mergeStartedAt: row.mergeStartedAt === null ? null : fromIso(row.mergeStartedAt),
  mergedAt: row.mergedAt === null ? null : fromIso(row.mergedAt),
});

const toMessage = (row: MessageRow): CrewMessage => ({
  id: CrewMessageId.make(row.messageId),
  crewId: CrewId.make(row.crewId),
  seq: row.seq,
  sender: row.sender,
  memberId: row.memberId === null ? null : CrewMemberId.make(row.memberId),
  mentions: parseJson<ReadonlyArray<CrewMention>>(row.mentionsJson, []),
  body: row.body,
  kind: row.kind as CrewMessageKind,
  autoMirrored: row.autoMirrored === 1,
  createdAt: fromIso(row.createdAt),
});

const toOverview = (row: OverviewRow): CrewOverview => ({
  revision: row.revision,
  goalMarkdown: row.goalMarkdown,
  groups: parseJson<ReadonlyArray<CrewGroup>>(row.groupsJson, []),
  timeline: decodeTimelineJson(row.timelineJson),
  updatedAt: fromIso(row.updatedAt),
});

const CREW_COLUMNS = `
  crew_id AS crewId, parent_thread_id AS parentThreadId, project_id AS projectId,
  title, status, budget_max_turns AS maxTurns, budget_pair_ping_pong AS pairPingPong,
  budget_max_members AS maxMembers, total_turns_used AS totalTurnsUsed,
  halted_reason AS haltedReason, created_at AS createdAt, updated_at AS updatedAt
`;

const MEMBER_COLUMNS = `
  member_id AS memberId, crew_id AS crewId, name, preset, role,
  provider_instance_id AS providerInstanceId, model, options_json AS optionsJson,
  workspace_mode AS workspaceMode, worktree_path AS worktreePath,
  child_thread_id AS childThreadId, status, created_by AS createdBy,
  turns_used AS turnsUsed, last_active_at AS lastActiveAt,
  base_ref AS baseRef, forked_from AS forkedFrom,
  merge_started_at AS mergeStartedAt, merged_at AS mergedAt
`;

const MESSAGE_COLUMNS = `
  message_id AS messageId, crew_id AS crewId, seq, sender, member_id AS memberId,
  mentions_json AS mentionsJson, body, kind, auto_mirrored AS autoMirrored,
  created_at AS createdAt
`;

const MIGRATION_STATEMENTS: ReadonlyArray<string> = [
  "PRAGMA foreign_keys = ON",
  "PRAGMA journal_mode = WAL",
  `CREATE TABLE IF NOT EXISTS crews (
    crew_id TEXT PRIMARY KEY,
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
  `CREATE TABLE IF NOT EXISTS crew_members (
    member_id TEXT PRIMARY KEY,
    crew_id TEXT NOT NULL REFERENCES crews(crew_id) ON DELETE CASCADE,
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
  `CREATE TABLE IF NOT EXISTS crew_messages (
    message_id TEXT PRIMARY KEY,
    crew_id TEXT NOT NULL REFERENCES crews(crew_id) ON DELETE CASCADE,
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
  `CREATE TABLE IF NOT EXISTS crew_overview (
    crew_id TEXT PRIMARY KEY REFERENCES crews(crew_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 1,
    goal_markdown TEXT NOT NULL DEFAULT '',
    groups_json TEXT NOT NULL DEFAULT '[]',
    timeline_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS crews_active_parent
    ON crews(parent_thread_id) WHERE status IN ('active','paused')`,
  "CREATE INDEX IF NOT EXISTS crews_project_status ON crews(project_id, status)",
  "CREATE UNIQUE INDEX IF NOT EXISTS crew_members_name ON crew_members(crew_id, name)",
  `CREATE UNIQUE INDEX IF NOT EXISTS crew_members_thread
    ON crew_members(child_thread_id)
    WHERE child_thread_id IS NOT NULL AND status <> 'killed'`,
  "CREATE INDEX IF NOT EXISTS crew_members_status ON crew_members(crew_id, status)",
  "CREATE INDEX IF NOT EXISTS crew_messages_sender ON crew_messages(crew_id, sender, seq)",
  "CREATE INDEX IF NOT EXISTS crew_messages_brief ON crew_messages(member_id, seq) WHERE kind = 'brief'",
  "CREATE UNIQUE INDEX IF NOT EXISTS crew_messages_seq ON crew_messages(crew_id, seq)",
];

export class CrewStore extends Context.Service<
  CrewStore,
  {
    readonly migrate: Effect.Effect<void>;
    readonly insertCrew: (crew: Crew, coordinatorCursorSeq: number) => Effect.Effect<void>;
    readonly updateCrew: (patch: CrewPatch) => Effect.Effect<void>;
    readonly getCrew: (crewId: CrewId) => Effect.Effect<Crew | null>;
    readonly listCrews: (input: {
      readonly projectId?: ProjectId | undefined;
      readonly parentThreadId?: ThreadId | undefined;
    }) => Effect.Effect<ReadonlyArray<Crew>>;
    readonly insertMembers: (
      members: ReadonlyArray<CrewMember>,
      boardCursorSeq: number,
    ) => Effect.Effect<void, CrewFailure>;
    readonly updateMember: (patch: CrewMemberPatch) => Effect.Effect<void>;
    readonly listMembers: (crewId: CrewId) => Effect.Effect<ReadonlyArray<CrewMember>>;
    readonly memberBoardCursor: (memberId: CrewMemberId) => Effect.Effect<number>;
    readonly postedSince: (member: CrewMember, afterSeq: number) => Effect.Effect<boolean>;
    readonly memberLastDelivered: (memberId: CrewMemberId) => Effect.Effect<number>;
    readonly coordinatorCursor: (crewId: CrewId) => Effect.Effect<number>;
    readonly refundTurn: (id: CrewId) => Effect.Effect<void>;
    readonly tryReserveTurn: (crewId: CrewId) => Effect.Effect<boolean>;
    readonly pauseIfActive: (crewId: CrewId, reason: CrewHaltReason) => Effect.Effect<boolean>;
    readonly appendMessage: (input: CrewAppendMessageInput) => Effect.Effect<CrewMessage>;
    readonly firstBrief: (memberId: CrewMemberId) => Effect.Effect<string | undefined>;
    readonly recentPosts: (
      crewId: CrewId,
      sender: string,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<string>>;
    readonly readMessages: (input: {
      readonly crewId: CrewId;
      readonly afterSeq: number;
      readonly limit?: number;
    }) => Effect.Effect<ReadonlyArray<CrewMessage>>;
    readonly latestMessageSeq: (crewId: CrewId) => Effect.Effect<number>;
    readonly upsertOverview: (input: CrewOverviewPatch) => Effect.Effect<CrewOverview>;
    readonly getOverview: (crewId: CrewId) => Effect.Effect<CrewOverview | null>;
    readonly deleteCrew: (crewId: CrewId) => Effect.Effect<void>;
  }
>()("t3/crew/CrewStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const migrate: CrewStore["Service"]["migrate"] = Effect.gen(function* () {
    const [row] = yield* sql<{ readonly user_version: number }>`PRAGMA user_version`;
    const version = row?.user_version ?? 0;
    for (const statement of MIGRATION_STATEMENTS) {
      yield* sql.unsafe(statement);
    }
    if (version < 2) {
      const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(crew_members)`;
      if (!columns.some((column) => column.name === "last_delivered_seq")) {
        yield* sql.unsafe(
          "ALTER TABLE crew_members ADD COLUMN last_delivered_seq INTEGER NOT NULL DEFAULT 0",
        );
      }
    }
    if (version < 3) {
      const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(crew_members)`;
      for (const column of ["base_ref", "forked_from", "merge_started_at", "merged_at"]) {
        if (!columns.some((existing) => existing.name === column)) {
          yield* sql.unsafe(`ALTER TABLE crew_members ADD COLUMN ${column} TEXT`);
        }
      }
    }
    yield* sql.unsafe("PRAGMA user_version = 3");
    const [mode] = yield* sql<{ readonly journal_mode: string }>`PRAGMA journal_mode`;
    if (mode !== undefined && mode.journal_mode !== "wal" && mode.journal_mode !== "memory") {
      return yield* Effect.die(
        `crew.sqlite must run in WAL mode, got ${mode.journal_mode} instead.`,
      );
    }
  }).pipe(Effect.orDie, Effect.withSpan("CrewStore.migrate"));

  const insertCrew: CrewStore["Service"]["insertCrew"] = (crew, coordinatorCursorSeq) =>
    sql`INSERT INTO crews ${sql.insert({
      crew_id: crew.id,
      parent_thread_id: crew.parentThreadId,
      project_id: crew.projectId,
      title: crew.title,
      status: crew.status,
      budget_max_turns: crew.budget.maxTurns,
      budget_pair_ping_pong: crew.budget.pairPingPong,
      budget_max_members: crew.budget.maxMembers,
      total_turns_used: crew.totalTurnsUsed,
      coordinator_cursor_seq: coordinatorCursorSeq,
      halted_reason: crew.haltedReason,
      created_at: iso(crew.createdAt),
      updated_at: iso(crew.updatedAt),
    })}`.pipe(Effect.asVoid, Effect.orDie, Effect.withSpan("CrewStore.insertCrew"));

  const updateCrewImpl = Effect.fn("CrewStore.updateCrew")(function* (patch: CrewPatch) {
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
    yield* sql`UPDATE crews SET ${sql.join(", ", false)(sets)} WHERE crew_id = ${patch.crewId}`;
  });

  const getCrew: CrewStore["Service"]["getCrew"] = (crewId) =>
    Effect.map(
      sql.unsafe<CrewRow>(`SELECT ${CREW_COLUMNS} FROM crews WHERE crew_id = ?`, [crewId]),
      (rows) => (rows[0] === undefined ? null : toCrew(rows[0])),
    ).pipe(Effect.orDie, Effect.withSpan("CrewStore.getCrew"));

  const listCrewsImpl = Effect.fn("CrewStore.listCrews")(function* (input: {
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
    const rows = yield* sql.unsafe<CrewRow>(
      `SELECT ${CREW_COLUMNS} FROM crews ${where} ORDER BY created_at DESC`,
      params,
    );
    return rows.map(toCrew);
  });

  const insertMembers: CrewStore["Service"]["insertMembers"] = (members, boardCursorSeq) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          for (const member of members) {
            const inserted = yield* sql<{
              member_id: string;
            }>`INSERT INTO crew_members ${sql.insert({
              member_id: member.id,
              crew_id: member.crewId,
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
              return yield* new CrewFailure({
                code: "name_taken",
                message: "成员花名或线程已被占用。",
              });
          }
        }),
      )
      .pipe(Effect.catchTags({ SqlError: Effect.die }), Effect.withSpan("CrewStore.insertMembers"));

  const updateMemberImpl = Effect.fn("CrewStore.updateMember")(function* (patch: CrewMemberPatch) {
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
    yield* sql`UPDATE crew_members SET ${sql.join(", ", false)(sets)} WHERE member_id = ${patch.memberId}`;
  });

  const listMembers: CrewStore["Service"]["listMembers"] = (crewId) =>
    sql
      .unsafe<MemberRow>(
        `SELECT ${MEMBER_COLUMNS} FROM crew_members WHERE crew_id = ? ORDER BY created_at ASC`,
        [crewId],
      )
      .pipe(
        Effect.map((rows) => rows.map(toMember)),
        Effect.orDie,
        Effect.withSpan("CrewStore.listMembers"),
      );

  const memberBoardCursor: CrewStore["Service"]["memberBoardCursor"] = (memberId) =>
    Effect.map(
      sql.unsafe<{ readonly cursor: number }>(
        "SELECT board_cursor_seq AS cursor FROM crew_members WHERE member_id = ?",
        [memberId],
      ),
      (rows) => rows[0]?.cursor ?? 0,
    ).pipe(Effect.orDie, Effect.withSpan("CrewStore.memberBoardCursor"));

  const memberLastDelivered: CrewStore["Service"]["memberLastDelivered"] = (memberId) =>
    Effect.map(
      sql.unsafe<{ readonly cursor: number }>(
        "SELECT last_delivered_seq AS cursor FROM crew_members WHERE member_id = ?",
        [memberId],
      ),
      (rows) => rows[0]?.cursor ?? 0,
    ).pipe(Effect.orDie, Effect.withSpan("CrewStore.memberLastDelivered"));

  const tryReserveTurnImpl = Effect.fn("CrewStore.tryReserveTurn")(function* (crewId: CrewId) {
    const rows = yield* sql.unsafe<{ readonly crew_id: string }>(
      `UPDATE crews SET total_turns_used = total_turns_used + 1
         WHERE crew_id = ? AND status = 'active' AND total_turns_used < budget_max_turns
         RETURNING crew_id`,
      [crewId],
    );
    return rows.length > 0;
  });

  const tryReserveTurn: CrewStore["Service"]["tryReserveTurn"] = (crewId) =>
    tryReserveTurnImpl(crewId).pipe(Effect.orDie);

  const pauseIfActiveImpl = Effect.fn("CrewStore.pauseIfActive")(function* (
    crewId: CrewId,
    reason: CrewHaltReason,
  ) {
    const rows = yield* sql.unsafe<{ readonly crew_id: string }>(
      `UPDATE crews SET status = 'paused', halted_reason = ?, updated_at = ?
         WHERE crew_id = ? AND (status = 'active' OR (status = 'paused' AND ? = 'emergency_stop' AND halted_reason IS NOT 'emergency_stop'))
         RETURNING crew_id`,
      [reason, iso(yield* DateTime.now), crewId, reason],
    );
    return rows.length > 0;
  });

  const pauseIfActive: CrewStore["Service"]["pauseIfActive"] = (crewId, reason) =>
    pauseIfActiveImpl(crewId, reason).pipe(Effect.orDie);

  const coordinatorCursor: CrewStore["Service"]["coordinatorCursor"] = (crewId) =>
    Effect.map(
      sql.unsafe<{ readonly cursor: number }>(
        "SELECT coordinator_cursor_seq AS cursor FROM crews WHERE crew_id = ?",
        [crewId],
      ),
      (rows) => rows[0]?.cursor ?? 0,
    ).pipe(Effect.orDie, Effect.withSpan("CrewStore.coordinatorCursor"));

  const appendMessage: CrewStore["Service"]["appendMessage"] = (input) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const [next] = yield* sql<{ readonly seq: number }>`
            SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM crew_messages WHERE crew_id = ${input.crewId}
          `;
          const message: CrewMessage = {
            id: CrewMessageId.make(yield* randomUuidV4),
            crewId: input.crewId,
            seq: next?.seq ?? 1,
            sender: input.sender,
            memberId: input.memberId,
            mentions: input.mentions,
            body: input.body,
            kind: input.kind,
            autoMirrored: input.autoMirrored,
            createdAt: yield* DateTime.now,
          };
          yield* sql`INSERT INTO crew_messages ${sql.insert({
            message_id: message.id,
            crew_id: message.crewId,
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
      .pipe(Effect.orDie, Effect.withSpan("CrewStore.appendMessage"));

  const readMessages: CrewStore["Service"]["readMessages"] = (input) =>
    sql
      .unsafe<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM crew_messages
         WHERE crew_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`,
        [input.crewId, input.afterSeq, input.limit ?? 50],
      )
      .pipe(
        Effect.map((rows) => rows.map(toMessage)),
        Effect.orDie,
        Effect.withSpan("CrewStore.readMessages"),
      );

  const latestMessageSeq: CrewStore["Service"]["latestMessageSeq"] = (crewId) =>
    Effect.map(
      sql.unsafe<{ readonly seq: number }>(
        "SELECT COALESCE(MAX(seq), 0) AS seq FROM crew_messages WHERE crew_id = ?",
        [crewId],
      ),
      (rows) => rows[0]?.seq ?? 0,
    ).pipe(Effect.orDie, Effect.withSpan("CrewStore.latestMessageSeq"));

  const getOverview: CrewStore["Service"]["getOverview"] = (crewId) =>
    Effect.map(
      sql.unsafe<OverviewRow>(
        `SELECT revision, goal_markdown AS goalMarkdown, groups_json AS groupsJson,
                timeline_json AS timelineJson, updated_at AS updatedAt
         FROM crew_overview WHERE crew_id = ?`,
        [crewId],
      ),
      (rows) => (rows[0] === undefined ? null : toOverview(rows[0])),
    ).pipe(Effect.orDie, Effect.withSpan("CrewStore.getOverview"));

  const upsertOverview: CrewStore["Service"]["upsertOverview"] = (patch) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const existing = yield* getOverview(patch.crewId);
          const now = yield* DateTime.now;
          if (existing === null) {
            yield* sql`INSERT INTO crew_overview ${sql.insert({
              crew_id: patch.crewId,
              revision: 1,
              goal_markdown: patch.goalMarkdown ?? "",
              groups_json: jsonText(patch.groups ?? []),
              timeline_json: encodeTimelineJson(patch.timeline ?? []),
              updated_at: iso(now),
            })}`;
          } else {
            yield* sql`UPDATE crew_overview SET ${sql.join(
              ", ",
              false,
            )([
              sql`revision = ${existing.revision + 1}`,
              sql`goal_markdown = ${patch.goalMarkdown ?? existing.goalMarkdown}`,
              sql`groups_json = ${jsonText(patch.groups ?? existing.groups)}`,
              sql`timeline_json = ${encodeTimelineJson(patch.timeline ?? existing.timeline)}`,
              sql`updated_at = ${iso(now)}`,
            ])} WHERE crew_id = ${patch.crewId}`;
          }
          const overview = yield* getOverview(patch.crewId);
          if (overview === null) {
            return yield* Effect.die("Crew overview disappeared inside its transaction.");
          }
          return overview;
        }),
      )
      .pipe(Effect.orDie, Effect.withSpan("CrewStore.upsertOverview"));

  const deleteCrew: CrewStore["Service"]["deleteCrew"] = (crewId) =>
    sql`DELETE FROM crews WHERE crew_id = ${crewId}`.pipe(
      Effect.asVoid,
      Effect.orDie,
      Effect.withSpan("CrewStore.deleteCrew"),
    );

  const updateCrew: CrewStore["Service"]["updateCrew"] = (patch) =>
    updateCrewImpl(patch).pipe(Effect.orDie);
  const listCrews: CrewStore["Service"]["listCrews"] = (input) =>
    listCrewsImpl(input).pipe(Effect.orDie);
  const updateMember: CrewStore["Service"]["updateMember"] = (patch) =>
    updateMemberImpl(patch).pipe(Effect.orDie);

  return CrewStore.of({
    migrate,
    insertCrew,
    updateCrew,
    getCrew,
    listCrews,
    insertMembers,
    updateMember,
    listMembers,
    memberBoardCursor,
    postedSince: Effect.fn("CrewStore.postedSince")((member: CrewMember, afterSeq: number) =>
      sql`SELECT 1 FROM crew_messages WHERE crew_id = ${member.crewId} AND seq > ${afterSeq} AND sender = ${member.name} LIMIT 1`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),
    memberLastDelivered,
    refundTurn: Effect.fn("CrewStore.refundTurn")((id: CrewId) =>
      sql`UPDATE crews SET total_turns_used = total_turns_used - 1 WHERE crew_id = ${id} AND total_turns_used > 0`.pipe(
        Effect.orDie,
        Effect.asVoid,
      ),
    ),
    tryReserveTurn,
    pauseIfActive,
    coordinatorCursor,
    appendMessage,
    firstBrief: Effect.fn("CrewStore.firstBrief")((memberId: CrewMemberId) =>
      sql<{
        body: string;
      }>`SELECT body FROM crew_messages WHERE member_id = ${memberId} AND kind = 'brief' ORDER BY seq LIMIT 1`.pipe(
        Effect.map((rows) => rows[0]?.body),
        Effect.orDie,
      ),
    ),
    recentPosts: Effect.fn("CrewStore.recentPosts")(
      (crewId: CrewId, sender: string, limit: number) =>
        sql<{
          body: string;
        }>`SELECT body FROM crew_messages WHERE crew_id = ${crewId} AND sender = ${sender} ORDER BY seq DESC LIMIT ${limit}`.pipe(
          Effect.map((rows) => rows.map((row) => row.body).reverse()),
          Effect.orDie,
        ),
    ),
    readMessages,
    latestMessageSeq,
    upsertOverview,
    getOverview,
    deleteCrew,
  });
});

const storeLayer: Layer.Layer<CrewStore, never, SqlClient.SqlClient> = Layer.effect(
  CrewStore,
  Effect.gen(function* () {
    const store = yield* make;
    yield* store.migrate;
    return store;
  }),
);

/** A store over an already-built SQLite client, so tests can read the schema it migrated. */
export const layerWithClient: Layer.Layer<CrewStore, never, SqlClient.SqlClient> = storeLayer;

export const layerWithSqlite = (filename: string): Layer.Layer<CrewStore> =>
  storeLayer.pipe(Layer.provide(NodeSqliteClient.layer({ filename })), Layer.orDie);

const layerSqlite: Layer.Layer<SqlClient.SqlClient, SqlError.SqlError, ServerConfig.ServerConfig> =
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      return NodeSqliteClient.layer({ filename: path.join(config.stateDir, "crew.sqlite") });
    }),
  ).pipe(Layer.provide(Path.layer));

export const layer: Layer.Layer<CrewStore, never, ServerConfig.ServerConfig> = storeLayer.pipe(
  Layer.provide(layerSqlite),
  Layer.orDie,
);
