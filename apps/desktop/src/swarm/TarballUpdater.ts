// oxlint-disable effecttsgo/node-builtin-import -- tarball installs shell out to tar and manage the on-disk install root outside the Effect runtime
// oxlint-disable effecttsgo/global-date -- progress throttling and release timestamps read the host clock in plain async helpers
// oxlint-disable effecttsgo/global-timers -- download requests abort on a host timer
// oxlint-disable t3code/no-global-process-runtime -- the tarball updater describes the process that runs it
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  ElectronUpdater,
  ElectronUpdaterCheckForUpdatesError,
  ElectronUpdaterDownloadUpdateError,
  ElectronUpdaterQuitAndInstallError,
  type ElectronUpdaterFeedUrl,
} from "../electron/ElectronUpdater.ts";
import {
  acquireInstallLock,
  readCurrentTarget,
  restoreCurrentSymlink,
  switchCurrentSymlink,
} from "./tarballInstall.ts";
import {
  DEFAULT_TARBALL_RELEASE_REPOSITORY,
  TARBALL_APP_EXECUTABLE,
  TARBALL_MANIFEST_FILE,
  TARBALL_PACKAGE_TYPE,
  isSafeTarballFileName,
  parseAppUpdateYml,
  parseTarballManifest,
  splitRepository,
  type TarballManifest,
} from "./tarballManifest.ts";

const USER_AGENT = "t3code-swarm-tarball-updater";
const PROGRESS_INTERVAL_MS = 100;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
/** M0 publishes one stable feed; a nightly tarball would need its own release channel. */
const SUPPORTED_CHANNEL = "latest";
const KEPT_ARCHIVES = 2;

export interface TarballUpdaterOptions {
  readonly appVersion: string;
  readonly resourcesPath: string;
  readonly cacheDirectory: string;
  /** `null` when the running build does not live in `<root>/<version>/`; installing then fails. */
  readonly installRoot: string | null;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly fetchImpl?: typeof fetch;
  readonly extractArchive?: (archivePath: string, destination: string) => Promise<void>;
  readonly listArchiveEntries?: (archivePath: string) => Promise<ReadonlyArray<string>>;
  readonly relaunch?: (input: {
    readonly execPath: string;
    readonly args: ReadonlyArray<string>;
  }) => Promise<void> | void;
  readonly quit?: () => void;
  readonly processId?: number;
  readonly now?: () => Date;
  readonly downloadTimeoutMs?: number;
  /** Explicit repair of the running version; a plain update never overwrites it. */
  readonly allowReinstall?: boolean;
  readonly installLockTimeoutMs?: number;
}

interface PendingUpdate {
  readonly manifest: TarballManifest;
  readonly archiveUrl: string;
}

interface DownloadedUpdate {
  readonly manifest: TarballManifest;
  readonly archivePath: string;
}

interface UpdaterState {
  feedUrl: string | null;
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  channel: string;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  fullChangelog: boolean;
  disableDifferentialDownload: boolean;
  pending: PendingUpdate | null;
  downloaded: DownloadedUpdate | null;
  installed: boolean;
}

const fetchText = async (fetchImpl: typeof fetch, url: string): Promise<string> => {
  const response = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": USER_AGENT },
    redirect: "follow",
  });
  if (!response.ok) {
    throw new Error(`Request for ${url} failed with HTTP ${response.status}.`);
  }
  return await response.text();
};

interface GitHubReleaseAsset {
  readonly name?: unknown;
  readonly browser_download_url?: unknown;
}

const githubReleaseUrl = (owner: string, repo: string, tag: string | null, fileName: string) =>
  tag === null
    ? `https://github.com/${owner}/${repo}/releases/latest/download/${fileName}`
    : `https://github.com/${owner}/${repo}/releases/download/${encodeURIComponent(tag)}/${fileName}`;

