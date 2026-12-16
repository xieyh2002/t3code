import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import { BOT_AVATAR_MAX_BYTES, type BotAvatarMimeType } from "@t3tools/contracts";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";

export const avatarImageTypes = "image/png,image/jpeg,image/webp";

export interface BotAvatarImage {
  readonly kind: "local";
  readonly blob: Blob;
  readonly dataUrl: string;
  readonly revision: string;
  readonly mimeType: BotAvatarMimeType;
}

type ImageError = "format" | "read" | "size" | "encode";

function supportedMime(type: string | null): type is BotAvatarMimeType {
  return type === "image/png" || type === "image/jpeg" || type === "image/webp";
}

function encode(canvas: HTMLCanvasElement, mimeType: string) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType, 0.9)).catch(
    () => null,
  );
}

export async function prepareAvatarImage(
  file: File,
  document: Document,
): Promise<{ image: BotAvatarImage } | { error: ImageError }> {
  if (file.size === 0) return { error: "format" };
  if (file.size > BOT_AVATAR_MAX_BYTES) return { error: "size" };
  const owner = document.defaultView;
  if (!owner) return { error: "read" };

  const header = await file
    .slice(0, 12)
    .arrayBuffer()
    .catch(() => null);
  if (!header) return { error: "read" };
  const type = imageMimeTypeFromBytes(new Uint8Array(header));
  if (!supportedMime(type) || (file.type !== "" && file.type !== type)) return { error: "format" };

  const bitmap = await owner
    .createImageBitmap(file, { imageOrientation: "from-image" })
    .catch(() => null);
  if (!bitmap) return { error: "read" };
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  try {
    const context = canvas.getContext("2d");
    if (!context) return { error: "encode" };
    const { width, height } = bitmap;
    const side = Math.min(width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 256, 256);
  } catch {
    return { error: "encode" };
  } finally {
    bitmap.close();
  }

  const webp = await encode(canvas, "image/webp");
  const blob = webp?.size && supportedMime(webp.type) ? webp : await encode(canvas, "image/png");
  if (!blob || !blob.size || !supportedMime(blob.type)) return { error: "encode" };
  if (blob.size > BOT_AVATAR_MAX_BYTES) return { error: "size" };
  const mimeType = blob.type;
  const bytes = await blob.arrayBuffer().catch(() => null);
  if (!bytes) return { error: "encode" };
  const revision = bytesToHex(sha256(new Uint8Array(bytes)).subarray(0, 8));
  const dataUrl = await new Promise<string | null>((resolve) => {
    const reader = new owner.FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  }).catch(() => null);
  if (!dataUrl) return { error: "encode" };
  return { image: { kind: "local", blob, dataUrl, revision, mimeType } };
}
