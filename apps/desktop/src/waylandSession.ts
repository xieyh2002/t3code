export const WAYLAND_PASTE_ARGUMENT = "--t3-wayland-paste";

export interface WaylandSession {
  readonly platform: NodeJS.Platform;
  readonly waylandDisplay: string | undefined;
  readonly argv?: readonly string[];
  readonly ozoneHint?: string | undefined;
}

export function supportsWaylandPaste({
  platform,
  waylandDisplay,
  argv,
  ozoneHint,
}: WaylandSession) {
  return (
    platform === "linux" &&
    Boolean(waylandDisplay) &&
    ozoneHint !== "x11" &&
    !argv?.some((arg) => arg === "--ozone-platform=x11" || arg === "--ozone-platform-hint=x11")
  );
}

// The sandboxed renderer does not inherit all of the main process's Chromium switches.
export function mainWaylandSession(platform: NodeJS.Platform): WaylandSession {
  return {
    platform,
    waylandDisplay: process.env.WAYLAND_DISPLAY,
    argv: process.argv,
    ozoneHint: process.env.ELECTRON_OZONE_PLATFORM_HINT,
  };
}

export function pastePreferences(session: WaylandSession) {
  return supportsWaylandPaste(session) ? { additionalArguments: [WAYLAND_PASTE_ARGUMENT] } : {};
}
