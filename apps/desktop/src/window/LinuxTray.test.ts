import * as Effect from "effect/Effect";
import { assert, describe, it } from "@effect/vitest";
import type * as Electron from "electron";
import { vi } from "vite-plus/test";

import {
  initializeTray,
  installTrayCloseBehavior,
  type TrayCloseBehaviorWindow,
} from "./LinuxTray.ts";

function makeWindow() {
  const listeners = new Map<string, (event?: Electron.Event) => void>();
  return {
    hide: vi.fn(),
    on: (event: string, listener: (event?: Electron.Event) => void) => {
      listeners.set(event, listener);
    },
    once: (event: string, listener: (event?: Electron.Event) => void) => {
      listeners.set(event, listener);
    },
    removeListener: (event: string) => listeners.delete(event),
    listeners,
  } as unknown as TrayCloseBehaviorWindow & {
    hide: ReturnType<typeof vi.fn>;
    listeners: Map<string, (event?: Electron.Event) => void>;
  };
}

const closeEvent = () => {
  const preventDefault = vi.fn();
  return { preventDefault };
};

describe("LinuxTray", () => {
  it("closes the window when no tray was created", () => {
    const window = makeWindow();
    const destroy = vi.fn();

    installTrayCloseBehavior(window, null, () => false);

    assert.isFalse(window.listeners.has("close"));
    assert.equal(destroy.mock.calls.length, 0);
    assert.equal(window.hide.mock.calls.length, 0);
  });

  it("hides the window while the tray is alive, and lets a quit through", () => {
    const window = makeWindow();
    const tray = { destroy: vi.fn(), isDestroyed: () => false };
    let quitting = false;

    installTrayCloseBehavior(window, tray, () => quitting);
    const onClose = window.listeners.get("close");
    assert.isDefined(onClose);

    const ordinaryClose = closeEvent();
    onClose!(ordinaryClose as unknown as Electron.Event);
    assert.equal(ordinaryClose.preventDefault.mock.calls.length, 1);
    assert.equal(window.hide.mock.calls.length, 1);

    quitting = true;
    const quitClose = closeEvent();
    onClose!(quitClose as unknown as Electron.Event);
    assert.equal(quitClose.preventDefault.mock.calls.length, 0);
    assert.equal(window.hide.mock.calls.length, 1);

    window.listeners.get("closed")!(undefined);
    assert.equal(tray.destroy.mock.calls.length, 1);
    assert.isFalse(window.listeners.has("close"));
  });

  it("lets close through after tray destruction", () => {
    const window = makeWindow();
    let destroyed = false;
    const tray = {
      destroy: () => {
        destroyed = true;
      },
      isDestroyed: () => destroyed,
    };
    installTrayCloseBehavior(window, tray, () => false);
    tray.destroy();
    const event = closeEvent();
    window.listeners.get("close")!(event as unknown as Electron.Event);
    assert.equal(event.preventDefault.mock.calls.length, 0);
    assert.equal(window.hide.mock.calls.length, 0);
  });

  it.effect("rolls back a tray when menu setup throws", () =>
    Effect.gen(function* () {
      const window = makeWindow();
      const tray = { destroy: vi.fn(), isDestroyed: () => false };
      yield* initializeTray(
        window,
        tray,
        () => false,
        () => {
          throw new Error("menu");
        },
      );
      assert.equal(tray.destroy.mock.calls.length, 1);
      assert.isFalse(window.listeners.has("close"));
    }),
  );

  it("survives a tray that was already destroyed", () => {
    const window = makeWindow();
    installTrayCloseBehavior(
      window,
      {
        isDestroyed: () => true,
        destroy: () => {
          throw new Error("already gone");
        },
      },
      () => false,
    );

    assert.doesNotThrow(() => window.listeners.get("closed")!(undefined));
  });
});