const manifestFromGitHub = async (
  fetchImpl: typeof fetch,
  owner: string,
  repo: string,
): Promise<{ readonly raw: string; readonly tag: string | null }> => {
  try {
    const release = JSON.parse(
      await fetchText(fetchImpl, `https://api.github.com/repos/${owner}/${repo}/releases/latest`),
    ) as { readonly tag_name?: unknown; readonly assets?: ReadonlyArray<GitHubReleaseAsset> };
    const tag = typeof release.tag_name === "string" ? release.tag_name : null;
    const asset = release.assets?.find((candidate) => candidate.name === TARBALL_MANIFEST_FILE);
    if (typeof asset?.browser_download_url === "string") {
      return { raw: await fetchText(fetchImpl, asset.browser_download_url), tag };
    }
  } catch {
    // The REST API needs no token for public repos, but rate limits and offline hosts happen.
  }
  return {
    raw: await fetchText(fetchImpl, githubReleaseUrl(owner, repo, null, TARBALL_MANIFEST_FILE)),
    tag: null,
  };
};

const runTarExtract = (archivePath: string, destination: string): Promise<void> =>
  new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      "tar",
      ["-xzf", archivePath, "-C", destination],
      { maxBuffer: 16 * 1024 * 1024 },
      (error) =>
        error === null
          ? resolve()
          : reject(new Error(`Could not extract ${archivePath}: ${error.message}`)),
    );
  });

const runTarList = (archivePath: string): Promise<ReadonlyArray<string>> =>
  new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      "tar",
      ["-tzf", archivePath],
      { maxBuffer: 64 * 1024 * 1024 },
      (error, stdout) =>
        error === null
          ? resolve(
              String(stdout)
                .split("\n")
                .map((line) => line.trim())
                .filter((line) => line.length > 0),
            )
          : reject(new Error(`Could not list ${archivePath}: ${error.message}`)),
    );
  });

/**
 * Archives come from a release server, but a compromised one must not write outside the staging
 * directory; reject absolute entries and `..` segments before extraction.
 */
export function assertSafeArchiveEntries(entries: ReadonlyArray<string>): void {
  for (const entry of entries) {
    if (entry.includes("\0")) {
      throw new Error("The update archive contains a NUL byte in a path.");
    }
    if (entry.startsWith("/")) {
      throw new Error(`The update archive contains an absolute path: ${entry}`);
    }
    const segments = entry.split(/[\\/]/u);
    if (segments.some((segment) => segment === "..")) {
      throw new Error(`The update archive escapes its root through: ${entry}`);
    }
  }
}

const isWithin = (directory: string, candidate: string): boolean => {
  const relative = NodePath.relative(directory, candidate);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
};

/** Byte-for-byte check after extraction: no symlink may point at a path outside the install. */
async function assertNoEscapingSymlinks(directory: string): Promise<void> {
  const entries = await NodeFSP.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = NodePath.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const target = await NodeFSP.readlink(path);
      const resolved = NodePath.resolve(NodePath.dirname(path), target);
      if (!isWithin(directory, resolved)) {
        throw new Error(
          `The update archive contains a symlink escaping the install: ${entry.name}`,
        );
      }
      continue;
    }
    if (entry.isDirectory()) await assertNoEscapingSymlinks(path);
  }
}

const pathExists = (path: string): Promise<boolean> =>
  NodeFSP.lstat(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );

const isFile = async (path: string): Promise<boolean> => {
  const stats = await NodeFSP.stat(path).catch(() => null);
  return stats?.isFile() ?? false;
};

/**
 * Archives from `electron-builder` carry a single top-level folder, but hand-made installs may be
 * flat; find the directory that holds the `t3code` executable either way.
 */
export async function resolveTarballArchiveRoot(directory: string): Promise<string | null> {
  const entries = await NodeFSP.readdir(directory, { withFileTypes: true }).catch(() => []);
  const directories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const candidates = [directory, ...directories.map((name) => NodePath.join(directory, name))];
  for (const candidate of candidates) {
    if (await isFile(NodePath.join(candidate, TARBALL_APP_EXECUTABLE))) return candidate;
  }
  return null;
}

