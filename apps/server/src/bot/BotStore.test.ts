// oxlint-disable effecttsgo/node-builtin-import -- 测试夹具创建并清理临时 SQLite 文件。
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";
import {
  type Bot,
  Bot as BotSchema,
  BotApprovalId,
  type BotDeleteApproval,
  BotAvatarRevision,
  BotId,
  type BotRun,
  BotRunId,
  type BotSlug,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as BotStore from "./BotStore.ts";

const NOW = DateTime.makeUnsafe("2026-12-16T00:00:00.000Z");

const bot = (
  id: string,
  slug: string,
  role: Bot["role"],
  boundProjectId: string | null = null,
): Bot => ({
  id: BotId.make(id),
  slug: slug as BotSlug,
  name: `Bot ${slug}`,
  role,
  description: "",
  enabled: true,
  boundProjectId: boundProjectId === null ? null : ProjectId.make(boundProjectId),
  providerInstanceId: "claude" as Bot["providerInstanceId"],
  model: "claude-sonnet-5-5",
  options: [],
  runtimeMode: "approval-required",
  interactionMode: "default",
  mcpServers: [],
  exclusiveMcpServers: [],
  homeThreadId: null,
  avatar: { kind: "default" },
  createdBy: "user",
  createdAt: NOW,
  updatedAt: NOW,
});

const run = (id: string, botId: Bot["id"], createdAt: DateTime.Utc): BotRun => ({
  id: BotRunId.make(id),
  botId,
  threadId: ThreadId.make(`thread-${id}`),
  callerKind: "thread",
  callerThreadId: ThreadId.make("caller-thread"),
  callerBotId: null,
  task: `task ${id}`,
  status: "completed",
  resultPreview: null,
  error: null,
  createdAt,
  startedAt: null,
  finishedAt: null,
});

const approval = (
  id: string,
  targetBotId: Bot["id"],
  requestedByBotId: Bot["id"],
): BotDeleteApproval => ({
  id: BotApprovalId.make(id),
  targetBotId,
  requestedByBotId,
  reason: "清理",
  status: "pending",
  createdAt: NOW,
  resolvedAt: null,
});

const layerFor = (filename: string) =>
  BotStore.layerWithClient.pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename })));

const withStore = <A, E>(
  filename: string,
  effect: Effect.Effect<A, E, BotStore.BotStore | SqlClient.SqlClient>,
) => effect.pipe(Effect.provide(layerFor(filename)));

const tempDb = Effect.acquireRelease(
  Effect.promise(() =>
    NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-bot-store-")).then((dir) =>
      NodePath.join(dir, "bot.sqlite"),
    ),
  ),
  (filename) => Effect.promise(() => NodeFSP.rm(NodePath.dirname(filename), { recursive: true })),
);

