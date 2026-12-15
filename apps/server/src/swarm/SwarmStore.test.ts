// oxlint-disable effecttsgo/node-builtin-import -- test fixtures create and clean a temporary SQLite file.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";
import {
  type Swarm,
  type SwarmMember,
  SwarmId,
  SwarmMemberId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SwarmStore from "./SwarmStore.ts";

const NOW = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");

const swarm = (id: string, parentThreadId: string, status: Swarm["status"] = "active"): Swarm => ({
  id: SwarmId.make(id),
  parentThreadId: ThreadId.make(parentThreadId),
  projectId: ProjectId.make("project"),
  title: `Swarm ${id}`,
  status,
  budget: { maxTurns: 40, pairPingPong: 3, maxMembers: 12 },
  totalTurnsUsed: 0,
  haltedReason: null,
  createdAt: NOW,
  updatedAt: NOW,
});

const member = (id: string, swarmId: string, name: string): SwarmMember => ({
  id: SwarmMemberId.make(id),
  swarmId: SwarmId.make(swarmId),
  name,
  preset: "backend",
  role: "implementation",
  providerInstanceId: "opencode" as SwarmMember["providerInstanceId"],
  model: "magpie/group/deepseek-v4.1-flash",
  options: [{ id: "variant", value: "high" }],
  workspace: "inherit",
  worktreePath: null,
  childThreadId: null,
  status: "pending",
  createdBy: "coordinator",
  turnsUsed: 0,
  lastActiveAt: null,
});

const layerFor = (filename: string) =>
  SwarmStore.layerWithClient.pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename })));

const withStore = <A, E>(
  filename: string,
  effect: Effect.Effect<A, E, SwarmStore.SwarmStore | SqlClient.SqlClient>,
) => effect.pipe(Effect.provide(layerFor(filename)));

const tempDb = Effect.acquireRelease(
  Effect.promise(() =>
    NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-swarm-store-")).then((dir) =>
      NodePath.join(dir, "swarm.sqlite"),
    ),
  ),
  (filename) => Effect.promise(() => NodeFSP.rm(NodePath.dirname(filename), { recursive: true })),
);