const pendingFile = ".pending-install";
const decodePending = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.String,
      previousCurrentTarget: Schema.NullOr(Schema.String),
      backupPath: Schema.NullOr(Schema.String),
    }),
  ),
);

async function settlePending(root: string, version: string, recover: boolean) {
  if (!/^[0-9A-Za-z][0-9A-Za-z.+-]*$/u.test(version)) throw new Error("Invalid pending version");
  const target = NodePath.join(root, version);
  const marker = NodePath.join(target, pendingFile);
  if (!(await pathExists(marker))) return;
  const lock = await acquireInstallLock({ root });
  try {
    if (!(await pathExists(marker))) return;
    if (!(await NodeFSP.lstat(target)).isDirectory() || !(await NodeFSP.lstat(marker)).isFile()) {
      throw new Error("Invalid pending install location");
    }
    const pending = decodePending(await NodeFSP.readFile(marker, "utf8"));
    const { backupPath, previousCurrentTarget } = pending;
    const prefix = NodePath.join(root, `.backup-${version}-`);
    if (
      pending.version !== version ||
      (backupPath !== null &&
        (!backupPath.startsWith(prefix) || !/^\d+-\d+$/u.test(backupPath.slice(prefix.length))))
    ) {
      throw new Error("Invalid pending install metadata");
    }
    const current = readCurrentTarget(root);
    if (!recover) {
      if (current !== version) return;
      if (backupPath !== null) await NodeFSP.rm(backupPath, { recursive: true, force: true });
      await NodeFSP.unlink(marker);
      return;
    }
    if (current !== version && current !== previousCurrentTarget)
      throw new Error("current changed since install");
    if (backupPath !== null && !(await NodeFSP.lstat(backupPath)).isDirectory()) {
      throw new Error(`Invalid backup: ${backupPath}`);
    }
    await restoreCurrentSymlink({ root, target: previousCurrentTarget, processId: process.pid });
    if (backupPath === null) {
      await NodeFSP.rm(target, { recursive: true });
      return;
    }
    const failed = NodePath.join(root, `.trash-${NodeCrypto.randomUUID()}`);
    await NodeFSP.rename(target, failed);
    try {
      await NodeFSP.rename(backupPath, target);
    } catch (error) {
      try {
        await NodeFSP.rename(failed, target);
      } catch (restoreError) {
        throw new AggregateError(
          [error, restoreError],
          `Rollback failed: inspect ${backupPath} and ${failed}`,
          { cause: restoreError },
        );
      }
      throw error;
    }
    await NodeFSP.rm(failed, { recursive: true });
  } finally {
    await lock.release();
  }
}

export const recoverPendingInstall = (root: string, version: string) =>
  settlePending(root, version, true);

export const confirmTarballStartup = async (environment: {
  readonly resourcesPath: string;
  readonly appVersion: string;
}) => {
  const app = NodePath.dirname(environment.resourcesPath);
  if (NodePath.basename(app) !== environment.appVersion && NodePath.basename(app) !== "current")
    return;
  await settlePending(NodePath.dirname(app), environment.appVersion, false);
};