it.effect("首次打开创建四张表、索引、user_version=2 与 WAL 模式", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const structure = yield* withStore(
      filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const tables = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'bot%' ORDER BY name
        `;
        const indexes = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'bot%' ORDER BY name
        `;
        const [version] = yield* sql<{ readonly user_version: number }>`PRAGMA user_version`;
        const [journal] = yield* sql<{ readonly journal_mode: string }>`PRAGMA journal_mode`;
        const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bots)`;
        return { tables, indexes, version, journal, columns };
      }),
    ).pipe(Effect.scoped);

    expect(structure.tables.map((row) => row.name)).toEqual([
      "bot_delete_approvals",
      "bot_runs",
      "bot_thread_bindings",
      "bots",
    ]);
    expect(structure.indexes.map((row) => row.name)).toEqual(
      expect.arrayContaining([
        "bots_slug",
        "bots_single_secretary",
        "bots_project_unique",
        "bot_bindings_home",
        "bot_delete_approvals_pending",
      ]),
    );
    expect(structure.version?.user_version).toBe(2);
    expect(structure.columns.map((column) => column.name)).toContain("avatar_json");
    expect(structure.journal?.journal_mode).toBe("wal");

    const again = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        return yield* store.listBots({ includeDisabled: true });
      }),
    ).pipe(Effect.scoped);
    expect(again).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("秘书全局唯一、项目 Bot 每项目唯一", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const result = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        yield* store.insertBot(bot("bot-sec", "secretary", "secretary"));
        const secondSecretary = yield* store
          .insertBot(bot("bot-sec2", "secretary-2", "secretary"))
          .pipe(Effect.result);

        yield* store.insertBot(bot("bot-proj", "project-a", "project", "project:1"));
        const secondProject = yield* store
          .insertBot(bot("bot-proj2", "project-b", "project", "project:1"))
          .pipe(Effect.result);

        return { secondSecretary, secondProject };
      }),
    ).pipe(Effect.scoped);

    expect(result.secondSecretary._tag).toBe("Failure");
    if (result.secondSecretary._tag === "Failure") {
      expect(result.secondSecretary.failure.code).toBe("secretary_exists");
    }
    if (result.secondProject._tag === "Failure") {
      expect(result.secondProject.failure.code).toBe("project_bot_exists");
    } else {
      expect.unreachable("同一项目的第二个项目 Bot 应被拒绝");
    }
  }).pipe(Effect.scoped),
);

it.effect("同一目标不得重复挂起 pending 审批", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const result = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        const secretary = bot("bot-sec", "secretary", "secretary");
        const target = bot("bot-spec", "colab", "specialist");
        yield* store.insertBot(secretary);
        yield* store.insertBot(target);
        yield* store.insertApproval(approval("app-1", target.id, secretary.id));
        const duplicate = yield* store
          .insertApproval(approval("app-2", target.id, secretary.id))
          .pipe(Effect.result);
        yield* store.resolveApproval({
          approvalId: approval("app-1", target.id, secretary.id).id,
          status: "rejected",
          resolvedAt: NOW,
        });
        const afterResolve = yield* store
          .insertApproval(approval("app-3", target.id, secretary.id))
          .pipe(Effect.result);
        return { duplicate, afterResolve };
      }),
    ).pipe(Effect.scoped);

    if (result.duplicate._tag === "Failure") {
      expect(result.duplicate.failure.code).toBe("approval_pending");
    } else {
      expect.unreachable("重复挂起 pending 审批应被拒绝");
    }
    expect(result.afterResolve._tag).toBe("Success");
  }).pipe(Effect.scoped),
);

it.effect("listRuns 按 (created_at, run_id) 倒序游标分页，无重复无漏行", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const pages = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        const owner = bot("bot-owner", "owner", "specialist");
        yield* store.insertBot(owner);
        const sameTime = DateTime.makeUnsafe("2026-12-16T01:00:00.000Z");
        for (const id of ["r1", "r2", "r3", "r4", "r5"]) {
          yield* store.insertRun(run(id, owner.id, sameTime));
        }
        yield* store.insertRun(
          run("r0", owner.id, DateTime.makeUnsafe("2026-12-16T00:00:00.000Z")),
        );
        const first = yield* store.listRuns({ botId: owner.id, limit: 2 });
        const second = yield* store.listRuns({
          botId: owner.id,
          limit: 2,
          before: first.nextBefore ?? undefined,
        });
        const third = yield* store.listRuns({
          botId: owner.id,
          limit: 2,
          before: second.nextBefore ?? undefined,
        });
        return [first, second, third] as const;
      }),
    ).pipe(Effect.scoped);

    const ids = pages.flatMap((page) => page.runs.map((entry) => entry.id));
    expect(ids).toEqual(["r5", "r4", "r3", "r2", "r1", "r0"]);
    expect(new Set(ids).size).toBe(6);
    expect(pages[2]?.nextBefore).toBeNull();
  }).pipe(Effect.scoped),
);

const createV1Database = (filename: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.unsafe(`CREATE TABLE bots (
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
      home_thread_id TEXT,
      created_by TEXT NOT NULL CHECK (created_by IN ('user','secretary')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (role <> 'project' OR bound_project_id IS NOT NULL),
      CHECK (role = 'project' OR bound_project_id IS NULL)
    )`);
    yield* sql.unsafe(
      `INSERT INTO bots (
        bot_id, slug, name, role, description, enabled, bound_project_id,
        provider_instance_id, model, options_json, runtime_mode, interaction_mode,
        mcp_servers_json, exclusive_mcp_servers_json, home_thread_id,
        created_by, created_at, updated_at
      ) VALUES (
        'bot-legacy', 'legacy', '旧库 Bot', 'specialist', '', 1, NULL,
        'claude', 'claude-sonnet-5-5', '[]', 'approval-required', 'default',
        '[]', '[]', NULL, 'user', '2026-12-16T00:00:00.000Z', '2026-12-16T00:00:00.000Z'
      )`,
    );
    yield* sql.unsafe("PRAGMA user_version = 1");
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename })), Effect.scoped);

it.effect("v1 数据库平滑升级到 v2，缺 avatar 键与损坏 avatar_json 均回落默认态", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    yield* createV1Database(filename);
    const result = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        const sql = yield* SqlClient.SqlClient;
        const [version] = yield* sql<{ readonly user_version: number }>`PRAGMA user_version`;
        const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bots)`;
        const migrated = yield* store.listBots({ includeDisabled: true });
        yield* sql.unsafe("UPDATE bots SET avatar_json = ? WHERE bot_id = ?", [
          "{broken",
          "bot-legacy",
        ]);
        const brokenJson = yield* store.getBot(BotId.make("bot-legacy"));
        yield* sql.unsafe("UPDATE bots SET avatar_json = ? WHERE bot_id = ?", [
          JSON.stringify({ kind: "custom", revision: "zz", mimeType: "image/png" }),
          "bot-legacy",
        ]);
        const invalidShape = yield* store.getBot(BotId.make("bot-legacy"));
        yield* sql.unsafe("UPDATE bots SET avatar_json = ? WHERE bot_id = ?", [
          JSON.stringify({ kind: "preset", mascot: "owl", accent: "warning" }),
          "bot-legacy",
        ]);
        const preset = yield* store.getBot(BotId.make("bot-legacy"));
        return {
          version,
          columns: columns.map((column) => column.name),
          migrated,
          brokenJson,
          invalidShape,
          preset,
        };
      }),
    ).pipe(Effect.scoped);

    expect(result.version?.user_version).toBe(2);
    expect(result.columns).toContain("avatar_json");
    expect(result.migrated).toHaveLength(1);
    expect(result.migrated[0]?.name).toBe("旧库 Bot");
    expect(result.migrated[0]?.avatar).toEqual({ kind: "default" });
    expect(result.brokenJson?.avatar).toEqual({ kind: "default" });
    expect(result.invalidShape?.avatar).toEqual({ kind: "default" });
    expect(result.preset?.avatar).toEqual({ kind: "preset", mascot: "owl", accent: "warning" });
  }).pipe(Effect.scoped),
);

