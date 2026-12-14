import { DISABLED_WINDOW_CONTROLS_STATE, type WindowControlAction } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Electron from "electron";

import { isLinuxGlassWindow, readWindowControlsState } from "../../electron/LinuxGlassWindow.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { WINDOW_CONTROL_CHANNEL, WINDOW_CONTROLS_STATE_CHANNEL } from "../channels.ts";

const WindowControlActionSchema = Schema.Literals(["minimize", "toggle-maximize", "close"]);

type FrameSender = DesktopIpc.DesktopIpcInvokeEvent["sender"] & { readonly mainFrame?: unknown };

/**
 * The buttons live in the glass window's top frame only. A subframe (a preview guest, an iframe)
 * shares the same webContents, so the frame identity is checked before anything moves the window.
 */
export function resolveWindowControlsWindow(
  event: DesktopIpc.DesktopIpcInvokeEvent | undefined,
  fromWebContents: (contents: Electron.WebContents) => Electron.BrowserWindow | null = Electron
    .BrowserWindow.fromWebContents,
): Electron.BrowserWindow | null {
  const sender = event?.sender as FrameSender | undefined;
  if (sender === undefined || sender.mainFrame === undefined) return null;
  if (event?.senderFrame !== sender.mainFrame) return null;
  try {
    const window = fromWebContents(sender as unknown as Electron.WebContents);
    return window !== null && isLinuxGlassWindow(window) ? window : null;
  } catch {
    return null;
  }
}

export function windowControlsState(window: Electron.BrowserWindow | null) {
  return window === null ? DISABLED_WINDOW_CONTROLS_STATE : readWindowControlsState(window);
}

export function applyWindowControl(
  window: Electron.BrowserWindow | null,
  action: WindowControlAction,
): void {
  if (window === null) return;
  if (action === "minimize") window.minimize();
  else if (action === "close") window.close();
  else if (window.isMaximized()) window.unmaximize();
  else window.maximize();
}

/**
 * One registration per app lifetime, owned by the IPC scope: no module-level dedupe flag, so a
 * reloaded service layer registers cleanly and the acquireRelease hooks unregister it.
 */
export const installWindowControls = Effect.fn("desktop.ipc.installWindowControls")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  yield* ipc.handleSync({
    channel: WINDOW_CONTROLS_STATE_CHANNEL,
    handler: (event) => Effect.sync(() => windowControlsState(resolveWindowControlsWindow(event))),
  });
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: WINDOW_CONTROL_CHANNEL,
      payload: WindowControlActionSchema,
      result: Schema.Void,
      handler: (action, event) =>
        Effect.sync(() => {
          applyWindowControl(resolveWindowControlsWindow(event), action);
        }),
    }),
  );
});
