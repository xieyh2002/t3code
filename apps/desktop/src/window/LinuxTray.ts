import { msg } from "gt-i18n";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as Electron from "electron";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import { m } from "../i18n/messages.ts";

import { mainWaylandSession, pastePreferences } from "../waylandSession.ts";
export { glassOptions } from "../electron/LinuxGlassWindow.ts";

const TRAY_ICON_SIZE = 32;

class TrayUnavailableError extends Schema.TaggedError<TrayUnavailableError>()(
  "TrayUnavailableError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The Linux system tray could not be created.";
  }
}

const logTrayUnavailable = (cause: unknown) =>
  Effect.logWarning("Could not enable the Linux system tray; closing the window instead.", cause);

export interface TrayCloseBehaviorWindow {
  on(event: "close", listener: (event: Electron.Event) => void): void;
  once(event: "closed", listener: () => void): void;
  removeListener(event: "close", listener: (event: Electron.Event) => void): void;
  hide(): void;
}

/**
 * A close is swallowed only while a tray exists to bring the window back. Pass `null` and the
 * window keeps Electron's normal close, which is the graceful degradation on compositors without
 * a tray host.
 */
export function installTrayCloseBehavior(
  window: TrayCloseBehaviorWindow,
  tray: Pick<Electron.Tray, "destroy" | "isDestroyed"> | null,
  isQuitting: () => boolean,
): void {
  if (tray === null) return;
  const onClose = (event: Electron.Event) => {
    if (isQuitting() || tray.isDestroyed()) return;
    event.preventDefault();
    window.hide();
  };
  window.once("closed", () => {
    window.removeListener("close", onClose);
    try {
      tray.destroy();
    } catch {
      // A compositor that already dropped the icon leaves nothing to destroy.
    }
  });
  window.on("close", onClose);
}

export function initializeTray(
  window: TrayCloseBehaviorWindow,
  tray: Pick<Electron.Tray, "destroy" | "isDestroyed">,
  quitting: () => boolean,
  setup: () => void,
) {
  return Effect.try({
    try: () => {
      setup();
      installTrayCloseBehavior(window, tray, quitting);
    },
    catch: (cause) => new TrayUnavailableError({ cause }),
  }).pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        yield* Effect.try({
          try: () => tray.destroy(),
          catch: (cause) => new TrayUnavailableError({ cause }),
        }).pipe(Effect.catch(logTrayUnavailable));
        yield* logTrayUnavailable(error);
      }),
    ),
  );
}

const createTray = Effect.fn("LinuxTray.create")(function* (
  iconPaths: DesktopAssets.DesktopIconPaths,
) {
  const iconPath = [iconPaths.png, iconPaths.ico, iconPaths.icns]
    .map((candidate) => Option.getOrNull(candidate))
    .find((candidate) => candidate !== null);
  if (iconPath === undefined) {
    yield* logTrayUnavailable("no desktop icon was found");
    return null;
  }
  return yield* Effect.try({
    try: () => {
      const icon = Electron.nativeImage
        .createFromPath(iconPath)
        .resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE });
      if (icon.isEmpty()) throw new Error(`The tray icon at ${iconPath} is empty.`);
      return new Electron.Tray(icon);
    },
    catch: (cause) => new TrayUnavailableError({ cause }),
  }).pipe(
    Effect.catch((error) => logTrayUnavailable(error).pipe(Effect.as(null))),
    Effect.map((tray) => tray as Electron.Tray | null),
  );
});

export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const assets = yield* DesktopAssets.DesktopAssets;
  const desktopState = yield* DesktopState.DesktopState;
  const electronApp = yield* ElectronApp.ElectronApp;
  const context = yield* Effect.context();

  return {
    pastePreferences: pastePreferences(mainWaylandSession(environment.platform)),
    attach: Effect.fn("LinuxTray.attach")(function* (window: Electron.BrowserWindow) {
      if (environment.platform !== "linux") return;
      const tray = yield* createTray(yield* assets.iconPaths);
      if (tray === null) return;

      const reveal = () => {
        if (window.isDestroyed()) return;
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
      };
      const quitting = () => Effect.runSyncWith(context)(Ref.get(desktopState.quitting));

      yield* initializeTray(window, tray, quitting, () => {
        tray.on("click", reveal);
        tray.setToolTip(environment.displayName);
        tray.setContextMenu(
          Electron.Menu.buildFromTemplate([
            { label: m(msg("Show Window")), click: reveal },
            { type: "separator" },
            {
              label: m(msg("Quit")),
              click: () => {
                Effect.runForkWith(context)(electronApp.quit);
              },
            },
          ]),
        );
      });
    }),
  };
});