const installDownloadedArchive = async (input: {
  readonly archivePath: string;
  readonly version: string;
  readonly installRoot: string;
  readonly listArchiveEntries: (archivePath: string) => Promise<ReadonlyArray<string>>;
  readonly extractArchive: (archivePath: string, destination: string) => Promise<void>;
  readonly processId: number;
  readonly relaunch: () => Promise<void>;
}): Promise<void> => {
  const { installRoot, processId, version } = input;
  assertSafeArchiveEntries(await input.listArchiveEntries(input.archivePath));

  const previousTarget = readCurrentTarget(installRoot);
  const staging = NodePath.join(installRoot, `.staging-${version}-${processId}`);
  await NodeFSP.rm(staging, { recursive: true, force: true });
  await NodeFSP.mkdir(staging, { recursive: true });

  const target = NodePath.join(installRoot, version);
  const backup = NodePath.join(installRoot, `.backup-${version}-${processId}-${Date.now()}`);
  let backedUp = false;
  let moved = false;

  try {
    await input.extractArchive(input.archivePath, staging);
    await assertNoEscapingSymlinks(staging);
    const archiveRoot = await resolveTarballArchiveRoot(staging);
    if (archiveRoot === null) {
      throw new Error("The update archive does not contain the t3code executable.");
    }
    await NodeFSP.chmod(NodePath.join(archiveRoot, TARBALL_APP_EXECUTABLE), 0o755);

    if (await pathExists(NodePath.join(target, pendingFile)))
      throw new Error("Previous install is still unconfirmed");
    const replacing = await pathExists(target);
    await NodeFSP.writeFile(
      NodePath.join(archiveRoot, pendingFile),
      JSON.stringify({
        version,
        previousCurrentTarget: previousTarget,
        backupPath: replacing ? backup : null,
      }),
      { flag: "wx" },
    );
    if (replacing) {
      // Never delete the previous install first: a failed move must leave it recoverable.
      await NodeFSP.rename(target, backup);
      backedUp = true;
    }
    await NodeFSP.rename(archiveRoot, target);
    moved = true;
    await switchCurrentSymlink({ root: installRoot, target: version, processId });
    await input.relaunch();
  } catch (error) {
    const failures: unknown[] = [];
    try {
      await restoreCurrentSymlink({ root: installRoot, target: previousTarget, processId });
    } catch (failure) {
      failures.push(failure);
    }
    try {
      if (moved) await NodeFSP.rm(target, { recursive: true, force: true });
      if (backedUp) await NodeFSP.rename(backup, target);
    } catch (failure) {
      failures.push(failure);
    }
    if (failures.length)
      throw new AggregateError(
        [error, ...failures],
        `Rollback failed for ${target}, inspect ${backup} and current: ${failures.join(", ")}`,
        { cause: error },
      );
    throw error;
  } finally {
    await NodeFSP.rm(staging, { recursive: true, force: true });
  }
};

const pruneArchiveCache = async (cacheDirectory: string, keep: string): Promise<void> => {
  const entries = await NodeFSP.readdir(cacheDirectory).catch(() => [] as Array<string>);
  const archives = await Promise.all(
    entries
      .filter((entry) => entry.endsWith(".tar.gz") && entry !== keep)
      .map(async (entry) => ({
        entry,
        modified: await NodeFSP.stat(NodePath.join(cacheDirectory, entry))
          .then((stats) => stats.mtimeMs)
          .catch(() => 0),
      })),
  );
  archives.sort((left, right) => right.modified - left.modified);
  for (const stale of archives.slice(KEPT_ARCHIVES - 1)) {
    await NodeFSP.rm(NodePath.join(cacheDirectory, stale.entry), { force: true });
  }
};

