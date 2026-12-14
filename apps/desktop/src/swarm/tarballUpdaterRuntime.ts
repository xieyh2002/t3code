// oxlint-disable effecttsgo/node-builtin-import -- Electron pre-ready wiring reads the packaged resources marker synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Electron from "electron";

import * as ElectronUpdater from "../electron/ElectronUpdater.ts";
import { inferTarballInstallRoot } from "./tarballInstall.ts";
import { isTarballPackageType, makeTarballUpdater } from "./TarballUpdater.ts";

const PACKAGE_TYPE_FILE = "package-type";

export const isTarballPackageInstall = (input: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly resourcesPath: string;
  readonly readFileSync: (path: string) => string;
}): boolean => {
  if (input.platform !== "linux" || !input.isPackaged) return false;
  try {
    return isTarballPackageType(
      input.readFileSync(NodePath.join(input.resourcesPath, PACKAGE_TYPE_FILE)),
    );
  } catch {
    return false;
  }
};

const updaterCacheDirectory = (homeDirectory: string): string =>
  NodePath.join(
    process.env.XDG_CACHE_HOME ?? NodePath.join(homeDirectory, ".cache"),
    "t3code-swarm-updater",
  );

const makeTarballLayer = () => {
  const homeDirectory = NodeOS.homedir();
  const service = makeTarballUpdater({
    appVersion: Electron.app.getVersion(),
    resourcesPath: process.resourcesPath,
    cacheDirectory: updaterCacheDirectory(homeDirectory),
    installRoot: inferTarballInstallRoot({
      execPath: process.execPath,
      homeDirectory,
      existsSync: NodeFS.existsSync,
    }),
    relaunch: ({ execPath, args }) => {
      Electron.app.relaunch({ execPath, args: [...args] });
    },
    quit: () => {
      Electron.app.exit(0);
    },
  }).service;
  return Layer.succeed(ElectronUpdater.ElectronUpdater, service);
};

const layer: Layer.Layer<ElectronUpdater.ElectronUpdater> = Layer.unwrap(
  Effect.sync(makeTarballLayer),
);

/**
 * A packaged tarball install has no AppImage/deb for electron-updater to replace, so it swaps in
 * the fork's updater; every other build keeps the official layer untouched.
 */
export const resolveLayer = (
  fallback: Layer.Layer<ElectronUpdater.ElectronUpdater>,
): Layer.Layer<ElectronUpdater.ElectronUpdater> =>
  isTarballPackageInstall({
    platform: process.platform, // oxlint-disable-line t3code/no-global-process-runtime -- Electron pre-ready wiring has no Effect runtime
    isPackaged: Electron.app.isPackaged,
    resourcesPath: process.resourcesPath,
    readFileSync: (path) => NodeFS.readFileSync(path, "utf8"),
  })
    ? layer
    : fallback;
