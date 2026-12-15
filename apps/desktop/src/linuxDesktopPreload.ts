import {
  DISABLED_WINDOW_CONTROLS_STATE,
  type WindowControlAction,
  type WindowControlsState,
} from "@t3tools/contracts/desktopWindowControls";
import { ipcRenderer } from "electron";

import { WAYLAND_PASTE_ARGUMENT } from "./waylandSession.ts";
import * as IpcChannels from "./ipc/channels.ts";

function isWindowControlsState(value: unknown): value is WindowControlsState {
  if (typeof value !== "object" || value === null) return false;
  const state = value as Record<string, unknown>;
  return (
    typeof state.enabled === "boolean" &&
    typeof state.maximized === "boolean" &&
    typeof state.focused === "boolean" &&
    typeof state.fullscreen === "boolean"
  );
}

let pendingPngSnapshot = false;

function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.isContentEditable === true;
}

async function readClipboardPngSnapshot(): Promise<Uint8Array | null> {
  if (!pendingPngSnapshot) return null;
  pendingPngSnapshot = false;
  try {
    const snapshot: unknown = await ipcRenderer.invoke(
      IpcChannels.READ_CLIPBOARD_PNG_SNAPSHOT_CHANNEL,
    );
    return snapshot instanceof Uint8Array ? snapshot : null;
  } catch {
    return null;
  }
}

/**
 * The preload-side half of the Linux-only window controls and Wayland paste fallback. Keeping it
 * here leaves `preload.ts` with one spread and one registration call. A rejected sender reads as
 * a disabled window, and the clipboard snapshot is offered for exactly one paste.
 */
export const bridge = {
  getWindowControlsState: (): WindowControlsState => {
    try {
      const state: unknown = ipcRenderer.sendSync(IpcChannels.WINDOW_CONTROLS_STATE_CHANNEL);
      return isWindowControlsState(state) ? state : DISABLED_WINDOW_CONTROLS_STATE;
    } catch {
      return DISABLED_WINDOW_CONTROLS_STATE;
    }
  },
  windowControl: (action: WindowControlAction) =>
    ipcRenderer.invoke(IpcChannels.WINDOW_CONTROL_CHANNEL, action),
  onWindowControlsStateChange: (listener: (state: WindowControlsState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => {
      if (isWindowControlsState(state)) listener(state);
    };
    ipcRenderer.on(IpcChannels.WINDOW_CONTROLS_STATE_CHANNEL, handler);
    return () => {
      ipcRenderer.removeListener(IpcChannels.WINDOW_CONTROLS_STATE_CHANNEL, handler);
    };
  },
};

/**
 * On Wayland, Chromium can hand the renderer a truncated PNG for a clipboard image. The next
 * decode failure may re-read the clipboard through `wl-paste`, but only for a paste into an
 * editable field that this page has just seen.
 */
export function installPasteSnapshotListener(
  platform: string,
  mainFrame = process.isMainFrame,
  argv: readonly string[] = process.argv,
) {
  if (platform !== "linux" || !mainFrame || !argv.includes(WAYLAND_PASTE_ARGUMENT)) return {};
  window.addEventListener(
    "paste",
    (event) => {
      if (!event.isTrusted) return;
      const files = event.clipboardData?.files;
      if (files === undefined || files.length !== 1) return;
      if (files[0]?.type !== "image/png" || !isEditableTarget(event.target)) return;
      pendingPngSnapshot = true;
      // A paste that never reaches an image decode (plain text, a canceled attachment) expires.
      // oxlint-disable-next-line effecttsgo/global-timers -- A preload has no Effect runtime, and the window ends with the paste event's turn.
      setTimeout(() => {
        pendingPngSnapshot = false;
      }, 0);
    },
    true,
  );
  return { readClipboardPngSnapshot };
}
