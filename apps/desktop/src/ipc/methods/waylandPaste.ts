// oxlint-disable effecttsgo/node-builtin-import -- wl-paste is a clip board CLI, not a service dependency.

import * as NodeChildProcess from "node:child_process";

import {
  mainWaylandSession,
  supportsWaylandPaste,
  type WaylandSession,
} from "../../waylandSession.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as DesktopIpc from "../DesktopIpc.ts";
import { READ_CLIPBOARD_PNG_SNAPSHOT_CHANNEL } from "../channels.ts";

/** Matches the main process budget in the spec: 50 MiB and 1.8 s, both copied from the mod. */
export const WAYLAND_PASTE_MAX_BYTES = 52_428_800;
export const WAYLAND_PASTE_TIMEOUT_MS = 1_800;

type ExecFile = typeof NodeChildProcess.execFile;

export interface WaylandClipboardReadInput extends WaylandSession {
  /** Injected by tests; production uses Node's `execFile`. */
  readonly execFile?: ExecFile;
}

function toBytes(stdout: unknown): Uint8Array | null {
  if (Buffer.isBuffer(stdout))
    return new Uint8Array(stdout.buffer, stdout.byteOffset, stdout.length);
  if (typeof stdout === "string") return new TextEncoder().encode(stdout);
  return null;
}

/**
 * Reads the clipboard's PNG through `wl-paste`. Anything short of a full image - a missing
 * wl-clipboard install, an X11 session, a timeout, an oversized clipboard - resolves to `null`
 * so the renderer keeps its existing "image could not be read" path.
 */
export function readWaylandClipboardPng(
  input: WaylandClipboardReadInput,
): Promise<Uint8Array | null> {
  if (!supportsWaylandPaste(input)) return Promise.resolve(null);
  const execFile = input.execFile ?? NodeChildProcess.execFile;
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/wl-paste",
      ["--no-newline", "--type", "image/png"],
      {
        encoding: "buffer",
        maxBuffer: WAYLAND_PASTE_MAX_BYTES,
        timeout: WAYLAND_PASTE_TIMEOUT_MS,
      },
      (cause, stdout) => {
        if (cause !== null) {
          Effect.runSync(
            Effect.logDebug(
              "Clipboard PNG snapshot unavailable; keeping the renderer's read.",
              cause,
            ),
          );
          resolve(null);
          return;
        }
        const bytes = toBytes(stdout);
        resolve(
          bytes !== null && bytes.length > 0 && bytes.length <= WAYLAND_PASTE_MAX_BYTES
            ? bytes
            : null,
        );
      },
    );
  });
}

function isMainFrameEvent(event: DesktopIpc.DesktopIpcInvokeEvent | undefined): boolean {
  const sender = event?.sender as
    | (DesktopIpc.DesktopIpcInvokeEvent["sender"] & { readonly mainFrame?: unknown })
    | undefined;
  return sender?.mainFrame !== undefined && event?.senderFrame === sender.mainFrame;
}

export const installWaylandPaste = Effect.fn("desktop.ipc.installWaylandPaste")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const session = mainWaylandSession(yield* HostProcess.Platform);
  if (!supportsWaylandPaste(session)) return;
  yield* ipc.handle({
    channel: READ_CLIPBOARD_PNG_SNAPSHOT_CHANNEL,
    handler: (_raw, event) =>
      Effect.promise(async () => {
        if (!isMainFrameEvent(event)) return null;
        return readWaylandClipboardPng(session);
      }),
  });
});
