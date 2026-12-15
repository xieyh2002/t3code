// oxlint-disable shadcn/no-unknown-classes -- Window control glyphs are styled in linuxGlass.css.
import "./linuxGlass.css";
import { type WindowControlsState } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";

import { onWindowControlsOverlayGeometryChange } from "../lib/windowControlsOverlay";

const WCO_CLASS_NAME = "wco";
const TITLEBAR_HEIGHT = "52px";
const WINDOW_CONTROLS_INSET = "100px";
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
    root.dataset.t3glass = "1";
    for (const [name, value] of Object.entries(overrides)) root.style.setProperty(name, value);
    return () => {
      delete root.dataset.t3glass;
      root.classList.toggle(WCO_CLASS_NAME, hadClass || windowControlsOverlayVisible());
      for (const { name, value, priority } of previous)
        root.style.setProperty(name, value, priority);
    };
  }, [active]);

  const bridge = window.desktopBridge;
  if (!active || bridge === undefined) return null;

  const renderButton = (
    tone: "close" | "minimize" | "maximize",
    label: string,
    glyph: React.ReactNode,
  ) => (
    <button
      type="button"
      aria-label={label}
      tabIndex={-1}
      data-wc={tone}
      className="t3-mac-wc-btn"
      onMouseDown={(event) => event.preventDefault()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={() => void bridge.windowControl(tone === "maximize" ? "toggle-maximize" : tone)}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="7" className="wc-ring" />
        <circle cx="8" cy="8" r="6.5" className="wc-fill" />
        {glyph}
      </svg>
    </button>
  );
  return (
    <div id="t3-mac-window-controls" data-focused={state.focused ? "1" : "0"}>
      <div className="t3-mac-wc-group">
        {renderButton(
          "minimize",
          m(msg("Minimize window")),
          <rect x="4" y="7" width="8" height="2" rx="1" ry="1" className="wc-glyph" />,
        )}
        {renderButton(
          "maximize",
          state.maximized ? m(msg("Restore window")) : m(msg("Maximize window")),
          <path
            className="wc-glyph"
            d={
              state.maximized
                ? "M8 3.414V7c0 .416.585 1 1 1h3.586zM8 12.586V9c0-.416-.585-1-1-1H3.414z"
                : "M6.414 5L11 9.586V6c0-.416-.585-1-1-1zm-1.414 1.414V10c0 .416.585 1 1 1h3.586z"
            }
          />,
        )}
        {renderButton(
          "close",
          m(msg("Close window")),
          <path
            className="wc-glyph"
            d="M5.172 5.172a1 1 0 0 0 0 1.414L6.586 8 5.172 9.414a1 1 0 1 0 1.414 1.414L8 9.414l1.414 1.414a1 1 0 0 0 1.414-1.414L9.414 8l1.414-1.414a1 1 0 0 0-1.414-1.414L8 6.586 6.586 5.172a1 1 0 0 0-1.414 0z"
          />,
        )}
      </div>
    </div>
  );
}
