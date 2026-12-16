// oxlint-disable-next-line effecttsgo/node-builtin-import -- sha256 摘要需在同步路径（缓存键/缺省文档）与测试中计算。
import * as NodeCrypto from "node:crypto";

import {
  type BotCallerTrust,
  type BotId,
  BotFailure,
  type BotMemoryDocument,
  type BotMemoryFile,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";

import * as ServerConfig from "../config.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";

const FILE_NAMES: Readonly<Record<BotMemoryFile, string>> = {
  soul: "SOUL.md",
  core_memory: "CORE_MEMORY.md",
  learnings: "LEARNINGS.md",
};

export const MEMORY_LIMITS: Readonly<Record<BotMemoryFile, number>> = {
  soul: 8 * 1024,
  core_memory: 32 * 1024,
  learnings: 32 * 1024,
};

/** 单条实用经验上限（按 Unicode 字符计）。 */
export const LEARNING_MAX_CHARS = 600;

const BOT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;

const encoder = new TextEncoder();

export const byteLength = (content: string): number => encoder.encode(content).byteLength;

/** 内容摘要：`sha256(content)` 前 16 位十六进制，供乐观并发与 UI 草稿校验。 */
export const revisionOf = (content: string): string =>
  NodeCrypto.createHash("sha256").update(content, "utf8").digest("hex").slice(0, 16);

const charLength = (content: string): number => [...content].length;

const pathInvalid = (message: string) => new BotFailure({ code: "path_invalid", message });

const ioFailure = (cause: unknown) =>
  new BotFailure({ code: "not_available", message: "记忆文件读写失败。", cause });

export class BotMemory extends Context.Service<
  BotMemory,
  {
    readonly readAll: (
      botId: BotId,
      trust: BotCallerTrust,
    ) => Effect.Effect<ReadonlyArray<BotMemoryDocument>, BotFailure>;
    readonly read: (
      botId: BotId,
      file: BotMemoryFile,
      trust: BotCallerTrust,
    ) => Effect.Effect<BotMemoryDocument | null, BotFailure>;
    readonly write: (input: {
      readonly botId: BotId;
      readonly file: BotMemoryFile;
      readonly content: string;
      readonly baseRevision?: string | undefined;
      readonly trust: BotCallerTrust;
    }) => Effect.Effect<BotMemoryDocument, BotFailure>;
    readonly appendLearning: (input: {
      readonly botId: BotId;
      readonly content: string;
      readonly trust: BotCallerTrust;
    }) => Effect.Effect<BotMemoryDocument, BotFailure>;
    readonly stats: (
      botId: BotId,
    ) => Effect.Effect<{ readonly bytes: number; readonly files: number }, BotFailure>;
    /** 递归删除 `stateDir/bots/<botId>/`；目录不存在视为成功。 */
    readonly removeDirectory: (botId: BotId) => Effect.Effect<boolean>;
  }
>()("t3/bot/BotMemory") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const botsRoot = path.join(config.stateDir, "bots");

  const directoryFor = (botId: BotId): Effect.Effect<string, BotFailure> => {
    if (!BOT_ID_PATTERN.test(botId)) {
      return Effect.fail(pathInvalid("Bot 标识不合法，拒绝访问记忆目录。"));
    }
    const directory = path.join(botsRoot, botId);
    return isWithinRoot(path, directory, botsRoot)
      ? Effect.succeed(directory)
      : Effect.fail(pathInvalid("记忆目录越界，拒绝访问。"));
  };

  const fileFor = (botId: BotId, file: BotMemoryFile): Effect.Effect<string, BotFailure> =>
    directoryFor(botId).pipe(
      Effect.flatMap((directory) => {
        const target = path.join(directory, FILE_NAMES[file]);
        return isWithinRoot(path, target, botsRoot)
          ? Effect.succeed(target)
          : Effect.fail(pathInvalid("记忆文件越界，拒绝访问。"));
      }),
    );

  const ensureDirectory = Effect.fn("BotMemory.ensureDirectory")(function* (directory: string) {
    yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });
    yield* fs.chmod(directory, 0o700).pipe(Effect.orElseSucceed(() => undefined));
  });

  const readContent = Effect.fn("BotMemory.readContent")(function* (target: string) {
    if (!(yield* fs.exists(target))) return null;
    return yield* fs.readFileString(target);
  });

  const documentOf = (
    botId: BotId,
    file: BotMemoryFile,
    content: string | null,
    updatedAt: DateTime.Utc | null,
    trust: BotCallerTrust,
  ): BotMemoryDocument => ({
    botId,
    file,
    content: content ?? "",
    bytes: byteLength(content ?? ""),
    updatedAt,
    writable: file === "learnings" || trust === "owner_direct",
    revision: revisionOf(content ?? ""),
  });

  const updatedAtOf = Effect.fn("BotMemory.updatedAtOf")(function* (target: string) {
    if (!(yield* fs.exists(target))) return null;
    const info = yield* fs.stat(target);
    return info.mtime._tag === "Some" ? DateTime.fromDateUnsafe(info.mtime.value) : null;
  });

  const read: BotMemory["Service"]["read"] = Effect.fn("BotMemory.read")(
    function* (botId, file, trust) {
      const target = yield* fileFor(botId, file);
      const content = yield* readContent(target);
      const updatedAt = yield* updatedAtOf(target);
      return content === null ? null : documentOf(botId, file, content, updatedAt, trust);
    },
    (effect) =>
      effect.pipe(Effect.catchTags({ PlatformError: (cause) => Effect.fail(ioFailure(cause)) })),
  );

  const readAll: BotMemory["Service"]["readAll"] = Effect.fn("BotMemory.readAll")(
    function* (botId, trust) {
      const documents: Array<BotMemoryDocument> = [];
      for (const file of ["soul", "core_memory", "learnings"] as const) {
        const document = yield* read(botId, file, trust);
        if (document !== null) documents.push(document);
      }
      return documents;
    },
  );

  const atomicWrite = Effect.fn("BotMemory.atomicWrite")(function* (
    target: string,
    content: string,
  ) {
    yield* ensureDirectory(path.dirname(target));
    const temp = `${target}.tmp-${yield* randomUuidV4}`;
    yield* Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* fs.open(temp, { flag: "w", mode: 0o600 });
          yield* handle.writeAll(encoder.encode(content));
          yield* handle.sync;
        }),
      );
      yield* fs.rename(temp, target);
    }).pipe(Effect.onError(() => fs.remove(temp).pipe(Effect.orElseSucceed(() => undefined))));
  });

  const rejectTooLarge = (file: BotMemoryFile, bytes: number) =>
    new BotFailure({
      code: "memory_too_large",
      message: `${FILE_NAMES[file]} 超过上限 ${MEMORY_LIMITS[file]} 字节（当前 ${bytes} 字节）。`,
    });

  const write: BotMemory["Service"]["write"] = Effect.fn("BotMemory.write")(
    function* (input) {
      // 委托运行只能 appendLearning：整篇覆写在并发任务间会互相覆盖，也绕过“只追加不可信参考”的边界。
      if (input.trust === "delegated") {
        return yield* new BotFailure({
          code: "permission_denied",
          message: "委托运行只能追加实用经验，不能整篇覆写记忆文件。",
        });
      }
      const bytes = byteLength(input.content);
      if (bytes > MEMORY_LIMITS[input.file]) {
        return yield* rejectTooLarge(input.file, bytes);
      }
      const target = yield* fileFor(input.botId, input.file);
      if (input.baseRevision !== undefined) {
        const current = (yield* readContent(target)) ?? "";
        if (revisionOf(current) !== input.baseRevision) {
          return yield* new BotFailure({
            code: "memory_conflict",
            message: "记忆文件已被其他会话修改，请重新载入后再保存。",
          });
        }
      }
      yield* atomicWrite(target, input.content);
      yield* Effect.logInfo("bot: 记忆已写入", {
        botId: input.botId,
        file: input.file,
        bytes,
      });
      return documentOf(input.botId, input.file, input.content, yield* DateTime.now, input.trust);
    },
    (effect) =>
      effect.pipe(Effect.catchTags({ PlatformError: (cause) => Effect.fail(ioFailure(cause)) })),
  );

  const appendLearning: BotMemory["Service"]["appendLearning"] = Effect.fn(
    "BotMemory.appendLearning",
  )(
    function* (input) {
      // 单次追加只对应一条记录：统一换行符并把正文压成单行，避免一条经验被拆成多行条目。
      const text = input.content
        .replace(/\r\n?/g, "\n")
        .replace(/\s*\n+\s*/g, " ")
        .trim();
      if (text.length === 0) {
        return yield* new BotFailure({
          code: "invalid_request",
          message: "实用经验内容不能为空。",
        });
      }
      if (charLength(text) > LEARNING_MAX_CHARS) {
        return yield* new BotFailure({
          code: "memory_too_large",
          message: `单条实用经验不得超过 ${LEARNING_MAX_CHARS} 字。`,
        });
      }
      const target = yield* fileFor(input.botId, "learnings");
      const current = (yield* readContent(target)) ?? "";
      const stamp = DateTime.formatIso(yield* DateTime.now);
      const entry = `- [${stamp}] ${text}`;
      const next = current.length === 0 ? entry : `${current.replace(/\n*$/, "")}\n${entry}`;
      const bytes = byteLength(next);
      if (bytes > MEMORY_LIMITS.learnings) {
        return yield* rejectTooLarge("learnings", bytes);
      }
      yield* atomicWrite(target, next);
      return documentOf(input.botId, "learnings", next, yield* DateTime.now, input.trust);
    },
    (effect) =>
      effect.pipe(Effect.catchTags({ PlatformError: (cause) => Effect.fail(ioFailure(cause)) })),
  );

  const stats: BotMemory["Service"]["stats"] = Effect.fn("BotMemory.stats")(
    function* (botId) {
      const directory = yield* directoryFor(botId);
      if (!(yield* fs.exists(directory))) return { bytes: 0, files: 0 };
      let bytes = 0;
      let files = 0;
      for (const name of Object.values(FILE_NAMES)) {
        const target = path.join(directory, name);
        if (!(yield* fs.exists(target))) continue;
        const info = yield* fs.stat(target);
        bytes += ByteSize.toNumberUnsafe(info.size);
        files += 1;
      }
      return { bytes, files };
    },
    (effect) =>
      effect.pipe(Effect.catchTags({ PlatformError: (cause) => Effect.fail(ioFailure(cause)) })),
  );

  const removeDirectory: BotMemory["Service"]["removeDirectory"] = Effect.fn(
    "BotMemory.removeDirectory",
  )(
    function* (botId) {
      const directory = yield* directoryFor(botId).pipe(
        Effect.match({ onFailure: () => null, onSuccess: (value) => value }),
      );
      if (directory === null) return false;
      if (!(yield* fs.exists(directory))) return true;
      return yield* fs.remove(directory, { recursive: true }).pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logWarning("bot: 记忆目录清理失败", { botId, cause }).pipe(Effect.as(false)),
        ),
      );
    },
    (effect) => effect.pipe(Effect.catchTags({ PlatformError: () => Effect.succeed(false) })),
  );

  return BotMemory.of({ readAll, read, write, appendLearning, stats, removeDirectory });
});

export const layer = Layer.effect(BotMemory, make);
