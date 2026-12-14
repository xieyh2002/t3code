import { type WindowControlsState } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";

import { onWindowControlsOverlayGeometryChange } from "../lib/windowControlsOverlay";

const WCO_CLASS_NAME = "wco";
const TITLEBAR_HEIGHT = "52px";
const WINDOW_CONTROLS_INSET = "100px";
const BUTTON_SIZE = 16;
const NO_DRAG = "[-webkit-app-region:no-drag]";
const TONES = {
  close: "#fe6254",
  minimize: "#fdc92d",
  maximize: "#28d33f",
} as const;

interface WindowControlsOverlayLike {
  readonly visible: boolean;
}

interface NavigatorWithWindowControlsOverlay extends Navigator {
  readonly windowControlsOverlay?: WindowControlsOverlayLike;
}

function windowControlsOverlayVisible(): boolean {
  if (typeof navigator === "undefined") return false;
  return (navigator as NavigatorWithWindowControlsOverlay).windowControlsOverlay?.visible === true;
}

function readInitialState(): WindowControlsState | null {
  if (typeof window === "undefined") return null;
  const bridge = window.desktopBridge;
  if (bridge === undefined || typeof bridge.getWindowControlsState !== "function") return null;
  if (bridge.getClientPlatform() !== "linux") return null;
  try {
    return bridge.getWindowControlsState();
  } catch {
    return null;
  }
}

/**
 * The Linux glass window has no native caption buttons, so these stand in for macOS' traffic
 * lights. Everything below the gate is inert: a browser, a non-glass window, a thread pop-out
 * (which the main process reports as disabled) and a window with native overlay controls render
 * nothing and leave the document untouched.
 */
export function LinuxWindowControls() {
  const m = useMessages();
  const [state, setState] = useState<WindowControlsState | null>(readInitialState);
  const enabled = state?.enabled === true;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps this component in step with the main process' window events.
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (!enabled || bridge === undefined) return;
    return bridge.onWindowControlsStateChange(setState);
  }, [enabled]);

  const nativeWcoVisible = useSyncExternalStore(
    onWindowControlsOverlayGeometryChange,
    windowControlsOverlayVisible,
    () => false,
  );
  const active = enabled && !state.fullscreen && !nativeWcoVisible;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restore the document's previous titlebar geometry before paint.
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    const hadClass = root.classList.contains(WCO_CLASS_NAME);
    const overrides = {
      "--native-titlebar-height": TITLEBAR_HEIGHT,
      "--workspace-topbar-height": TITLEBAR_HEIGHT,
      "--workspace-controls-top": "0px",
      "--workspace-controls-right": WINDOW_CONTROLS_INSET,
      "--workspace-native-controls-inset": WINDOW_CONTROLS_INSET,
    };
    const previous = Object.keys(overrides).map((name) => ({
      name,
      value: root.style.getPropertyValue(name),
      priority: root.style.getPropertyPriority(name),
    }));
    root.classList.add(WCO_CLASS_NAME);
    for (const [name, value] of Object.entries(overrides)) root.style.setProperty(name, value);
    return () => {
      root.classList.toggle(WCO_CLASS_NAME, hadClass || windowControlsOverlayVisible());
      for (const { name, value, priority } of previous)
        root.style.setProperty(name, value, priority);
    };
  }, [active]);

  const bridge = window.desktopBridge;
  if (!active || bridge === undefined) return null;

  const renderButton = (
    tone: keyof typeof TONES,
    label: string,
    onClick: () => void,
    symbol: "close" | "minimize" | "maximize" | "restore",
  ) => (
    <button
      type="button"
      aria-label={label}
      tabIndex={-1}
      onClick={onClick}
      className={`group flex cursor-default items-center justify-center rounded-full transition-transform duration-75 active:scale-[.93] ${NO_DRAG}`}
      style={{
        width: BUTTON_SIZE,
        height: BUTTON_SIZE,
        backgroundColor: state.focused ? TONES[tone] : "#8b8b8b",
      }}
    >
      <svg
        width={8}
        height={8}
        viewBox="0 0 8 8"
        aria-hidden="true"
        className="opacity-0 group-hover:opacity-70"
        style={{ stroke: "#3b1c15", strokeWidth: 1.2, fill: "none" }}
      >
        {symbol === "close" ? <path d="M1 1 L7 7 M7 1 L1 7" /> : null}
        {symbol === "minimize" ? <path d="M1 4 H7" /> : null}
        {symbol === "maximize" ? <rect x="1.2" y="1.2" width="5.6" height="5.6" /> : null}
        {symbol === "restore" ? (
          <>
            <rect x="0.9" y="2.4" width="4.7" height="4.7" />
            <path d="M2.4 0.9 H7.1 V5.6" />
          </>
        ) : null}
      </svg>
    </button>
  );

  return (
    <div
      className={`fixed z-[2147483640] flex items-center gap-2 ${NO_DRAG}`}
      style={{ top: 10, right: 12 }}
    >
      {renderButton(
        "close",
        m(msg("Close window")),
        () => void bridge.windowControl("close"),
        "close",
      )}
      {renderButton(
        "minimize",
        m(msg("Minimize window")),
        () => void bridge.windowControl("minimize"),
        "minimize",
      )}
      {renderButton(
        "maximize",
        state.maximized ? m(msg("Restore window")) : m(msg("Maximize window")),
        () => void bridge.windowControl("toggle-maximize"),
        state.maximized ? "restore" : "maximize",
      )}
    </div>
  );
}
