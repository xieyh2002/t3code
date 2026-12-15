// oxlint-disable effecttsgo/node-builtin-import -- xprop is a per-window X11 hint, not a service dependency.

import * as NodeChildProcess from "node:child_process";

import * as Effect from "effect/Effect";
import * as Electron from "electron";

import { WINDOW_CONTROLS_STATE_CHANNEL } from "../ipc/channels.ts";
import { DISABLED_WINDOW_CONTROLS_STATE, type WindowControlsState } from "@t3tools/contracts";

const glassWindows = new WeakSet<Electron.BrowserWindow>();

/**
 * The desktop setting or `T3CODE_LINUX_GLASS_WINDOW=1`. The env override lets a launch wrapper
 * take the glass window without rewriting `desktop-settings.json`.
 */
export function glassOptions(
  settings: { readonly linuxGlassWindow: boolean },
  platform: NodeJS.Platform,
) {
  return platform === "linux" &&
    (settings.linuxGlassWindow || process.env.T3CODE_LINUX_GLASS_WINDOW === "1")
    ? { transparent: true, backgroundColor: "#00000000", titleBarOverlay: false as const }
    : {};
}

export function isLinuxGlassWindow(window: Electron.BrowserWindow): boolean {
  return !window.isDestroyed() && glassWindows.has(window);
}

export function readWindowControlsState(window: Electron.BrowserWindow): WindowControlsState {
  if (!isLinuxGlassWindow(window)) return DISABLED_WINDOW_CONTROLS_STATE;
  return {
    enabled: true,
    maximized: window.isMaximized(),
    focused: window.isFocused(),
    fullscreen: window.isFullScreen(),
  };
}

function sendWindowControlsState(window: Electron.BrowserWindow): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) return;
  window.webContents.send(WINDOW_CONTROLS_STATE_CHANNEL, readWindowControlsState(window));
}

/**
 * The compositor blurs what the transparent window leaves unpainted. Only X11 carries this hint,
 * and only an existing `DISPLAY` has an X server to receive it; Wayland keeps its own compositor
 * (and the launch proxy's `--ozone-platform` stays untouched because nothing here reads it).
 */
function applyBlurRegion(window: Electron.BrowserWindow): void {
  if (!process.env.DISPLAY) return;
  let windowId: number;
  try {
    windowId = window.getNativeWindowHandle().readUInt32LE(0);
  } catch (cause) {
    Effect.runSync(
      Effect.logWarning("Could not read the X11 window id for the glass blur.", cause),
    );
    return;
  }
  NodeChildProcess.execFile(
    "/usr/bin/xprop",
    [
      "-id",
      String(windowId),
      "-f",
      "_KDE_NET_WM_BLUR_BEHIND_REGION",
      "32c",
      "-set",
      "_KDE_NET_WM_BLUR_BEHIND_REGION",
      "0, 0, 65535, 65535",
    ],
    (cause) => {
      if (cause !== null) {
        Effect.runSync(Effect.logWarning("Could not set the glass blur behind the window.", cause));
      }
    },
  );
}

/**
 * Called once per created window. A window counts as glass only when it was created transparent
 * on Linux; the renderer's caption buttons and every IPC handler ask this same registry.
 */
export function bindLinuxWindowControls(
  window: Electron.BrowserWindow,
  options: { readonly transparent?: boolean },
  platform: NodeJS.Platform,
): void {
  if (platform !== "linux" || options.transparent !== true || window === undefined) return;
  glassWindows.add(window);
  applyBlurRegion(window);
  window.on("maximize", () => sendWindowControlsState(window));
  window.on("unmaximize", () => sendWindowControlsState(window));
  window.on("focus", () => sendWindowControlsState(window));
  window.on("blur", () => sendWindowControlsState(window));
  window.on("enter-full-screen", () => sendWindowControlsState(window));
  window.on("leave-full-screen", () => sendWindowControlsState(window));
  window.on("restore", () => sendWindowControlsState(window));
  window.on("show", () => sendWindowControlsState(window));
  window.once("closed", () => glassWindows.delete(window));
}