export const makeTarballUpdater = (options: TarballUpdaterOptions) => {
  const fetchImpl = options.fetchImpl ?? fetch;
  const extractArchive = options.extractArchive ?? runTarExtract;
  const listArchiveEntries = options.listArchiveEntries ?? runTarList;
  const processId = options.processId ?? process.pid;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const now = options.now ?? (() => new Date());
  const downloadTimeoutMs = options.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
  const emitter = new NodeEvents.EventEmitter();
  const state: UpdaterState = {
    feedUrl: null,
    autoDownload: false,
    autoInstallOnAppQuit: false,
    channel: SUPPORTED_CHANNEL,
    allowPrerelease: false,
    allowDowngrade: false,
    fullChangelog: false,
    disableDifferentialDownload: false,
    pending: null,
    downloaded: null,
    installed: false,
  };
  let installInProgress = false;

  const emit = (event: string, payload?: unknown) => {
    // EventEmitter throws on an unhandled "error"; the Effect path already reports the failure.
    if (event === "error" && emitter.listenerCount(event) === 0) return;
    if (payload === undefined) emitter.emit(event);
    else emitter.emit(event, payload);
  };

  const readFeed = async (): Promise<{
    readonly provider: "generic" | "github";
    readonly url?: string;
    readonly owner?: string;
    readonly repo?: string;
  }> => {
    if (state.feedUrl !== null) return { provider: "generic", url: state.feedUrl };
    const packaged = await NodeFSP.readFile(
      NodePath.join(options.resourcesPath, "app-update.yml"),
      "utf8",
    ).catch(() => null);
    const feed = packaged === null ? null : parseAppUpdateYml(packaged);
    if (feed?.provider === "generic") return { provider: "generic", url: feed.url };
    if (feed?.provider === "github") {
      return { provider: "github", owner: feed.owner, repo: feed.repo };
    }
    return {
      provider: "github",
      ...(splitRepository(DEFAULT_TARBALL_RELEASE_REPOSITORY) ?? {
        owner: "xieyh2002",
        repo: "t3code",
      }),
    };
  };

  const resolvePendingUpdate = async (): Promise<PendingUpdate> => {
    const feed = await readFeed();
    if (feed.provider === "generic" && feed.url !== undefined) {
      const base = feed.url.replace(/\/+$/u, "");
      const raw = await fetchText(fetchImpl, `${base}/${TARBALL_MANIFEST_FILE}`);
      const manifest = await Effect.runPromise(parseTarballManifest(raw));
      return { manifest, archiveUrl: `${base}/${manifest.fileName}` };
    }
    const owner = feed.owner ?? "xieyh2002";
    const repo = feed.repo ?? "t3code";
    const { raw, tag } = await manifestFromGitHub(fetchImpl, owner, repo);
    const manifest = await Effect.runPromise(parseTarballManifest(raw));
    return { manifest, archiveUrl: githubReleaseUrl(owner, repo, tag, manifest.fileName) };
  };

  const assertSupportedManifest = (manifest: TarballManifest) => {
    if (state.channel !== SUPPORTED_CHANNEL) {
      throw new Error(
        `Linux tarball builds only update from the stable channel, but the "${state.channel}" channel is selected.`,
      );
    }
    if (manifest.channel !== SUPPORTED_CHANNEL) {
      throw new Error(
        `The release publishes a "${manifest.channel}" tarball, which a stable install cannot use.`,
      );
    }
    if (!isSafeTarballFileName(manifest.fileName)) {
      throw new Error(`Unsupported update archive name ${manifest.fileName}.`);
    }
    if (platform === "linux" && manifest.arch !== arch) {
      throw new Error(`The release offers ${manifest.arch}, but this install runs on ${arch}.`);
    }
  };

  const downloadArchive = async (pending: PendingUpdate): Promise<string> => {
    const { manifest } = pending;
    await NodeFSP.mkdir(options.cacheDirectory, { recursive: true });
    const destination = NodePath.join(options.cacheDirectory, manifest.fileName);
    const temporary = `${destination}.part-${processId}`;
    await NodeFSP.rm(temporary, { force: true });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), downloadTimeoutMs);
    let handle: Awaited<ReturnType<typeof NodeFSP.open>> | null = null;
    let succeeded = false;
    try {
      const response = await fetchImpl(pending.archiveUrl, {
        headers: { "user-agent": USER_AGENT },
        redirect: "follow",
        signal: controller.signal,
      });
      if (!response.ok || response.body === null) {
        throw new Error(`Downloading ${pending.archiveUrl} failed with HTTP ${response.status}.`);
      }
      const total =
        manifest.size > 0 ? manifest.size : Number(response.headers.get("content-length"));
      const hash = NodeCrypto.createHash("sha256");
      handle = await NodeFSP.open(temporary, "w");
      let transferred = 0;
      let lastPercent = -1;
      let lastEmittedAt = 0;
      for await (const chunk of response.body) {
        const buffer = Buffer.from(chunk);
        hash.update(buffer);
        await handle.write(buffer);
        transferred += buffer.byteLength;
        const percent = total > 0 ? Math.min(100, (transferred / total) * 100) : 0;
        const at = now().getTime();
        if (Math.floor(percent) !== lastPercent && at - lastEmittedAt >= PROGRESS_INTERVAL_MS) {
          lastPercent = Math.floor(percent);
          lastEmittedAt = at;
          emit("download-progress", {
            total,
            delta: buffer.byteLength,
            transferred,
            percent,
            bytesPerSecond: 0,
          });
        }
      }
      await handle.close();
      handle = null;

      const digest = hash.digest("hex");
      if (manifest.size > 0 && transferred !== manifest.size) {
        throw new Error(
          `Downloaded ${transferred} bytes of ${manifest.fileName}, but the manifest lists ${manifest.size}.`,
        );
      }
      if (digest !== manifest.sha256.toLowerCase()) {
        throw new Error(
          `Checksum mismatch for ${manifest.fileName}: expected ${manifest.sha256}, got ${digest}.`,
        );
      }
      await NodeFSP.rm(destination, { force: true });
      await NodeFSP.rename(temporary, destination);
      succeeded = true;
      emit("download-progress", {
        total: manifest.size,
        delta: 0,
        transferred: manifest.size,
        percent: 100,
        bytesPerSecond: 0,
      });
      await pruneArchiveCache(options.cacheDirectory, manifest.fileName);
      return destination;
    } finally {
      clearTimeout(timeout);
      if (handle !== null) await handle.close().catch(() => undefined);
      // A failed or aborted download must not leave a resumable-looking `.part` behind.
      if (!succeeded) await NodeFSP.rm(temporary, { force: true }).catch(() => undefined);
    }
  };

  const service = ElectronUpdater.of({
    setFeedURL: Effect.fn("TarballUpdater.setFeedURL")(function (feed: ElectronUpdaterFeedUrl) {
      return Effect.sync(() => {
        const url = (feed as { readonly url?: unknown }).url;
        state.feedUrl = typeof url === "string" && url.length > 0 ? url : null;
      });
    }),
    setAutoDownload: Effect.fn("TarballUpdater.setAutoDownload")(function (value: boolean) {
      return Effect.sync(() => {
        state.autoDownload = value;
      });
    }),
    setAutoInstallOnAppQuit: Effect.fn("TarballUpdater.setAutoInstallOnAppQuit")(function (
      value: boolean,
    ) {
      return Effect.sync(() => {
        state.autoInstallOnAppQuit = value;
      });
    }),
    setChannel: Effect.fn("TarballUpdater.setChannel")(function (channel: string) {
      return Effect.sync(() => {
        state.channel = channel;
      });
    }),
    setAllowPrerelease: Effect.fn("TarballUpdater.setAllowPrerelease")(function (value: boolean) {
      return Effect.sync(() => {
        state.allowPrerelease = value;
      });
    }),
    allowDowngrade: Effect.sync(() => state.allowDowngrade),
    setAllowDowngrade: Effect.fn("TarballUpdater.setAllowDowngrade")(function (value: boolean) {
      return Effect.sync(() => {
        state.allowDowngrade = value;
      });
    }),
    setFullChangelog: Effect.fn("TarballUpdater.setFullChangelog")(function (value: boolean) {
      return Effect.sync(() => {
        state.fullChangelog = value;
      });
    }),
    setDisableDifferentialDownload: Effect.fn("TarballUpdater.setDisableDifferentialDownload")(
      function (value: boolean) {
        return Effect.sync(() => {
          state.disableDifferentialDownload = value;
        });
      },
    ),
    checkForUpdates: Effect.suspend(() => {
      const channel = state.channel;
      return Effect.tryPromise({
        try: async () => {
          emit("checking-for-update");
          const pending = await resolvePendingUpdate();
          assertSupportedManifest(pending.manifest);
          const comparison = compareSemverVersions(pending.manifest.version, options.appVersion);
          const offerable =
            comparison > 0 ||
            (state.allowDowngrade && comparison !== 0) ||
            // An explicit repair re-runs the running version's installer.
            (options.allowReinstall === true && comparison === 0);
          if (!offerable) {
            state.pending = null;
            emit("update-not-available", {
              version: options.appVersion,
              releaseDate: now().toISOString(),
            });
            return;
          }
          state.pending = pending;
          emit("update-available", {
            version: pending.manifest.version,
            releaseName: pending.manifest.version,
            releaseDate: pending.manifest.releaseDate,
          });
        },
        catch: (cause) => new ElectronUpdaterCheckForUpdatesError({ channel, cause }),
      }).pipe(Effect.asVoid);
    }),
    downloadUpdate: Effect.suspend(() => {
      const channel = state.channel;
      return Effect.tryPromise({
        try: async () => {
          const pending = state.pending;
          if (pending === null) {
            throw new Error("No update is available to download.");
          }
          const archivePath = await downloadArchive(pending);
          state.downloaded = { manifest: pending.manifest, archivePath };
          emit("update-downloaded", {
            version: pending.manifest.version,
            releaseDate: pending.manifest.releaseDate,
            downloadedFile: archivePath,
          });
        },
        catch: (cause) => new ElectronUpdaterDownloadUpdateError({ channel, cause }),
      }).pipe(Effect.asVoid);
    }),
    quitAndInstall: Effect.fn("TarballUpdater.quitAndInstall")(function ({
      isSilent,
      isForceRunAfter,
    }: {
      readonly isSilent: boolean;
      readonly isForceRunAfter: boolean;
    }) {
      const channel = state.channel;
      return Effect.suspend(() => {
        const downloaded = state.downloaded;
        const installRoot = options.installRoot;
        return Effect.tryPromise({
          try: async () => {
            if (downloaded === null) throw new Error("No downloaded update to install.");
            if (state.installed) throw new Error("The downloaded update is already installed.");
            if (installRoot === null) {
              throw new Error(
                `This install does not live in <root>/<version>/ layout, so it cannot update itself.`,
              );
            }
            if (!options.allowReinstall && downloaded.manifest.version === options.appVersion) {
              throw new Error(
                `Version ${downloaded.manifest.version} is already running; refusing to overwrite it.`,
              );
            }
            if (installInProgress) {
              throw new Error("An update install is already in progress.");
            }
            installInProgress = true;
            try {
              const lock = await acquireInstallLock({
                root: installRoot,
                ...(options.installLockTimeoutMs === undefined
                  ? {}
                  : { timeoutMs: options.installLockTimeoutMs }),
              });
              try {
                await installDownloadedArchive({
                  archivePath: downloaded.archivePath,
                  version: downloaded.manifest.version,
                  installRoot,
                  listArchiveEntries,
                  extractArchive,
                  processId,
                  relaunch: async () => {
                    const execPath = NodePath.join(installRoot, "current", TARBALL_APP_EXECUTABLE);
                    await options.relaunch?.({ execPath, args: process.argv.slice(1) });
                  },
                });
                state.installed = true;
                state.downloaded = null;
              } finally {
                await lock.release();
              }
              options.quit?.();
            } finally {
              installInProgress = false;
            }
            // electron-updater reports quiet installs by not restarting; the tarball path always does.
            void isSilent;
            void isForceRunAfter;
          },
          catch: (cause) =>
            new ElectronUpdaterQuitAndInstallError({
              channel,
              isSilent,
              isForceRunAfter,
              cause,
            }),
        }).pipe(Effect.asVoid);
      });
    }),
    on: Effect.fn("TarballUpdater.on")(function <Args extends ReadonlyArray<unknown>>(
      eventName: string,
      listener: (...args: Args) => void,
    ) {
      const untypedListener = listener as unknown as (...args: ReadonlyArray<unknown>) => void;
      return Effect.acquireRelease(
        Effect.sync(() => {
          emitter.on(eventName, untypedListener);
        }),
        () =>
          Effect.sync(() => {
            emitter.removeListener(eventName, untypedListener);
          }),
      ).pipe(Effect.asVoid);
    }),
  });

  return {
    service,
    state,
    emitter,
  };
};

export type TarballUpdater = ReturnType<typeof makeTarballUpdater>["service"];

/** Exposed for the layer wiring and tests: a packaged tarball install ships this marker. */
export const isTarballPackageType = (raw: string): boolean => raw.trim() === TARBALL_PACKAGE_TYPE;