it.effect("first open creates four tables, indexes and user_version 3", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const structure = yield* withStore(
      filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const tables = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'swarm%' ORDER BY name
        `;
        const indexes = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'swarm%' ORDER BY name
        `;
        const [version] = yield* sql<{ readonly user_version: number }>`PRAGMA user_version`;
        const [journal] = yield* sql<{ readonly journal_mode: string }>`PRAGMA journal_mode`;
        const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(swarm_members)`;
        return {
          tables: tables.map((row) => row.name),
          indexes,
          version,
          journal,
          columns,
        } as const;
      }),
    ).pipe(Effect.scoped);
    expect(structure.tables).toEqual([
      "swarm_members",
      "swarm_messages",
      "swarm_overview",
      "swarms",
    ]);
    expect(structure.indexes.map((row) => row.name)).toEqual(
      expect.arrayContaining([
        "swarm_members_name",
        "swarm_members_thread",
        "swarm_messages_seq",
        "swarms_active_parent",
      ]),
    );
    expect(structure.version?.user_version).toBe(3);
    expect(structure.journal?.journal_mode).toBe("wal");
    expect(structure.columns.map((column) => column.name)).toEqual(
      expect.arrayContaining([
        "last_delivered_seq",
        "base_ref",
        "forked_from",
        "merge_started_at",
        "merged_at",
      ]),
    );

    // A second open on the same file is idempotent.
    const again = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        return yield* store.listSwarms({});
      }),
    );
    expect(again).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("message seq is monotonic per swarm and independent across swarms", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const result = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        yield* store.insertSwarm(swarm("s1", "t1"), 0);
        yield* store.insertSwarm(swarm("s2", "t2"), 0);
        const first = yield* store.appendMessage({
          swarmId: SwarmId.make("s1"),
          sender: "coordinator",
          memberId: null,
          mentions: [],
          body: "a",
          kind: "chat",
          autoMirrored: false,
        });
        const second = yield* store.appendMessage({
          swarmId: SwarmId.make("s1"),
          sender: "coordinator",
          memberId: null,
          mentions: [],
          body: "b",
          kind: "chat",
          autoMirrored: false,
        });
        const other = yield* store.appendMessage({
          swarmId: SwarmId.make("s2"),
          sender: "coordinator",
          memberId: null,
          mentions: [],
          body: "c",
          kind: "chat",
          autoMirrored: false,
        });
        return { first, second, other };
      }),
    );
    expect([result.first.seq, result.second.seq, result.other.seq]).toEqual([1, 2, 1]);
  }).pipe(Effect.scoped),
);

it.effect("unique indexes reject a second live swarm per thread and duplicate names", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const outcome = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        yield* store.insertSwarm(swarm("s1", "parent"), 0);
        const duplicateParent = yield* Effect.exit(store.insertSwarm(swarm("s2", "parent"), 0));
        yield* store.insertMembers([member("m1", "s1", "alpha")], 0);
        const duplicateName = yield* Effect.flip(
          store.insertMembers([member("m2", "s1", "alpha")], 0),
        );
        return { duplicateParent, duplicateName };
      }),
    );
    expect(Exit.isFailure(outcome.duplicateParent)).toBe(true);
    expect(outcome.duplicateName).toMatchObject({ _tag: "SwarmFailure", code: "name_taken" });
  }).pipe(Effect.scoped),
);

it.effect("deleting a swarm cascades to members, messages and overview", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const result = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        yield* store.insertSwarm(swarm("s1", "parent"), 0);
        yield* store.insertMembers([member("m1", "s1", "alpha")], 0);
        yield* store.appendMessage({
          swarmId: SwarmId.make("s1"),
          sender: "coordinator",
          memberId: null,
          mentions: [],
          body: "hello",
          kind: "chat",
          autoMirrored: false,
        });
        yield* store.upsertOverview({ swarmId: SwarmId.make("s1"), goalMarkdown: "goal" });
        yield* store.deleteSwarm(SwarmId.make("s1"));
        return {
          members: yield* store.listMembers(SwarmId.make("s1")),
          messages: yield* store.readMessages({ swarmId: SwarmId.make("s1"), afterSeq: 0 }),
          overview: yield* store.getOverview(SwarmId.make("s1")),
        };
      }),
    );
    expect(result.members).toEqual([]);
    expect(result.messages).toEqual([]);
    expect(result.overview).toBeNull();
  }).pipe(Effect.scoped),
);

it.effect("readMessages returns only later seqs in order, bounded by limit", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const result = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        yield* store.insertSwarm(swarm("s1", "parent"), 0);
        for (const body of ["one", "two", "three", "four"]) {
          yield* store.appendMessage({
            swarmId: SwarmId.make("s1"),
            sender: "coordinator",
            memberId: null,
            mentions: [],
            body,
            kind: "chat",
            autoMirrored: false,
          });
        }
        return {
          afterOne: yield* store.readMessages({ swarmId: SwarmId.make("s1"), afterSeq: 1 }),
          limited: yield* store.readMessages({
            swarmId: SwarmId.make("s1"),
            afterSeq: 0,
            limit: 2,
          }),
        };
      }),
    );
    expect(result.afterOne.map((message) => message.body)).toEqual(["two", "three", "four"]);
    expect(result.limited.map((message) => message.body)).toEqual(["one", "two"]);
  }).pipe(Effect.scoped),
);

it.effect("upsertOverview starts at revision 1 and increments on update", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const revisions = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        yield* store.insertSwarm(swarm("s1", "parent"), 0);
        const first = yield* store.upsertOverview({
          swarmId: SwarmId.make("s1"),
          goalMarkdown: "first",
        });
        const second = yield* store.upsertOverview({
          swarmId: SwarmId.make("s1"),
          goalMarkdown: "second",
        });
        return [first.revision, second.revision, second.goalMarkdown] as const;
      }),
    );
    expect(revisions).toEqual([1, 2, "second"]);
  }).pipe(Effect.scoped),
);

it.effect("overview timelines accept ISO strings and round-trip as dates", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const timeline = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        yield* store.insertSwarm(swarm("s1", "parent"), 0);
        yield* store.upsertOverview({
          swarmId: SwarmId.make("s1"),
          timeline: [
            {
              at: DateTime.makeUnsafe("2026-12-14T10:00:00.000Z"),
              kind: "note",
              path: "/tmp/a.png",
            },
          ],
        });
        const overview = yield* store.getOverview(SwarmId.make("s1"));
        return overview?.timeline ?? [];
      }),
    );
    expect(timeline[0]?.path).toBe("/tmp/a.png");
    expect(DateTime.formatIso(timeline[0]?.at ?? DateTime.makeUnsafe("1970-01-01T00:00:00Z"))).toBe(
      "2026-12-14T10:00:00.000Z",
    );
  }).pipe(Effect.scoped),
);

const createV2Database = (filename: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.unsafe(`CREATE TABLE swarms (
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
    )`);
    yield* sql.unsafe(`CREATE TABLE swarm_members (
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
      created_at TEXT NOT NULL,
      last_delivered_seq INTEGER NOT NULL DEFAULT 0
    )`);
    yield* sql.unsafe(
      `INSERT INTO swarms (swarm_id, parent_thread_id, project_id, title, status, created_at, updated_at)
       VALUES ('s1', 'parent', 'project', '旧库', 'active', '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z')`,
    );
    yield* sql.unsafe(
      `INSERT INTO swarm_members (member_id, swarm_id, name, role, provider_instance_id, model, workspace_mode, child_thread_id, status, created_by, created_at)
       VALUES ('m1', 's1', 'docs', 'design', 'opencode', 'magpie/workbuddy/glm-5.4', 'inherit', 'thread:docs', 'waiting', 'coordinator', '2026-12-14T00:00:00.000Z')`,
    );
    yield* sql.unsafe("PRAGMA user_version = 2");
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename })), Effect.scoped);

it.effect("v2 数据库升级到 v3 后旧成员可读且新列为空，重复迁移幂等", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    yield* createV2Database(filename);
    const result = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        const sql = yield* SqlClient.SqlClient;
        const before = yield* store.listMembers(SwarmId.make("s1"));
        yield* store.migrate;
        yield* store.migrate;
        const [version] = yield* sql<{ readonly user_version: number }>`PRAGMA user_version`;
        const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(swarm_members)`;
        const after = yield* store.listMembers(SwarmId.make("s1"));
        return { before, after, version, columns };
      }),
    );
    expect(result.version?.user_version).toBe(3);
    expect(result.columns.map((column) => column.name)).toEqual(
      expect.arrayContaining(["base_ref", "forked_from", "merge_started_at", "merged_at"]),
    );
    expect(result.before).toMatchObject([
      {
        id: "m1",
        name: "docs",
        status: "waiting",
        baseRef: null,
        forkedFrom: null,
        mergeStartedAt: null,
        mergedAt: null,
      },
    ]);
    expect(result.after).toEqual(result.before);
  }).pipe(Effect.scoped),
);

