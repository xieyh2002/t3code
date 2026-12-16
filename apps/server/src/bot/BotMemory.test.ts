import { expect, it } from "@effect/vitest";
import { BotId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as NodeServices from "@effect/platform-node/NodeServices";

import * as ServerConfig from "../config.ts";
import * as BotMemory from "./BotMemory.ts";

const runWithMemory = <A, E>(
  body: Effect.Effect<
    A,
    E,
    BotMemory.BotMemory | ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-memory-" });
    return yield* body.pipe(
      Effect.provide(
        BotMemory.layer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
          Layer.provide(Layer.succeed(FileSystem.FileSystem, fs)),
        ),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer));

const BOT_A = BotId.make("bot-a");

it.effect("拒绝路径穿越的 Bot 标识", () =>
  runWithMemory(
    Effect.gen(function* () {
      const memory = yield* BotMemory.BotMemory;
      const result = yield* memory
        .write({
          botId: BotId.make("../escape"),
          file: "soul",
          content: "evil",
          trust: "owner_direct",
        })
        .pipe(Effect.result);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(result.failure.code).toBe("path_invalid");
    }),
  ),
);

it.effect("原子写入后内容可读且不残留临时文件", () =>
  runWithMemory(
    Effect.gen(function* () {
      const memory = yield* BotMemory.BotMemory;
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const written = yield* memory.write({
        botId: BOT_A,
        file: "soul",
        content: "边界与人格",
        trust: "owner_direct",
      });
      expect(written.bytes).toBe(BotMemory.byteLength("边界与人格"));
      expect(written.revision).toBe(BotMemory.revisionOf("边界与人格"));
      const read = yield* memory.read(BOT_A, "soul", "owner_direct");
      expect(read?.content).toBe("边界与人格");
      const entries = yield* fs.readDirectory(path.join(config.stateDir, "bots", "bot-a"));
      expect(entries.some((name) => name.includes(".tmp-"))).toBe(false);
    }),
  ),
);

it.effect("超过 8KB 的 SOUL 与超过 32KB 的核心记忆被拒绝", () =>
  runWithMemory(
    Effect.gen(function* () {
      const memory = yield* BotMemory.BotMemory;
      const tooBigSoul = yield* memory
        .write({
          botId: BOT_A,
          file: "soul",
          content: "a".repeat(8 * 1024 + 1),
          trust: "owner_direct",
        })
        .pipe(Effect.result);
      expect(tooBigSoul._tag === "Failure" ? tooBigSoul.failure.code : "ok").toBe(
        "memory_too_large",
      );
      const tooBigCore = yield* memory
        .write({
          botId: BOT_A,
          file: "core_memory",
          content: "b".repeat(32 * 1024 + 1),
          trust: "owner_direct",
        })
        .pipe(Effect.result);
      expect(tooBigCore._tag === "Failure" ? tooBigCore.failure.code : "ok").toBe(
        "memory_too_large",
      );
    }),
  ),
);

it.effect("实用经验带 ISO 时间戳追加，单条超过 600 字被拒绝", () =>
  runWithMemory(
    Effect.gen(function* () {
      const memory = yield* BotMemory.BotMemory;
      const first = yield* memory.appendLearning({
        botId: BOT_A,
        content: "先读后写。",
        trust: "delegated",
      });
      const second = yield* memory.appendLearning({
        botId: BOT_A,
        content: "失败即回滚。",
        trust: "delegated",
      });
      const lines = second.content.split("\n");
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/^- \[\d{4}-\d{2}-\d{2}T[^\]]+Z\] 先读后写。$/);
      expect(lines[1]).toMatch(/^- \[\d{4}-\d{2}-\d{2}T[^\]]+Z\] 失败即回滚。$/);
      expect(first.content).not.toBe(second.content);

      const tooLong = yield* memory
        .appendLearning({
          botId: BOT_A,
          content: "字".repeat(601),
          trust: "owner_direct",
        })
        .pipe(Effect.result);
      expect(tooLong._tag === "Failure" ? tooLong.failure.code : "ok").toBe("memory_too_large");
    }),
  ),
);

