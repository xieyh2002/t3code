// oxlint-disable effecttsgo/node-builtin-import -- 头像需要 sha256、随机临时名与同目录原子 rename，这些是文件系统边界。
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  BOT_AVATAR_MAX_BYTES,
  type BotAvatarMimeType,
  BotAvatarRevision,
  BotFailure,
  type BotId,
} from "@t3tools/contracts";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";

import { parseBase64DataUrl } from "../imageMime.ts";

const BOT_AVATAR_MAX_DIMENSION = 2048;
const BOT_AVATAR_REVISION_PATTERN = /^[0-9a-f]{16}$/;
const BOT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const MAX_BASE64_LENGTH = Math.ceil(BOT_AVATAR_MAX_BYTES / 3) * 4;

const MIME_EXTENSION: Readonly<Record<BotAvatarMimeType, "png" | "jpg" | "webp">> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export interface ParsedBotAvatar {
  readonly revision: BotAvatarRevision;
  readonly mimeType: BotAvatarMimeType;
  readonly bytes: Uint8Array;
}

export type ParseBotAvatarResult =
  | { readonly ok: true; readonly avatar: ParsedBotAvatar }
  | { readonly ok: false; readonly message: string };

const isSupportedMimeType = (value: string | null): value is BotAvatarMimeType =>
  value === "image/png" || value === "image/jpeg" || value === "image/webp";

const botAvatarExtension = (mimeType: BotAvatarMimeType): "png" | "jpg" | "webp" =>
  MIME_EXTENSION[mimeType];

export const botAvatarFileName = (
  revision: BotAvatarRevision,
  mimeType: BotAvatarMimeType,
): string => `avatar-${revision}.${botAvatarExtension(mimeType)}`;

export const botAvatarPath = (input: {
  readonly stateDir: string;
  readonly botId: BotId;
  readonly revision: BotAvatarRevision;
  readonly mimeType: BotAvatarMimeType;
}): string | null => {
  if (
    !BOT_ID_PATTERN.test(input.botId) ||
    !BOT_AVATAR_REVISION_PATTERN.test(input.revision) ||
    !Object.hasOwn(MIME_EXTENSION, input.mimeType)
  ) {
    return null;
  }
  const directory = NodePath.join(input.stateDir, "bots", input.botId);
  const fileName = botAvatarFileName(input.revision, input.mimeType);
  const target = NodePath.join(directory, fileName);
  if (NodePath.dirname(target) !== directory || NodePath.basename(target) !== fileName) {
    return null;
  }
  return target;
};

export function parseBotAvatarDataUrl(dataUrl: string): ParseBotAvatarResult {
  const parsed = parseBase64DataUrl(dataUrl);
  if (parsed === null) {
    return { ok: false, message: "头像图片不是有效的 base64 data URL。" };
  }
  if (parsed.base64.length > MAX_BASE64_LENGTH) {
    return {
      ok: false,
      message: `头像图片不能超过 ${BOT_AVATAR_MAX_BYTES} 字节。`,
    };
  }
  const bytes = Buffer.from(parsed.base64, "base64");
  if (bytes.byteLength === 0) {
    return { ok: false, message: "头像图片不能为空。" };
  }
  if (bytes.byteLength > BOT_AVATAR_MAX_BYTES) {
    return {
      ok: false,
      message: `头像图片不能超过 ${BOT_AVATAR_MAX_BYTES} 字节。`,
    };
  }
  const mimeType = imageMimeTypeFromBytes(bytes);
  if (!isSupportedMimeType(mimeType)) {
    return { ok: false, message: "头像仅支持 PNG、JPG 或 WebP 图片。" };
  }
  const dimensions = readImageDimensions(bytes);
  if (dimensions === null) {
    return { ok: false, message: "无法读取头像图片尺寸。" };
  }
  if (dimensions.width > BOT_AVATAR_MAX_DIMENSION || dimensions.height > BOT_AVATAR_MAX_DIMENSION) {
    return {
      ok: false,
      message: `头像图片宽高不能超过 ${BOT_AVATAR_MAX_DIMENSION} 像素。`,
    };
  }
  const revision = NodeCrypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  return {
    ok: true,
    avatar: {
      revision: BotAvatarRevision.make(revision),
      mimeType,
      bytes: new Uint8Array(bytes),
    },
  };
}

export const writeBotAvatarFile = (input: {
  readonly stateDir: string;
  readonly botId: BotId;
  readonly revision: BotAvatarRevision;
  readonly mimeType: BotAvatarMimeType;
  readonly bytes: Uint8Array;
}): Effect.Effect<{ readonly wroteNewFile: boolean }, BotFailure> => {
  const target = botAvatarPath(input);
  if (target === null) {
    return Effect.fail(new BotFailure({ code: "path_invalid", message: "头像保存路径不合法。" }));
  }
  return Effect.tryPromise({
    try: async () => {
      const directory = NodePath.dirname(target);
      await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
      await NodeFSP.chmod(directory, 0o700).catch(() => undefined);
      const exists = await NodeFSP.access(target).then(
        () => true,
        () => false,
      );
      if (exists) return { wroteNewFile: false };
      const temp = `${target}.tmp-${NodeCrypto.randomUUID()}`;
      let renamed = false;
      try {
        const handle = await NodeFSP.open(temp, "w", 0o600);
        try {
          await handle.writeFile(input.bytes);
          await handle.sync();
        } finally {
          await handle.close().catch(() => undefined);
        }
        await NodeFSP.rename(temp, target);
        renamed = true;
      } finally {
        if (!renamed) {
          await NodeFSP.unlink(temp).catch(() => undefined);
        }
      }
      return { wroteNewFile: true };
    },
    catch: (cause) =>
      new BotFailure({
        code: "not_available",
        message: "头像文件写入失败。",
        cause,
      }),
  });
};

export const removeBotAvatarFile = (input: {
  readonly stateDir: string;
  readonly botId: BotId;
  readonly revision: BotAvatarRevision;
  readonly mimeType: BotAvatarMimeType;
}): Effect.Effect<void> => {
  const target = botAvatarPath(input);
  if (target === null) return Effect.void;
  return Effect.promise(async () => {
    await NodeFSP.unlink(target).catch(() => undefined);
  });
};
