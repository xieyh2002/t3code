import { installPasteSnapshotListener } from "../../linuxDesktopPreload.ts";
import { pastePreferences } from "../../waylandSession.ts";
import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import {
  readWaylandClipboardPng,
  WAYLAND_PASTE_MAX_BYTES,
  WAYLAND_PASTE_TIMEOUT_MS,
} from "./waylandPaste.ts";

type ExecFileOption = NonNullable<Parameters<typeof readWaylandClipboardPng>[0]["execFile"]>;
type ExecFileCallback = (error: Error | null, stdout: Buffer, stderr: Buffer) => void;

const fakeExecFile = (respond: (callback: ExecFileCallback) => void) => {
  const calls: unknown[][] = [];
  const execFile = vi.fn((...args: unknown[]) => {
    calls.push(args);
    respond(args[3] as ExecFileCallback);
  });
  return { execFile: execFile as unknown as ExecFileOption, calls };
};

describe("waylandPaste", () => {
  it("does not grant the preload clipboard access or run wl-paste under forced X11", async () => {
    const { execFile, calls } = fakeExecFile(() => {
      throw new Error("unexpected read");
    });
    const session = { platform: "linux", waylandDisplay: "wayland-0" } as const;
    assert.isDefined(pastePreferences(session).additionalArguments);
    for (const forced of [
      { argv: ["--ozone-platform=x11"] },
      { argv: ["--ozone-platform-hint=x11"] },
      { ozoneHint: "x11" },
    ]) {
      const input = { ...session, ...forced, execFile };
      const preferences = pastePreferences(input);
      assert.deepEqual(preferences, {});
      assert.deepEqual(
        installPasteSnapshotListener("linux", true, preferences.additionalArguments ?? []),
        {},
      );
      assert.isNull(await readWaylandClipboardPng(input));
    }
    assert.equal(calls.length, 0);
  });

  it("runs wl-paste with the 50 MiB and 1.8 s budget", async () => {
    const { execFile, calls } = fakeExecFile((callback) =>
      callback(null, Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(0)),
    );
    const bytes = await readWaylandClipboardPng({
      platform: "linux",
      waylandDisplay: "wayland-0",
      execFile,
    });
    assert.deepEqual(bytes, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    const [, args, options] = calls[0]! as [string, string[], Record<string, unknown>];
    assert.deepEqual(args, ["--no-newline", "--type", "image/png"]);
    assert.equal(options.maxBuffer, WAYLAND_PASTE_MAX_BYTES);
    assert.equal(options.timeout, WAYLAND_PASTE_TIMEOUT_MS);
    assert.equal(options.encoding, "buffer");
  });

  it("returns null when wl-paste times out or is missing", async () => {
    const { execFile } = fakeExecFile((callback) =>
      callback(new Error("ETIMEDOUT"), Buffer.alloc(0), Buffer.alloc(0)),
    );
    const bytes = await readWaylandClipboardPng({
      platform: "linux",
      waylandDisplay: "wayland-0",
      execFile,
    });
    assert.isNull(bytes);
  });

  it("returns null above 50 MiB", async () => {
    const { execFile } = fakeExecFile((callback) =>
      callback(null, Buffer.alloc(WAYLAND_PASTE_MAX_BYTES + 1), Buffer.alloc(0)),
    );
    const bytes = await readWaylandClipboardPng({
      platform: "linux",
      waylandDisplay: "wayland-0",
      execFile,
    });
    assert.isNull(bytes);
  });

  it("does not read the clipboard off Wayland or on other platforms", async () => {
    const { execFile, calls } = fakeExecFile(() => {
      throw new Error("should not run");
    });
    assert.isNull(
      await readWaylandClipboardPng({ platform: "linux", waylandDisplay: undefined, execFile }),
    );
    assert.isNull(
      await readWaylandClipboardPng({ platform: "darwin", waylandDisplay: "wayland-0", execFile }),
    );
    assert.equal(calls.length, 0);
  });
});
