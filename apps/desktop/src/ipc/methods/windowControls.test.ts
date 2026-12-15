import { assert, describe, it } from "@effect/vitest";
import type * as Electron from "electron";
import { beforeEach, vi } from "vite-plus/test";

import { bindLinuxWindowControls, glassOptions } from "../../electron/LinuxGlassWindow.ts";
import type * as DesktopIpc from "../DesktopIpc.ts";
import {
  applyWindowControl,
  resolveWindowControlsWindow,
  windowControlsState,
} from "./windowControls.ts";

function makeWindow() {
  const listeners = new Map<string, () => void>();
  let destroyed = false;
  return {
    close: vi.fn(),
    minimize: vi.fn(),
    maximize: vi.fn(),
    unmaximize: vi.fn(),
    isMaximized: () => false,
    isFocused: () => true,
    isFullScreen: () => false,
    isDestroyed: () => destroyed,
    webContents: { isDestroyed: () => destroyed, send: vi.fn() },
    getNativeWindowHandle: () => Buffer.alloc(8),
    on: (event: string, listener: () => void) => {
      listeners.set(event, listener);
    },
    once: (event: string, listener: () => void) => {
      listeners.set(event, listener);
    },
    destroy: () => {
      destroyed = true;
    },
    listeners,
  };
}

const asEvent = (senderFrame: unknown, mainFrame: unknown) =>
  ({ sender: { id: 1, mainFrame }, senderFrame }) as unknown as DesktopIpc.DesktopIpcInvokeEvent;

describe("windowControls", () => {
  beforeEach(() => {
    vi.stubEnv("DISPLAY", "");
  });

  it("disables the native overlay only for Linux glass windows", () => {
    vi.stubEnv("T3CODE_LINUX_GLASS_WINDOW", "");
    assert.deepEqual(glassOptions({ linuxGlassWindow: true }, "linux"), {
      transparent: true,
      backgroundColor: "#00000000",
      titleBarOverlay: false,
    });
    assert.deepEqual(glassOptions({ linuxGlassWindow: false }, "linux"), {});
    assert.deepEqual(glassOptions({ linuxGlassWindow: true }, "win32"), {});
  });

  it("answers the main frame and refuses a subframe", () => {
    const window = makeWindow();
    bindLinuxWindowControls(
      window as unknown as Electron.BrowserWindow,
      { transparent: true },
      "linux",
    );
    const mainFrame = {};
    const fromWebContents = () => window as unknown as Electron.BrowserWindow;

    const appWindow = resolveWindowControlsWindow(asEvent(mainFrame, mainFrame), fromWebContents);
    assert.isNotNull(appWindow);
    assert.isTrue(windowControlsState(appWindow).enabled);

    const subframePlayer = resolveWindowControlsWindow(asEvent({}, mainFrame), fromWebContents);
    assert.isNull(subframePlayer);
    assert.isFalse(windowControlsState(subframePlayer).enabled);

    applyWindowControl(subframePlayer, "minimize");
    assert.equal(window.minimize.mock.calls.length, 0);
    applyWindowControl(appWindow, "minimize");
    assert.equal(window.minimize.mock.calls.length, 1);
  });

  it("does not throw for a destroyed window or a rejecting lookup", () => {
    const window = makeWindow();
    bindLinuxWindowControls(
      window as unknown as Electron.BrowserWindow,
      { transparent: true },
      "linux",
    );
    window.destroy();
    assert.isNull(resolveWindowControlsWindow(asEvent({}, {}), () => window as never));
    assert.isNull(
      resolveWindowControlsWindow(asEvent({}, {}), () => {
        throw new Error("The window was destroyed.");
      }),
    );
    assert.isFalse(windowControlsState(null).enabled);
  });

  it("leaves non-glass windows without controls", () => {
    const window = makeWindow();
    bindLinuxWindowControls(
      window as unknown as Electron.BrowserWindow,
      { transparent: false },
      "linux",
    );
    assert.isNull(resolveWindowControlsWindow(asEvent({}, {}), () => window as never));
  });
});
