// oxlint-disable effecttsgo/node-builtin-import -- 测试夹具创建并清理临时 SQLite 文件。
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";
import {
  type Bot,
  BotApprovalId,
  type BotDeleteApproval,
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

it.effect("首次打开创建四张表、索引、user_version=1 与 WAL 模式", () =>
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
        return { tables, indexes, version, journal };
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
    expect(structure.version?.user_version).toBe(1);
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