it.effect("LEARNINGS 超过 32KB 时拒绝追加且不改写历史", () =>
  runWithMemory(
    Effect.gen(function* () {
      const memory = yield* BotMemory.BotMemory;
      const big = yield* memory.write({
        botId: BOT_A,
        file: "learnings",
        content: "x".repeat(32 * 1024 - 10),
        trust: "owner_direct",
      });
      const added = yield* memory
        .appendLearning({
          botId: BOT_A,
          content: "追加一条会超限的经验。",
          trust: "owner_direct",
        })
        .pipe(Effect.result);
      expect(added._tag === "Failure" ? added.failure.code : "ok").toBe("memory_too_large");
      const read = yield* memory.read(BOT_A, "learnings", "owner_direct");
      expect(read?.revision).toBe(big.revision);
      expect(read?.content).toBe("x".repeat(32 * 1024 - 10));
    }),
  ),
);

it.effect("baseRevision 不匹配返回 memory_conflict 且不写盘", () =>
  runWithMemory(
    Effect.gen(function* () {
      const memory = yield* BotMemory.BotMemory;
      const initial = yield* memory.write({
        botId: BOT_A,
        file: "core_memory",
        content: "第一版",
        trust: "owner_direct",
      });
      const updated = yield* memory.write({
        botId: BOT_A,
        file: "core_memory",
        content: "第二版",
        baseRevision: initial.revision,
        trust: "owner_direct",
      });
      expect(updated.revision).toBe(BotMemory.revisionOf("第二版"));

      const conflict = yield* memory
        .write({
          botId: BOT_A,
          file: "core_memory",
          content: "来自旧草稿",
          baseRevision: initial.revision,
          trust: "owner_direct",
        })
        .pipe(Effect.result);
      expect(conflict._tag === "Failure" ? conflict.failure.code : "ok").toBe("memory_conflict");
      const read = yield* memory.read(BOT_A, "core_memory", "owner_direct");
      expect(read?.content).toBe("第二版");
      expect(read?.writable).toBe(true);
    }),
  ),
);

it.effect("委托运行写核心记忆与人格被硬拒绝，可追加实用经验", () =>
  runWithMemory(
    Effect.gen(function* () {
      const memory = yield* BotMemory.BotMemory;
      const core = yield* memory
        .write({ botId: BOT_A, file: "core_memory", content: "偷写", trust: "delegated" })
        .pipe(Effect.result);
      expect(core._tag === "Failure" ? core.failure.code : "ok").toBe("permission_denied");
      const soul = yield* memory
        .write({ botId: BOT_A, file: "soul", content: "改人格", trust: "delegated" })
        .pipe(Effect.result);
      expect(soul._tag === "Failure" ? soul.failure.code : "ok").toBe("permission_denied");
      const learning = yield* memory
        .appendLearning({ botId: BOT_A, content: "可复用技巧", trust: "delegated" })
        .pipe(Effect.result);
      expect(learning._tag).toBe("Success");
      const direct = yield* memory
        .write({ botId: BOT_A, file: "core_memory", content: "直聊写入", trust: "owner_direct" })
        .pipe(Effect.result);
      expect(direct._tag).toBe("Success");
    }),
  ),
);

it.effect("委托运行禁止整篇覆写 LEARNINGS，跨行追加仍只产生单条记录", () =>
  runWithMemory(
    Effect.gen(function* () {
      const memory = yield* BotMemory.BotMemory;
      const overwrite = yield* memory
        .write({
          botId: BOT_A,
          file: "learnings",
          content: "整篇覆盖",
          trust: "delegated",
        })
        .pipe(Effect.result);
      expect(overwrite._tag === "Failure" ? overwrite.failure.code : "ok").toBe(
        "permission_denied",
      );
      const appended = yield* memory.appendLearning({
        botId: BOT_A,
        content: "第一行\r\n第二行\n第三行",
        trust: "delegated",
      });
      const lines = appended.content.split("\n");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("第一行 第二行 第三行");
    }),
  ),
);