const decodeBotSchema = Schema.decodeUnknownEffect(BotSchema);
const encodeBotSchema = Schema.encodeEffect(BotSchema);

it.effect("updateBotHomeThread 只更新 home_thread_id 与 updated_at，不回写覆盖其他列", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const result = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* BotStore.BotStore;
        const existing = bot("bot-home", "home", "specialist");
        yield* store.insertBot(existing);
        yield* store.updateBot({
          ...existing,
          name: "并发改名",
          avatar: {
            kind: "custom",
            revision: BotAvatarRevision.make("0123456789abcdef"),
            mimeType: "image/png",
          },
          updatedAt: DateTime.makeUnsafe("2026-12-16T00:01:00.000Z"),
        });
        const threadId = ThreadId.make("home-thread");
        yield* store.updateBotHomeThread({
          botId: existing.id,
          homeThreadId: threadId,
          updatedAt: DateTime.makeUnsafe("2026-12-16T00:02:00.000Z"),
        });
        const afterBind = yield* store.getBot(existing.id);
        yield* store.updateBotHomeThread({
          botId: existing.id,
          homeThreadId: null,
          updatedAt: DateTime.makeUnsafe("2026-12-16T00:03:00.000Z"),
        });
        const afterClear = yield* store.getBot(existing.id);
        return { afterBind, afterClear };
      }),
    ).pipe(Effect.scoped);

    const expectedAvatar = {
      kind: "custom" as const,
      revision: BotAvatarRevision.make("0123456789abcdef"),
      mimeType: "image/png" as const,
    };
    expect(result.afterBind?.homeThreadId).toBe(ThreadId.make("home-thread"));
    expect(result.afterBind?.name).toBe("并发改名");
    expect(result.afterBind?.avatar).toEqual(expectedAvatar);
    expect(DateTime.formatIso(result.afterBind!.updatedAt)).toBe("2026-12-16T00:02:00.000Z");
    expect(result.afterClear?.homeThreadId).toBeNull();
    expect(result.afterClear?.name).toBe("并发改名");
    expect(result.afterClear?.avatar).toEqual(expectedAvatar);
    expect(DateTime.formatIso(result.afterClear!.updatedAt)).toBe("2026-12-16T00:03:00.000Z");
  }).pipe(Effect.scoped),
);

it.effect("Bot 契约中缺 avatar 键解码为默认态，编码结果包含 avatar", () =>
  Effect.gen(function* () {
    const legacy = { ...bot("bot-schema", "schema", "specialist") } as Record<string, unknown>;
    delete legacy.avatar;
    const decoded = yield* decodeBotSchema(legacy);
    expect(decoded.avatar).toEqual({ kind: "default" });
    const encoded = yield* encodeBotSchema(decoded);
    expect((encoded as Record<string, unknown>).avatar).toEqual({ kind: "default" });
  }),
);