it.effect("updateMember 写入模型、基线、fork 来源与合流时间", () =>
  Effect.gen(function* () {
    const filename = yield* tempDb;
    const memberResult = yield* withStore(
      filename,
      Effect.gen(function* () {
        const store = yield* SwarmStore.SwarmStore;
        yield* store.insertSwarm(swarm("s1", "parent"), 0);
        yield* store.insertMembers([member("m1", "s1", "alpha")], 0);
        const at = DateTime.makeUnsafe("2026-12-14T05:00:00.000Z");
        yield* store.updateMember({
          memberId: SwarmMemberId.make("m1"),
          providerInstanceId: "codex" as SwarmMember["providerInstanceId"],
          model: "gpt-6.2-sol",
          options: [{ id: "reasoningEffort", value: "high" }],
          baseRef: "main",
          forkedFrom: "docs",
          mergeStartedAt: at,
          mergedAt: at,
        });
        return (yield* store.listMembers(SwarmId.make("s1")))[0];
      }),
    );
    expect(memberResult).toMatchObject({
      providerInstanceId: "codex",
      model: "gpt-6.2-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
      baseRef: "main",
      forkedFrom: "docs",
    });
    expect(
      DateTime.formatIso(
        memberResult?.mergeStartedAt ?? DateTime.makeUnsafe("1970-01-01T00:00:00Z"),
      ),
    ).toBe("2026-12-14T05:00:00.000Z");
    expect(
      DateTime.formatIso(memberResult?.mergedAt ?? DateTime.makeUnsafe("1970-01-01T00:00:00Z")),
    ).toBe("2026-12-14T05:00:00.000Z");
  }).pipe(Effect.scoped),
);
