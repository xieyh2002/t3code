import type { CompressImageFileResult } from "./imageCompression";
import { isValidPng } from "./pngValidate";

/** Both limits mirror the main process: 50 MiB and 1.8 s, otherwise the fallback gives up. */
const MAX_SNAPSHOT_BYTES = 52_428_800;
const SNAPSHOT_TIMEOUT_MS = 1_800;
/** Chromium's truncated paste and `wl-paste`'s copy agree up to here, so they are the same image. */
const SHARED_HEADER_BYTES = 4_096;

const snapshots = new WeakMap<File, Promise<Uint8Array | null>>();

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), timeoutMs);
    void promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

function sharesPrefix(original: Uint8Array, snapshot: Uint8Array): boolean {
  const length = Math.min(SHARED_HEADER_BYTES, original.length);
  if (length < 8 || snapshot.length < length) return false;
  for (let index = 0; index < length; index += 1) {
    if (original[index] !== snapshot[index]) return false;
  }
  return true;
}

/**
 * Called from the composer's paste handler. The snapshot is requested in that same turn because
 * the preload offers it once, and only a Wayland host ever answers with bytes.
 */
export function rememberWaylandPasteSnapshot(
  event: { readonly nativeEvent: ClipboardEvent },
  files: readonly File[],
): void {
  if (typeof window === "undefined") return;
  const readSnapshot = window.desktopBridge?.readClipboardPngSnapshot;
  if (readSnapshot === undefined || !event.nativeEvent.isTrusted) return;
  const file = files.length === 1 ? files[0] : undefined;
  if (file === undefined || file.type !== "image/png") return;
  try {
    snapshots.set(file, withTimeout(readSnapshot(), SNAPSHOT_TIMEOUT_MS, null));
  } catch {
    snapshots.delete(file);
  }
}

async function repairPaste(file: File, snapshot: Promise<Uint8Array | null>): Promise<File | null> {
  try {
    const bytes = await snapshot;
    if (!bytes || bytes.length > MAX_SNAPSHOT_BYTES || !isValidPng(bytes)) return null;
    const original = new Uint8Array(await file.arrayBuffer());
    if (!sharesPrefix(original, bytes)) return null;
    return new File([bytes.slice()], file.name, {
      type: "image/png",
      lastModified: file.lastModified,
    });
  } catch {
    return null;
  }
}

export async function compressWithWaylandPngFallback(
  file: File,
  maxBytes: number,
  compress: (file: File, maxBytes: number) => Promise<CompressImageFileResult>,
): Promise<CompressImageFileResult> {
  const snapshot = snapshots.get(file);
  if (!snapshot) return compress(file, maxBytes);
  try {
    const result = await compress(file, maxBytes);
    if (result.ok) return result;
    const healed = await repairPaste(file, snapshot);
    return healed ? await compress(healed, maxBytes) : result;
  } finally {
    if (snapshots.get(file) === snapshot) snapshots.delete(file);
  }
}
