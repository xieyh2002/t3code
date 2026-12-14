import type { WindowControlsState } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { act, render, stubGlobal } from "../../test/render";
import { syncDocumentWindowControlsOverlayClass } from "../lib/windowControlsOverlay";
import { LinuxWindowControls } from "./LinuxWindowControls";

it("restores titlebar styles on fullscreen, native overlay changes and unmount", async () => {
  const state = { enabled: true, fullscreen: false, focused: true, maximized: false };
  let update!: (state: WindowControlsState) => void;
  using _bridge = stubGlobal("desktopBridge", {
    getClientPlatform: () => "linux",
    getWindowControlsState: () => state,
    onWindowControlsStateChange: (listener: typeof update) => {
      update = listener;
      return () => {};
    },
  });
  const overlay = Object.assign(new EventTarget(), { visible: false });
  const root = document.documentElement;
  const prior = root.style.cssText;
  const hadClass = root.classList.contains("wco");
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "windowControlsOverlay");
  Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, value: overlay });
  const stopSync = syncDocumentWindowControlsOverlayClass();
  root.style.setProperty("--workspace-controls-right", "17px", "important");
  const active = () => {
    expect(root.classList.contains("wco")).toBe(true);
    expect(root.style.getPropertyValue("--native-titlebar-height")).toBe("52px");
    expect(root.style.getPropertyValue("--workspace-topbar-height")).toBe("52px");
    expect(root.style.getPropertyValue("--workspace-controls-top")).toBe("0px");
    expect(root.style.getPropertyValue("--workspace-controls-right")).toBe("100px");
    expect(root.style.getPropertyValue("--workspace-native-controls-inset")).toBe("100px");
  };
  const restored = () => {
    expect(root.classList.contains("wco")).toBe(overlay.visible);
    expect(root.style.getPropertyValue("--workspace-controls-right")).toBe("17px");
    expect(root.style.getPropertyPriority("--workspace-controls-right")).toBe("important");
    for (const key of [
      "--native-titlebar-height",
      "--workspace-topbar-height",
      "--workspace-controls-top",
      "--workspace-native-controls-inset",
    ])
      expect(root.style.getPropertyValue(key)).toBe("");
  };
  try {
    {
      await using screen = await render(<LinuxWindowControls />);
      expect(screen.container.querySelectorAll("button")).toHaveLength(3);
      active();
      await act(() => update({ ...state, fullscreen: true }));
      restored();
      await act(() => update(state));
      active();
      for (const visible of [true, false]) {
        await act(() => {
          overlay.visible = visible;
          overlay.dispatchEvent(new Event("geometrychange"));
        });
        expect(screen.container.querySelectorAll("button")).toHaveLength(visible ? 0 : 3);
        if (visible) restored();
        else active();
      }
    }
    restored();
  } finally {
    stopSync();
    root.style.cssText = prior;
    root.classList.toggle("wco", hadClass);
    if (descriptor) Object.defineProperty(navigator, "windowControlsOverlay", descriptor);
    else Reflect.deleteProperty(navigator, "windowControlsOverlay");
  }
});
