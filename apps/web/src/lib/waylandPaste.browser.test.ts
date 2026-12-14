import { expect, it, vi } from "vite-plus/test";
import { stubGlobal } from "../../test/render";
import { prepareImageForAttachment } from "./imageCompression";
import { compressWithWaylandPngFallback, rememberWaylandPasteSnapshot } from "./waylandPaste";

const paste = { nativeEvent: { isTrusted: true } as ClipboardEvent };
const png = (data: Uint8Array<ArrayBuffer>) =>
  new File([data], "shot.png", { type: "image/png", lastModified: 1 });

async function snapshot() {
  const canvas = new OffscreenCanvas(1500, 1500);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#00ff00";
  context.fillRect(0, 0, 1500, 1500);
  return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
}

it("returns the repaired PNG or its actual compressed bytes for overlapping pastes", async () => {
  const bytes = await snapshot();
  using _bridge = stubGlobal("desktopBridge", { readClipboardPngSnapshot: async () => bytes });
  const small = png(bytes.slice(0, 32));
  const large = png(bytes.slice(0, bytes.length / 2));
  const budget = large.size - 1;
  for (const file of [small, large]) rememberWaylandPasteSnapshot(paste, [file]);
  const original = await prepareImageForAttachment(small, bytes.length);
  if (!original.ok) throw new Error(original.reason);
  expect(original.file).not.toBe(small);
  expect(await original.file.arrayBuffer()).toEqual(bytes.buffer);
  const compressed = await prepareImageForAttachment(large, budget);
  if (!compressed.ok) throw new Error(compressed.reason);
  expect(compressed.recompressed).toBe(true);
  expect(compressed.file.size).toBeLessThanOrEqual(budget);
  const expected = await prepareImageForAttachment(png(bytes), budget);
  if (!expected.ok) throw new Error(expected.reason);
  expect(await compressed.file.arrayBuffer()).toEqual(await expected.file.arrayBuffer());
  const bitmap = await createImageBitmap(compressed.file);
  expect(bitmap.width).toBeGreaterThan(0);
  bitmap.close();
});

it("rejects short or mismatched prefixes and read errors, and releases a successful paste", async () => {
  const bytes = await snapshot();
  using _bridge = stubGlobal("desktopBridge", { readClipboardPngSnapshot: async () => bytes });
  const failed = vi.fn(async () => ({ ok: false, reason: "unreadable" }) as const);
  const unreadable = png(bytes.slice(0, 20));
  vi.spyOn(unreadable, "arrayBuffer").mockRejectedValue(new Error("read"));
  const mismatch = bytes.slice(0, 4096);
  mismatch[4095] = mismatch[4095]! ^ 1;
  for (const file of [png(bytes.slice(0, 7)), png(mismatch), unreadable]) {
    rememberWaylandPasteSnapshot(paste, [file]);
    await compressWithWaylandPngFallback(file, bytes.length, failed);
  }
  const file = png(bytes);
  rememberWaylandPasteSnapshot(paste, [file]);
  expect((await prepareImageForAttachment(file, bytes.length)).ok).toBe(true);
  await compressWithWaylandPngFallback(file, bytes.length, failed);
  expect(failed).toHaveBeenCalledTimes(4);
});
