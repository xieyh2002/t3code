import {
  BOT_AVATAR_DEFAULT,
  type Bot,
  BotApprovalId,
  BotAvatar,
  type BotDeleteApproval,
  type BotDeleteApprovalStatus,
  BotFailure,
  type BotId,
  type BotRole,
  type BotRun,
  BotRunId,
  type BotRunStatus,
  type BotSlug,
  type BotThreadBinding,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";

import * as ServerConfig from "../config.ts";

export type BotRunPatch = {
  readonly runId: BotRun["id"];
  readonly status?: BotRunStatus;
  readonly startedAt?: DateTime.Utc | null;
  readonly finishedAt?: DateTime.Utc | null;
  readonly resultPreview?: string | null;
  readonly error?: string | null;
};

export interface BotRunPageInput {
  readonly botId?: BotId | undefined;
  readonly threadId?: ThreadId | undefined;
  readonly status?: BotRunStatus | undefined;
  readonly limit?: number | undefined;
  /** `(created_at, run_id)` 倒序游标，格式 `<createdAt>|<runId>`。 */
  readonly before?: string | undefined;
}

export interface BotRunPage {
  readonly runs: ReadonlyArray<BotRun>;
  readonly nextBefore: string | null;
}

export interface ResolveApprovalAtomicInput {
  readonly approvalId: BotDeleteApproval["id"];
  readonly decision: "approve" | "reject";
  readonly resolvedAt: DateTime.Utc;
}

/** 单事务裁决结果：`resolved` 为 false 表示已被并发调用抢先裁决。 */
export interface ResolveApprovalAtomicResult {
  readonly resolved: boolean;
  readonly approval: BotDeleteApproval | null;
  /** 审批通过时被级联删除的 Bot 快照；拒绝或目标已不存在时为 null。 */
  readonly deletedBot: Bot | null;
  /** 被删除 Bot 在删除前的绑定，供提交后清理内存索引与广播。 */
  readonly bindings: ReadonlyArray<BotThreadBinding>;
}

interface BotRow {
  readonly botId: string;
  readonly slug: string;
  readonly name: string;
  readonly role: string;
  readonly description: string;
  readonly enabled: number;
  readonly boundProjectId: string | null;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly optionsJson: string;
  readonly runtimeMode: string;
  readonly interactionMode: string;
  readonly mcpServersJson: string;
  readonly exclusiveMcpServersJson: string;
  readonly avatarJson: string;
  readonly homeThreadId: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface BindingRow {
  readonly threadId: string;
  readonly botId: string;
  readonly bindingKind: string;
  readonly callerTrust: string;
  readonly callerThreadId: string | null;
  readonly callerBotId: string | null;
  readonly runId: string | null;
  readonly createdAt: string;
}

interface RunRow {
  readonly runId: string;
  readonly botId: string;
  readonly threadId: string;
  readonly callerKind: string;
  readonly callerThreadId: string | null;
  readonly callerBotId: string | null;
  readonly task: string;
  readonly status: string;
  readonly resultPreview: string | null;
  readonly error: string | null;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

interface ApprovalRow {
  readonly approvalId: string;
  readonly targetBotId: string;
  readonly requestedByBotId: string;
  readonly reason: string;
  readonly status: string;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
}

const iso = (value: DateTime.Utc): string => DateTime.formatIso(value);

const fromIso = (value: string): DateTime.Utc => DateTime.makeUnsafe(value);

const parseJson = <A>(text: string, fallback: A): A => {
  try {
    const value: unknown = JSON.parse(text);
    return value === null ? fallback : (value as A);
  } catch {
    return fallback;
  }
};

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const jsonText = (value: unknown): string => encodeJson(value) as string;

const cursorOf = (run: BotRun): string => `${iso(run.createdAt)}|${run.id}`;

const parseCursor = (
  cursor: string,
): { readonly createdAt: string; readonly runId: string } | null => {
  const index = cursor.indexOf("|");
  if (index <= 0 || index === cursor.length - 1) return null;
  return { createdAt: cursor.slice(0, index), runId: cursor.slice(index + 1) };
};

/**
 * `bot.listRuns` 的 `before` 必须是服务端签发过的 ISO 时间与 run 标识；
 * 否则 SQLite 的文本比较毫无意义，且非法值不该被当成空页静默吞掉。
 */
export const isValidRunCursor = (cursor: string): boolean => {
  const parsed = parseCursor(cursor);
  return parsed !== null && Number.isFinite(Date.parse(parsed.createdAt));
};

const decodeBotAvatar = Schema.decodeUnknownSync(BotAvatar);

const decodeAvatar = (text: string): Bot["avatar"] => {
  try {
    return decodeBotAvatar(JSON.parse(text));
  } catch {
    return BOT_AVATAR_DEFAULT;
  }
};

const toBot = (row: BotRow): Bot => ({
  id: row.botId as Bot["id"],
  slug: row.slug as BotSlug,
  name: row.name,
  role: row.role as BotRole,
  description: row.description,
  enabled: row.enabled === 1,
  boundProjectId: row.boundProjectId === null ? null : ProjectId.make(row.boundProjectId),
  providerInstanceId: row.providerInstanceId as Bot["providerInstanceId"],
  model: row.model,
  options: parseJson(row.optionsJson, []),
  runtimeMode: row.runtimeMode as Bot["runtimeMode"],
  interactionMode: row.interactionMode as Bot["interactionMode"],
  mcpServers: parseJson(row.mcpServersJson, []),
  exclusiveMcpServers: parseJson(row.exclusiveMcpServersJson, []),
  homeThreadId: row.homeThreadId === null ? null : ThreadId.make(row.homeThreadId),
  avatar: decodeAvatar(row.avatarJson),
  createdBy: row.createdBy as Bot["createdBy"],
  createdAt: fromIso(row.createdAt),
  updatedAt: fromIso(row.updatedAt),
});

const toBinding = (row: BindingRow): BotThreadBinding => ({
  threadId: ThreadId.make(row.threadId),
  botId: row.botId as Bot["id"],
  bindingKind: row.bindingKind as BotThreadBinding["bindingKind"],
  callerTrust: row.callerTrust as BotThreadBinding["callerTrust"],
  callerThreadId: row.callerThreadId === null ? null : ThreadId.make(row.callerThreadId),
  callerBotId: row.callerBotId === null ? null : (row.callerBotId as Bot["id"]),
  runId: row.runId === null ? null : BotRunId.make(row.runId),
  createdAt: fromIso(row.createdAt),
});

const toRun = (row: RunRow): BotRun => ({
  id: BotRunId.make(row.runId),
  botId: row.botId as Bot["id"],
  threadId: ThreadId.make(row.threadId),
  callerKind: row.callerKind as BotRun["callerKind"],
  callerThreadId: row.callerThreadId === null ? null : ThreadId.make(row.callerThreadId),
  callerBotId: row.callerBotId === null ? null : (row.callerBotId as Bot["id"]),
  task: row.task,
  status: row.status as BotRunStatus,
  resultPreview: row.resultPreview,
  error: row.error,
  createdAt: fromIso(row.createdAt),
  startedAt: row.startedAt === null ? null : fromIso(row.startedAt),
  finishedAt: row.finishedAt === null ? null : fromIso(row.finishedAt),
});

const toApproval = (row: ApprovalRow): BotDeleteApproval => ({
  id: BotApprovalId.make(row.approvalId),
  targetBotId: row.targetBotId as Bot["id"],
  requestedByBotId: row.requestedByBotId as Bot["id"],
  reason: row.reason,
  status: row.status as BotDeleteApprovalStatus,
  createdAt: fromIso(row.createdAt),
  resolvedAt: row.resolvedAt === null ? null : fromIso(row.resolvedAt),
});

const BOT_COLUMNS = `
  bot_id AS botId, slug, name, role, description, enabled,
  bound_project_id AS boundProjectId, provider_instance_id AS providerInstanceId,
  model, options_json AS optionsJson, runtime_mode AS runtimeMode,
  interaction_mode AS interactionMode, mcp_servers_json AS mcpServersJson,
  exclusive_mcp_servers_json AS exclusiveMcpServersJson, avatar_json AS avatarJson,
  home_thread_id AS homeThreadId, created_by AS createdBy,
  created_at AS createdAt, updated_at AS updatedAt
`;

const BINDING_COLUMNS = `
  thread_id AS threadId, bot_id AS botId, binding_kind AS bindingKind,
  caller_trust AS callerTrust, caller_thread_id AS callerThreadId,
  caller_bot_id AS callerBotId, run_id AS runId, created_at AS createdAt
`;

const RUN_COLUMNS = `
  run_id AS runId, bot_id AS botId, thread_id AS threadId, caller_kind AS callerKind,
  caller_thread_id AS callerThreadId, caller_bot_id AS callerBotId, task, status,
  result_preview AS resultPreview, error, created_at AS createdAt,
  started_at AS startedAt, finished_at AS finishedAt
`;

const APPROVAL_COLUMNS = `
  approval_id AS approvalId, target_bot_id AS targetBotId,
  requested_by_bot_id AS requestedByBotId, reason, status,
  created_at AS createdAt, resolved_at AS resolvedAt
`;

const MIGRATION_STATEMENTS: ReadonlyArray<string> = [
  "PRAGMA foreign_keys = ON",
  "PRAGMA journal_mode = WAL",
  `CREATE TABLE IF NOT EXISTS bots (
    bot_id TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('secretary','project','specialist')),
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
    bound_project_id TEXT,
    provider_instance_id TEXT NOT NULL,
    model TEXT NOT NULL,
    options_json TEXT NOT NULL DEFAULT '[]',
    runtime_mode TEXT NOT NULL CHECK (runtime_mode IN
      ('approval-required','auto-accept-edits','auto','full-access')),
    interaction_mode TEXT NOT NULL CHECK (interaction_mode IN ('default','plan')),
    mcp_servers_json TEXT NOT NULL DEFAULT '[]',
    exclusive_mcp_servers_json TEXT NOT NULL DEFAULT '[]',
    avatar_json TEXT NOT NULL DEFAULT '{}',
    home_thread_id TEXT,
    created_by TEXT NOT NULL CHECK (created_by IN ('user','secretary')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (role <> 'project' OR bound_project_id IS NOT NULL),
    CHECK (role = 'project' OR bound_project_id IS NULL)
  )`,
  `CREATE TABLE IF NOT EXISTS bot_thread_bindings (
    thread_id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
    binding_kind TEXT NOT NULL CHECK (binding_kind IN ('home','delegated_run','project_task')),
    caller_trust TEXT NOT NULL CHECK (caller_trust IN ('owner_direct','delegated')),
    caller_thread_id TEXT,
    caller_bot_id TEXT REFERENCES bots(bot_id) ON DELETE SET NULL,
    run_id TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS bot_runs (
    run_id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
    thread_id TEXT NOT NULL,
    caller_kind TEXT NOT NULL CHECK (caller_kind IN
      ('user','secretary','project_bot','specialist_bot','thread')),
    caller_thread_id TEXT,
    caller_bot_id TEXT REFERENCES bots(bot_id) ON DELETE SET NULL,
    task TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled')),
    result_preview TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS bot_delete_approvals (
    approval_id TEXT PRIMARY KEY,
    target_bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
    requested_by_bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE,
    reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
    created_at TEXT NOT NULL,
    resolved_at TEXT
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS bots_slug ON bots(slug)",
  `CREATE UNIQUE INDEX IF NOT EXISTS bots_single_secretary
    ON bots(role) WHERE role = 'secretary'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS bots_project_unique
    ON bots(bound_project_id) WHERE role = 'project' AND bound_project_id IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS bot_bindings_home
    ON bot_thread_bindings(bot_id) WHERE binding_kind = 'home'`,
  "CREATE INDEX IF NOT EXISTS bot_bindings_bot ON bot_thread_bindings(bot_id, binding_kind)",
  `CREATE INDEX IF NOT EXISTS bot_bindings_run
    ON bot_thread_bindings(run_id) WHERE run_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS bot_bindings_caller_bot
    ON bot_thread_bindings(caller_bot_id) WHERE caller_bot_id IS NOT NULL`,
  "CREATE INDEX IF NOT EXISTS bot_runs_bot_created ON bot_runs(bot_id, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS bot_runs_thread ON bot_runs(thread_id)",
  "CREATE INDEX IF NOT EXISTS bot_runs_status ON bot_runs(status, created_at DESC)",
  `CREATE UNIQUE INDEX IF NOT EXISTS bot_delete_approvals_pending
    ON bot_delete_approvals(target_bot_id) WHERE status = 'pending'`,
  `CREATE INDEX IF NOT EXISTS bot_delete_approvals_status
    ON bot_delete_approvals(status, created_at DESC)`,
];

const sqlErrorText = (error: SqlError.SqlError): string => {
  const reason = error.reason;
  const constraint = reason._tag === "UniqueViolation" ? reason.constraint : "";
  return `${constraint} ${reason._tag} ${String(reason.cause ?? "")} ${String(error)}`;
};

const uniqueFailure = (text: string): BotFailure => {
  if (
    text.includes("bots_single_secretary") ||
    text.includes("bots.role UNIQUE") ||
    (text.includes("bots.role") && text.includes("UniqueViolation"))
  ) {
    return new BotFailure({ code: "secretary_exists", message: "秘书 Bot 只能有一个。" });
  }
  if (
    text.includes("bots_project_unique") ||
    text.includes("bots.bound_project_id") ||
    (text.includes("bound_project_id") && text.includes("UniqueViolation"))
  ) {
    return new BotFailure({ code: "project_bot_exists", message: "该项目已有项目 Bot。" });
  }
  if (
    text.includes("bots_slug") ||
    text.includes("bots.slug") ||
    text.includes("bots.slug UNIQUE")
  ) {
    return new BotFailure({ code: "slug_taken", message: "该 slug 已被占用。" });
  }
  if (
    text.includes("bot_delete_approvals_pending") ||
    text.includes("bot_delete_approvals.target_bot_id")
  ) {
    return new BotFailure({ code: "approval_pending", message: "该 Bot 已有待审批的删除请求。" });
  }
  return new BotFailure({ code: "invalid_request", message: "写入 Bot 数据失败。", cause: text });
};

export class BotStore extends Context.Service<
  BotStore,
  {
    readonly migrate: Effect.Effect<void>;
    readonly insertBot: (bot: Bot) => Effect.Effect<void, BotFailure>;
    readonly updateBot: (bot: Bot) => Effect.Effect<void>;
    readonly updateBotHomeThread: (input: {
      readonly botId: BotId;
      readonly homeThreadId: ThreadId | null;
      readonly updatedAt: DateTime.Utc;
    }) => Effect.Effect<void>;
    readonly getBot: (botId: BotId) => Effect.Effect<Bot | null>;
    readonly getBotBySlug: (slug: BotSlug) => Effect.Effect<Bot | null>;
    readonly listBots: (input: {
      readonly role?: BotRole | undefined;
      readonly projectId?: ProjectId | undefined;
      readonly includeDisabled?: boolean | undefined;
    }) => Effect.Effect<ReadonlyArray<Bot>>;
    readonly deleteBot: (botId: BotId) => Effect.Effect<void>;
    /** 事务内清除 Bot、绑定、运行与审批（数据库层，目录由 BotMemory 清理）。 */
    readonly deleteBotCascade: (botId: BotId) => Effect.Effect<void>;
    readonly upsertBinding: (binding: BotThreadBinding) => Effect.Effect<void>;
    readonly getBinding: (threadId: ThreadId) => Effect.Effect<BotThreadBinding | null>;
    readonly listBindings: () => Effect.Effect<ReadonlyArray<BotThreadBinding>>;
    readonly deleteBinding: (threadId: ThreadId) => Effect.Effect<void>;
    readonly insertRun: (run: BotRun) => Effect.Effect<void>;
    /** 启动补偿依赖一致性：不能只看到运行记录或只看到绑定。 */
    readonly reserveRunAndBinding: (run: BotRun, binding: BotThreadBinding) => Effect.Effect<void>;
    readonly updateRun: (patch: BotRunPatch) => Effect.Effect<void>;
    readonly getRun: (runId: BotRun["id"]) => Effect.Effect<BotRun | null>;
    readonly latestRunForThread: (threadId: ThreadId) => Effect.Effect<BotRun | null>;
    readonly listRuns: (input: BotRunPageInput) => Effect.Effect<BotRunPage>;
    readonly visibleRunCount: (
      botId: BotId,
      callerThreadId: ThreadId | null,
    ) => Effect.Effect<number>;
    readonly countRuns: (botId: BotId) => Effect.Effect<number>;
    readonly countBindings: (botId: BotId) => Effect.Effect<number>;
    readonly activeRunCount: (botId: BotId) => Effect.Effect<number>;
    readonly pendingApprovalCount: (botId: BotId) => Effect.Effect<number>;
    readonly insertApproval: (approval: BotDeleteApproval) => Effect.Effect<void, BotFailure>;
    readonly getApproval: (
      approvalId: BotDeleteApproval["id"],
    ) => Effect.Effect<BotDeleteApproval | null>;
    readonly listApprovals: (
      status?: BotDeleteApprovalStatus | undefined,
    ) => Effect.Effect<ReadonlyArray<BotDeleteApproval>>;
    readonly resolveApproval: (input: {
      readonly approvalId: BotDeleteApproval["id"];
      readonly status: BotDeleteApprovalStatus;
      readonly resolvedAt: DateTime.Utc;
    }) => Effect.Effect<void>;
    /**
     * 单事务裁决：只有把 `pending` 更新成功的那一次调用拿到裁决权，
     * 通过时在同一事务内级联删除目标 Bot，提交后再由服务层清理目录与索引。
     */
    readonly resolveApprovalAtomic: (
      input: ResolveApprovalAtomicInput,
    ) => Effect.Effect<ResolveApprovalAtomicResult>;
    readonly listQueuedOrRunningRuns: () => Effect.Effect<ReadonlyArray<BotRun>>;
  }
>()("t3/bot/BotStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const migrate: BotStore["Service"]["migrate"] = Effect.gen(function* () {
    const [versionRow] = yield* sql<{ readonly user_version: number }>`PRAGMA user_version`;
    const version = versionRow?.user_version ?? 0;
    for (const statement of MIGRATION_STATEMENTS) {
      yield* sql.unsafe(statement);
    }
    if (version < 2) {
      const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bots)`;
      if (!columns.some((column) => column.name === "avatar_json")) {
        yield* sql.unsafe("ALTER TABLE bots ADD COLUMN avatar_json TEXT NOT NULL DEFAULT '{}'");
      }
    }
    yield* sql.unsafe("PRAGMA user_version = 2");
    const [mode] = yield* sql<{ readonly journal_mode: string }>`PRAGMA journal_mode`;
    if (mode !== undefined && mode.journal_mode !== "wal" && mode.journal_mode !== "memory") {
      return yield* Effect.die(
        `bot.sqlite must run in WAL mode, got ${mode.journal_mode} instead.`,
      );
    }
  }).pipe(Effect.orDie, Effect.withSpan("BotStore.migrate"));

  const insertBot: BotStore["Service"]["insertBot"] = (bot) =>
    sql`INSERT INTO bots ${sql.insert({
      bot_id: bot.id,
      slug: bot.slug,
      name: bot.name,
      role: bot.role,
      description: bot.description,
      enabled: bot.enabled ? 1 : 0,
      bound_project_id: bot.boundProjectId,
      provider_instance_id: bot.providerInstanceId,
      model: bot.model,
      options_json: jsonText(bot.options),
      runtime_mode: bot.runtimeMode,
      interaction_mode: bot.interactionMode,
      mcp_servers_json: jsonText(bot.mcpServers),
      exclusive_mcp_servers_json: jsonText(bot.exclusiveMcpServers),
      avatar_json: jsonText(bot.avatar),
      home_thread_id: bot.homeThreadId,
      created_by: bot.createdBy,
      created_at: iso(bot.createdAt),
      updated_at: iso(bot.updatedAt),
    })}`.pipe(
      Effect.asVoid,
      Effect.catchTags({
        SqlError: (error: SqlError.SqlError) => Effect.fail(uniqueFailure(sqlErrorText(error))),
      }),
      Effect.withSpan("BotStore.insertBot"),
    );

  const updateBot: BotStore["Service"]["updateBot"] = (bot) =>
    sql`UPDATE bots SET ${sql.join(
      ", ",
      false,
    )([
      sql`slug = ${bot.slug}`,
      sql`name = ${bot.name}`,
      sql`role = ${bot.role}`,
      sql`description = ${bot.description}`,
      sql`enabled = ${bot.enabled ? 1 : 0}`,
      sql`bound_project_id = ${bot.boundProjectId}`,
      sql`provider_instance_id = ${bot.providerInstanceId}`,
      sql`model = ${bot.model}`,
      sql`options_json = ${jsonText(bot.options)}`,
      sql`runtime_mode = ${bot.runtimeMode}`,
      sql`interaction_mode = ${bot.interactionMode}`,
      sql`mcp_servers_json = ${jsonText(bot.mcpServers)}`,
      sql`exclusive_mcp_servers_json = ${jsonText(bot.exclusiveMcpServers)}`,
      sql`avatar_json = ${jsonText(bot.avatar)}`,
      sql`home_thread_id = ${bot.homeThreadId}`,
      sql`updated_at = ${iso(bot.updatedAt)}`,
    ])} WHERE bot_id = ${bot.id}`.pipe(
      Effect.asVoid,
      Effect.orDie,
      Effect.withSpan("BotStore.updateBot"),
    );

  const updateBotHomeThread: BotStore["Service"]["updateBotHomeThread"] = (input) =>
    sql`UPDATE bots
        SET home_thread_id = ${input.homeThreadId}, updated_at = ${iso(input.updatedAt)}
        WHERE bot_id = ${input.botId}`.pipe(
      Effect.asVoid,
      Effect.orDie,
      Effect.withSpan("BotStore.updateBotHomeThread"),
    );

  const getBot: BotStore["Service"]["getBot"] = (botId) =>
    sql.unsafe<BotRow>(`SELECT ${BOT_COLUMNS} FROM bots WHERE bot_id = ?`, [botId]).pipe(
      Effect.map((rows) => (rows[0] === undefined ? null : toBot(rows[0]))),
      Effect.orDie,
      Effect.withSpan("BotStore.getBot"),
    );

  const getBotBySlug: BotStore["Service"]["getBotBySlug"] = (slug) =>
    sql.unsafe<BotRow>(`SELECT ${BOT_COLUMNS} FROM bots WHERE slug = ?`, [slug]).pipe(
      Effect.map((rows) => (rows[0] === undefined ? null : toBot(rows[0]))),
      Effect.orDie,
      Effect.withSpan("BotStore.getBotBySlug"),
    );

  const listBots: BotStore["Service"]["listBots"] = Effect.fn("BotStore.listBots")(
    function* (input) {
      const conditions: Array<string> = [];
      const params: Array<unknown> = [];
      if (input.role !== undefined) {
        conditions.push("role = ?");
        params.push(input.role);
      }
      if (input.projectId !== undefined) {
        conditions.push("bound_project_id = ?");
        params.push(input.projectId);
      }
      if (input.includeDisabled !== true) conditions.push("enabled = 1");
      const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
      const rows = yield* sql.unsafe<BotRow>(
        `SELECT ${BOT_COLUMNS} FROM bots ${where} ORDER BY created_at ASC`,
        params,
      );
      return rows.map(toBot);
    },
    (effect) => effect.pipe(Effect.orDie),
  );

  const deleteBot: BotStore["Service"]["deleteBot"] = (botId) =>
    sql`DELETE FROM bots WHERE bot_id = ${botId}`.pipe(
      Effect.asVoid,
      Effect.orDie,
      Effect.withSpan("BotStore.deleteBot"),
    );

  const deleteBotCascade: BotStore["Service"]["deleteBotCascade"] = (botId) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM bot_runs WHERE bot_id = ${botId}`;
          yield* sql`DELETE FROM bot_thread_bindings WHERE bot_id = ${botId}`;
          yield* sql`DELETE FROM bot_delete_approvals
            WHERE target_bot_id = ${botId} OR requested_by_bot_id = ${botId}`;
          yield* sql`DELETE FROM bots WHERE bot_id = ${botId}`;
        }),
      )
      .pipe(Effect.orDie, Effect.withSpan("BotStore.deleteBotCascade"));

  const upsertBinding: BotStore["Service"]["upsertBinding"] = (binding) =>
    sql`INSERT INTO bot_thread_bindings ${sql.insert({
      thread_id: binding.threadId,
      bot_id: binding.botId,
      binding_kind: binding.bindingKind,
      caller_trust: binding.callerTrust,
      caller_thread_id: binding.callerThreadId,
      caller_bot_id: binding.callerBotId,
      run_id: binding.runId,
      created_at: iso(binding.createdAt),
    })} ON CONFLICT(thread_id) DO UPDATE SET
      bot_id = excluded.bot_id,
      binding_kind = excluded.binding_kind,
      caller_trust = excluded.caller_trust,
      caller_thread_id = excluded.caller_thread_id,
      caller_bot_id = excluded.caller_bot_id,
      run_id = excluded.run_id`.pipe(
      Effect.asVoid,
      Effect.orDie,
      Effect.withSpan("BotStore.upsertBinding"),
    );

  const getBinding: BotStore["Service"]["getBinding"] = (threadId) =>
    sql
      .unsafe<BindingRow>(
        `SELECT ${BINDING_COLUMNS} FROM bot_thread_bindings WHERE thread_id = ?`,
        [threadId],
      )
      .pipe(
        Effect.map((rows) => (rows[0] === undefined ? null : toBinding(rows[0]))),
        Effect.orDie,
        Effect.withSpan("BotStore.getBinding"),
      );

  const listBindings: BotStore["Service"]["listBindings"] = () =>
    sql
      .unsafe<BindingRow>(
        `SELECT ${BINDING_COLUMNS} FROM bot_thread_bindings ORDER BY created_at ASC`,
      )
      .pipe(
        Effect.map((rows) => rows.map(toBinding)),
        Effect.orDie,
        Effect.withSpan("BotStore.listBindings"),
      );

  const deleteBinding: BotStore["Service"]["deleteBinding"] = (threadId) =>
    sql`DELETE FROM bot_thread_bindings WHERE thread_id = ${threadId}`.pipe(
      Effect.asVoid,
      Effect.orDie,
      Effect.withSpan("BotStore.deleteBinding"),
    );

  const runInsert = (run: BotRun) =>
    sql`INSERT INTO bot_runs ${sql.insert({
      run_id: run.id,
      bot_id: run.botId,
      thread_id: run.threadId,
      caller_kind: run.callerKind,
      caller_thread_id: run.callerThreadId,
      caller_bot_id: run.callerBotId,
      task: run.task,
      status: run.status,
      result_preview: run.resultPreview,
      error: run.error,
      created_at: iso(run.createdAt),
      started_at: run.startedAt === null ? null : iso(run.startedAt),
      finished_at: run.finishedAt === null ? null : iso(run.finishedAt),
    })}`;

  const bindingUpsert = (
    binding: BotThreadBinding,
  ) => sql`INSERT INTO bot_thread_bindings ${sql.insert({
    thread_id: binding.threadId,
    bot_id: binding.botId,
    binding_kind: binding.bindingKind,
    caller_trust: binding.callerTrust,
    caller_thread_id: binding.callerThreadId,
    caller_bot_id: binding.callerBotId,
    run_id: binding.runId,
    created_at: iso(binding.createdAt),
  })} ON CONFLICT(thread_id) DO UPDATE SET
    bot_id = excluded.bot_id,
    binding_kind = excluded.binding_kind,
    caller_trust = excluded.caller_trust,
    caller_thread_id = excluded.caller_thread_id,
    caller_bot_id = excluded.caller_bot_id,
    run_id = excluded.run_id`;

  const insertRun: BotStore["Service"]["insertRun"] = (run) =>
    runInsert(run).pipe(Effect.asVoid, Effect.orDie, Effect.withSpan("BotStore.insertRun"));

  const reserveRunAndBinding: BotStore["Service"]["reserveRunAndBinding"] = (run, binding) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          yield* runInsert(run);
          yield* bindingUpsert(binding);
        }),
      )
      .pipe(Effect.asVoid, Effect.orDie, Effect.withSpan("BotStore.reserveRunAndBinding"));

  const updateRun: BotStore["Service"]["updateRun"] = Effect.fn("BotStore.updateRun")(
    function* (patch) {
      const sets = [];
      if (patch.status !== undefined) sets.push(sql`status = ${patch.status}`);
      if (patch.startedAt !== undefined) {
        sets.push(sql`started_at = ${patch.startedAt === null ? null : iso(patch.startedAt)}`);
      }
      if (patch.finishedAt !== undefined) {
        sets.push(sql`finished_at = ${patch.finishedAt === null ? null : iso(patch.finishedAt)}`);
      }
      if (patch.resultPreview !== undefined) {
        sets.push(sql`result_preview = ${patch.resultPreview}`);
      }
      if (patch.error !== undefined) sets.push(sql`error = ${patch.error}`);
      if (sets.length === 0) return;
      yield* sql`UPDATE bot_runs SET ${sql.join(", ", false)(sets)} WHERE run_id = ${patch.runId}`;
    },
    (effect) => effect.pipe(Effect.orDie),
  );

  const getRun: BotStore["Service"]["getRun"] = (runId) =>
    sql.unsafe<RunRow>(`SELECT ${RUN_COLUMNS} FROM bot_runs WHERE run_id = ?`, [runId]).pipe(
      Effect.map((rows) => (rows[0] === undefined ? null : toRun(rows[0]))),
      Effect.orDie,
      Effect.withSpan("BotStore.getRun"),
    );

  const latestRunForThread: BotStore["Service"]["latestRunForThread"] = (threadId) =>
    sql
      .unsafe<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM bot_runs WHERE thread_id = ?
         ORDER BY created_at DESC, run_id DESC LIMIT 1`,
        [threadId],
      )
      .pipe(
        Effect.map((rows) => (rows[0] === undefined ? null : toRun(rows[0]))),
        Effect.orDie,
        Effect.withSpan("BotStore.latestRunForThread"),
      );

  const listRuns: BotStore["Service"]["listRuns"] = Effect.fn("BotStore.listRuns")(
    function* (input) {
      const limit = Math.max(1, Math.min(100, input.limit ?? 20));
      const conditions: Array<string> = [];
      const params: Array<unknown> = [];
      if (input.botId !== undefined) {
        conditions.push("bot_id = ?");
        params.push(input.botId);
      }
      if (input.threadId !== undefined) {
        conditions.push("thread_id = ?");
        params.push(input.threadId);
      }
      if (input.status !== undefined) {
        conditions.push("status = ?");
        params.push(input.status);
      }
      if (input.before !== undefined) {
        const cursor = parseCursor(input.before);
        if (cursor === null) {
          return { runs: [], nextBefore: null } satisfies BotRunPage;
        }
        conditions.push("(created_at < ? OR (created_at = ? AND run_id < ?))");
        params.push(cursor.createdAt, cursor.createdAt, cursor.runId);
      }
      const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
      const rows = yield* sql.unsafe<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM bot_runs ${where}
         ORDER BY created_at DESC, run_id DESC LIMIT ?`,
        [...params, limit + 1],
      );
      const hasMore = rows.length > limit;
      const runs = rows.slice(0, limit).map(toRun);
      const last = runs.at(-1);
      return {
        runs,
        nextBefore: hasMore && last !== undefined ? cursorOf(last) : null,
      } satisfies BotRunPage;
    },
    (effect) => effect.pipe(Effect.orDie),
  );

  const visibleRunCount: BotStore["Service"]["visibleRunCount"] = Effect.fn(
    "BotStore.visibleRunCount",
  )(
    function* (botId, callerThreadId) {
      const rows =
        callerThreadId === null
          ? yield* sql<{ readonly count: number }>`
              SELECT COUNT(*) AS count FROM bot_runs WHERE bot_id = ${botId}`
          : yield* sql<{ readonly count: number }>`
              SELECT COUNT(*) AS count FROM bot_runs
              WHERE bot_id = ${botId}
                AND (caller_thread_id = ${callerThreadId} OR thread_id = ${callerThreadId})`;
      return rows[0]?.count ?? 0;
    },
    (effect) => effect.pipe(Effect.orDie),
  );

  const countRuns: BotStore["Service"]["countRuns"] = (botId) =>
    sql<{
      readonly count: number;
    }>`SELECT COUNT(*) AS count FROM bot_runs WHERE bot_id = ${botId}`.pipe(
      Effect.map((rows) => rows[0]?.count ?? 0),
      Effect.orDie,
      Effect.withSpan("BotStore.countRuns"),
    );

  const countBindings: BotStore["Service"]["countBindings"] = (botId) =>
    sql<{
      readonly count: number;
    }>`SELECT COUNT(*) AS count FROM bot_thread_bindings WHERE bot_id = ${botId}`.pipe(
      Effect.map((rows) => rows[0]?.count ?? 0),
      Effect.orDie,
      Effect.withSpan("BotStore.countBindings"),
    );

  const activeRunCount: BotStore["Service"]["activeRunCount"] = (botId) =>
    sql<{
      readonly count: number;
    }>`SELECT COUNT(*) AS count FROM bot_runs
      WHERE bot_id = ${botId} AND status IN ('queued','running')`.pipe(
      Effect.map((rows) => rows[0]?.count ?? 0),
      Effect.orDie,
      Effect.withSpan("BotStore.activeRunCount"),
    );

  const pendingApprovalCount: BotStore["Service"]["pendingApprovalCount"] = (botId) =>
    sql<{
      readonly count: number;
    }>`SELECT COUNT(*) AS count FROM bot_delete_approvals
      WHERE target_bot_id = ${botId} AND status = 'pending'`.pipe(
      Effect.map((rows) => rows[0]?.count ?? 0),
      Effect.orDie,
      Effect.withSpan("BotStore.pendingApprovalCount"),
    );

  const insertApproval: BotStore["Service"]["insertApproval"] = (approval) =>
    sql`INSERT INTO bot_delete_approvals ${sql.insert({
      approval_id: approval.id,
      target_bot_id: approval.targetBotId,
      requested_by_bot_id: approval.requestedByBotId,
      reason: approval.reason,
      status: approval.status,
      created_at: iso(approval.createdAt),
      resolved_at: approval.resolvedAt === null ? null : iso(approval.resolvedAt),
    })}`.pipe(
      Effect.asVoid,
      Effect.catchTags({
        SqlError: (error: SqlError.SqlError) => Effect.fail(uniqueFailure(sqlErrorText(error))),
      }),
      Effect.withSpan("BotStore.insertApproval"),
    );

  const getApproval: BotStore["Service"]["getApproval"] = (approvalId) =>
    sql
      .unsafe<ApprovalRow>(
        `SELECT ${APPROVAL_COLUMNS} FROM bot_delete_approvals WHERE approval_id = ?`,
        [approvalId],
      )
      .pipe(
        Effect.map((rows) => (rows[0] === undefined ? null : toApproval(rows[0]))),
        Effect.orDie,
        Effect.withSpan("BotStore.getApproval"),
      );

  const listApprovals: BotStore["Service"]["listApprovals"] = Effect.fn("BotStore.listApprovals")(
    function* (status) {
      const rows =
        status === undefined
          ? yield* sql.unsafe<ApprovalRow>(
              `SELECT ${APPROVAL_COLUMNS} FROM bot_delete_approvals ORDER BY created_at DESC`,
            )
          : yield* sql.unsafe<ApprovalRow>(
              `SELECT ${APPROVAL_COLUMNS} FROM bot_delete_approvals
               WHERE status = ? ORDER BY created_at DESC`,
              [status],
            );
      return rows.map(toApproval);
    },
    (effect) => effect.pipe(Effect.orDie),
  );

  const resolveApproval: BotStore["Service"]["resolveApproval"] = (input) =>
    sql`UPDATE bot_delete_approvals
        SET status = ${input.status}, resolved_at = ${iso(input.resolvedAt)}
        WHERE approval_id = ${input.approvalId}
          AND status = 'pending'`.pipe(
      Effect.asVoid,
      Effect.orDie,
      Effect.withSpan("BotStore.resolveApproval"),
    );

  const resolveApprovalAtomic: BotStore["Service"]["resolveApprovalAtomic"] = (input) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const status = input.decision === "approve" ? "approved" : "rejected";
          const claimed = yield* sql.unsafe<ApprovalRow>(
            `UPDATE bot_delete_approvals
             SET status = ?, resolved_at = ?
             WHERE approval_id = ? AND status = 'pending'
             RETURNING ${APPROVAL_COLUMNS}`,
            [status, iso(input.resolvedAt), input.approvalId],
          );
          const claimedRow = claimed[0];
          if (claimedRow === undefined) {
            return {
              resolved: false,
              approval: null,
              deletedBot: null,
              bindings: [],
            } satisfies ResolveApprovalAtomicResult;
          }
          const approval = toApproval(claimedRow);
          if (input.decision === "reject") {
            return {
              resolved: true,
              approval,
              deletedBot: null,
              bindings: [],
            } satisfies ResolveApprovalAtomicResult;
          }
          const botRows = yield* sql.unsafe<BotRow>(
            `SELECT ${BOT_COLUMNS} FROM bots WHERE bot_id = ?`,
            [approval.targetBotId],
          );
          const botRow = botRows[0];
          const bindingRows = yield* sql.unsafe<BindingRow>(
            `SELECT ${BINDING_COLUMNS} FROM bot_thread_bindings WHERE bot_id = ?`,
            [approval.targetBotId],
          );
          if (botRow !== undefined) {
            yield* sql`DELETE FROM bot_runs WHERE bot_id = ${approval.targetBotId}`;
            yield* sql`DELETE FROM bot_thread_bindings WHERE bot_id = ${approval.targetBotId}`;
            yield* sql`DELETE FROM bot_delete_approvals
              WHERE target_bot_id = ${approval.targetBotId}
                OR requested_by_bot_id = ${approval.targetBotId}`;
            yield* sql`DELETE FROM bots WHERE bot_id = ${approval.targetBotId}`;
          }
          return {
            resolved: true,
            approval,
            deletedBot: botRow === undefined ? null : toBot(botRow),
            bindings: bindingRows.map(toBinding),
          } satisfies ResolveApprovalAtomicResult;
        }),
      )
      .pipe(Effect.orDie, Effect.withSpan("BotStore.resolveApprovalAtomic"));

  const listQueuedOrRunningRuns: BotStore["Service"]["listQueuedOrRunningRuns"] = () =>
    sql
      .unsafe<RunRow>(`SELECT ${RUN_COLUMNS} FROM bot_runs WHERE status IN ('queued','running')`)
      .pipe(
        Effect.map((rows) => rows.map(toRun)),
        Effect.orDie,
        Effect.withSpan("BotStore.listQueuedOrRunningRuns"),
      );

  return BotStore.of({
    migrate,
    insertBot,
    updateBot,
    updateBotHomeThread,
    getBot,
    getBotBySlug,
    listBots,
    deleteBot,
    deleteBotCascade,
    upsertBinding,
    getBinding,
    listBindings,
    deleteBinding,
    insertRun,
    reserveRunAndBinding,
    updateRun,
    getRun,
    latestRunForThread,
    listRuns,
    visibleRunCount,
    countRuns,
    countBindings,
    activeRunCount,
    pendingApprovalCount,
    insertApproval,
    getApproval,
    listApprovals,
    resolveApproval,
    resolveApprovalAtomic,
    listQueuedOrRunningRuns,
  });
});

const storeLayer: Layer.Layer<BotStore, never, SqlClient.SqlClient> = Layer.effect(
  BotStore,
  Effect.gen(function* () {
    const store = yield* make;
    yield* store.migrate;
    return store;
  }),
);

/** A store over an already-built SQLite client, so tests can read the schema it migrated. */
export const layerWithClient: Layer.Layer<BotStore, never, SqlClient.SqlClient> = storeLayer;

export const layerWithSqlite = (filename: string): Layer.Layer<BotStore> =>
  storeLayer.pipe(Layer.provide(NodeSqliteClient.layer({ filename })), Layer.orDie);

const layerSqlite: Layer.Layer<SqlClient.SqlClient, SqlError.SqlError, ServerConfig.ServerConfig> =
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      return NodeSqliteClient.layer({ filename: path.join(config.stateDir, "bot.sqlite") });
    }),
  ).pipe(Layer.provide(Path.layer));

export const layer: Layer.Layer<BotStore, never, ServerConfig.ServerConfig> = storeLayer.pipe(
  Layer.provide(layerSqlite),
  Layer.orDie,
);

/** 供服务层生成新的 run 标识（与 Crew 一致，使用 UUID v4）。 */
export const newRunId = (): Effect.Effect<BotRunId> =>
  Effect.map(randomUuidV4, (id) => BotRunId.make(id));

/** 供服务层生成新的审批标识。 */
export const newApprovalId = (): Effect.Effect<BotApprovalId> =>
  Effect.map(randomUuidV4, (id) => BotApprovalId.make(id));
