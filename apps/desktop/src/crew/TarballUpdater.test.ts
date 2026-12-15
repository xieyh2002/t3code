// oxlint-disable effecttsgo/node-builtin-import -- these tests drive the real filesystem, the system tar, and a local HTTP server
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { renderUrlHandlerDesktopEntry } from "../app/DesktopLinuxUrlHandler.ts";
import * as ElectronUpdater from "../electron/ElectronUpdater.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import { makeHarness } from "../updates/updatesTestHarness.ts";
import * as TarballInstall from "./tarballInstall.ts";
import {
  TARBALL_MANIFEST_FILE,
  TARBALL_PACKAGE_TYPE,
  parseAppUpdateYml,
  parseChecksumFile,
  parseTarballManifest,
  renderAppUpdateYml,
  renderChecksumFile,
  splitRepository,
  tarballArchiveName,
  type TarballManifest,
} from "./tarballManifest.ts";
import {
  assertSafeArchiveEntries,
  confirmTarballStartup,
  recoverPendingInstall,
  makeTarballUpdater,
  resolveTarballArchiveRoot,
} from "./TarballUpdater.ts";
import { isTarballPackageInstall } from "./tarballUpdaterRuntime.ts";

const VERSION = "0.1.16-crew.1";
const NEXT_VERSION = "0.1.16-crew.2";
const ARCH = "x64";

// DesktopUpdates decodes these payloads with its own private schemas; keep the shapes identical.
const UpdateInfo = Schema.Struct({
  version: Schema.String,
  releaseNotes: Schema.optional(Schema.Unknown),
  releaseName: Schema.optional(Schema.NullOr(Schema.String)),
  releaseDate: Schema.optional(Schema.String),
  downloadedFile: Schema.optional(Schema.String),
});
const DownloadProgressInfo = Schema.Struct({ percent: Schema.Number });
const decodeUpdateInfo = Schema.decodeUnknownEffect(UpdateInfo);
const decodeDownloadProgress = Schema.decodeUnknownEffect(DownloadProgressInfo);

const makeTempDirectory = (prefix: string) =>
  Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), prefix)));

const removeDirectory = (path: string) =>
  Effect.promise(() => NodeFSP.rm(path, { recursive: true, force: true }));

const pathIsFile = (path: string) =>
  Effect.promise(() =>
    NodeFSP.stat(path).then(
      (stats) => stats.isFile(),
      () => false,
    ),
  );

const sha256 = (value: Buffer) => NodeCrypto.createHash("sha256").update(value).digest("hex");

const manifestFor = (input: {
  readonly version: string;
  readonly archive: Buffer;
  readonly fileName?: string;
  readonly sha256?: string;
}): TarballManifest => ({
  version: input.version,
  channel: "latest",
  arch: ARCH,
  fileName: input.fileName ?? tarballArchiveName(input.version, ARCH),
  sha256: input.sha256 ?? sha256(input.archive),
  size: input.archive.byteLength,
  releaseDate: "2026-12-14T00:00:00.000Z",
});

const buildTarGz = (input: {
  readonly directory: string;
  readonly archivePath: string;
  readonly topLevel: string | null;
}) =>
  Effect.promise(
    () =>
      new Promise<void>((resolve, reject) => {
        const args =
          input.topLevel === null
            ? ["-czf", input.archivePath, "-C", input.directory, "."]
            : ["-czf", input.archivePath, "-C", input.directory, input.topLevel];
        NodeChildProcess.execFile("tar", args, (error) =>
          error === null ? resolve() : reject(error),
        );
      }),
  );

/** Lays out `<parent>/<topLevel>/t3code` and returns the resulting `.tar.gz`. */
const buildFakeAppArchive = (input: {
  readonly root: string;
  readonly version: string;
  readonly topLevel: string | null;
}) =>
  Effect.gen(function* () {
    const parent = NodePath.join(input.root, `archive-source-${input.version}`);
    const appDirectory = NodePath.join(parent, input.topLevel ?? "flat");
    yield* Effect.promise(() =>
      NodeFSP.mkdir(NodePath.join(appDirectory, "resources"), { recursive: true }),
    );
    yield* Effect.promise(() =>
      NodeFSP.writeFile(
        NodePath.join(appDirectory, "t3code"),
        `#!/bin/sh\necho ${input.version}\n`,
        {
          mode: 0o755,
        },
      ),
    );
    yield* Effect.promise(() =>
      NodeFSP.writeFile(
        NodePath.join(appDirectory, "resources", "package-type"),
        `${TARBALL_PACKAGE_TYPE}\n`,
      ),
    );
    const archivePath = NodePath.join(input.root, `${input.version}.tar.gz`);
    yield* buildTarGz({ directory: parent, archivePath, topLevel: input.topLevel });
    return (yield* Effect.promise(() => NodeFSP.readFile(archivePath))) as Buffer;
  });

interface UpdateServer {
  readonly url: string;
  readonly requests: Array<string>;
  readonly server: NodeHttp.Server;
}

const startUpdateServer = (input: {
  readonly manifest: TarballManifest;
  readonly archive: Buffer;
}) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<UpdateServer>((resolve, reject) => {
          const requests: Array<string> = [];
          const server = NodeHttp.createServer((request, response) => {
            const path = (request.url ?? "/").split("?")[0] ?? "/";
            requests.push(path);
            if (path === `/${TARBALL_MANIFEST_FILE}`) {
              response.writeHead(200, { "content-type": "application/json" });
              response.end(JSON.stringify(input.manifest));
              return;
            }
            if (path === `/${input.manifest.fileName}`) {
              response.writeHead(200, {
                "content-type": "application/gzip",
                "content-length": String(input.archive.byteLength),
              });
              response.end(input.archive);
              return;
            }
            response.writeHead(404).end("not found");
          });
          server.once("error", reject);
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            if (address === null || typeof address === "string") {
              reject(new Error("the test server did not bind a port"));
              return;
            }
            resolve({ url: `http://127.0.0.1:${address.port}`, requests, server });
          });
        }),
    ),
    ({ server }) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            // fetch keeps sockets alive, and close() waits for them; drop them first.
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      ),
  );

interface RecordedEvents {
  readonly names: Array<string>;
  readonly payloads: Map<string, Array<unknown>>;
}

const EVENT_NAMES = [
  "checking-for-update",
  "update-available",
  "update-not-available",
  "download-progress",
  "update-downloaded",
  "error",
] as const;

/** Listeners live for the whole test: the updater owns the EventEmitter and is discarded after it. */
const recordEvents = (updater: ReturnType<typeof makeTarballUpdater>): RecordedEvents => {
  const recorded: RecordedEvents = { names: [], payloads: new Map() };
  for (const name of EVENT_NAMES) {
    updater.emitter.on(name, (...args: ReadonlyArray<unknown>) => {
      recorded.names.push(name);
      const entries = recorded.payloads.get(name) ?? [];
      entries.push(args[0]);
      recorded.payloads.set(name, entries);
    });
  }
  return recorded;
};

const makeUpdater = (input: {
  readonly root: string;
  readonly resourcesPath: string;
  readonly appVersion?: string;
  readonly installRoot?: string | null;
  readonly relaunch?: (options: {
    readonly execPath: string;
    readonly args: ReadonlyArray<string>;
  }) => void;
  readonly quit?: () => void;
  readonly allowReinstall?: boolean;
  readonly installLockTimeoutMs?: number;
  readonly downloadTimeoutMs?: number;
}) =>
  makeTarballUpdater({
    appVersion: input.appVersion ?? VERSION,
    resourcesPath: input.resourcesPath,
    cacheDirectory: NodePath.join(input.root, "cache"),
    installRoot: input.installRoot === undefined ? input.root : input.installRoot,
    platform: "linux",
    arch: ARCH,
    processId: 4242,
    ...(input.relaunch === undefined ? {} : { relaunch: input.relaunch }),
    ...(input.quit === undefined ? {} : { quit: input.quit }),
    ...(input.allowReinstall === undefined ? {} : { allowReinstall: input.allowReinstall }),
    ...(input.installLockTimeoutMs === undefined
      ? {}
      : { installLockTimeoutMs: input.installLockTimeoutMs }),
    ...(input.downloadTimeoutMs === undefined
      ? {}
      : { downloadTimeoutMs: input.downloadTimeoutMs }),
  });

const useGenericFeed = (
  updater: ReturnType<typeof makeTarballUpdater>,
  url: string,
): Effect.Effect<void> =>
  updater.service.setFeedURL({
    provider: "generic",
    url,
  } as ElectronUpdater.ElectronUpdaterFeedUrl);

const withWorkspace = <A, E, R>(
  run: (workspace: {
    readonly root: string;
    readonly resourcesPath: string;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const root = yield* makeTempDirectory("t3-crew-updater-");
    const resourcesPath = NodePath.join(root, "install", VERSION, "resources");
    yield* Effect.promise(() => NodeFSP.mkdir(resourcesPath, { recursive: true }));
    return yield* run({ root, resourcesPath }).pipe(Effect.ensuring(removeDirectory(root)));
  });

describe("tarball manifest", () => {
  const validManifest = () => manifestFor({ version: VERSION, archive: Buffer.from("bytes") });

  it.effect("round-trips the generated document", () =>
    Effect.gen(function* () {
      const manifest = validManifest();
      assert.deepEqual(yield* parseTarballManifest(JSON.stringify(manifest)), manifest);
    }),
  );

  it.effect("rejects unsafe file names, versions and digests", () =>
    Effect.gen(function* () {
      const rejects = (patch: Record<string, unknown>) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(
            parseTarballManifest(JSON.stringify({ ...validManifest(), ...patch })),
          );
          assert.isTrue(Exit.isFailure(exit), `expected ${JSON.stringify(patch)} to be rejected`);
        });
      yield* rejects({ fileName: "../escape.tar.gz" });
      yield* rejects({ fileName: "update.zip" });
      yield* rejects({ version: "../0.1.17" });
      yield* rejects({ sha256: "not-a-digest" });
      yield* rejects({ size: -1 });
      yield* rejects({ releaseDate: 12 });
      assert.isTrue(
        Exit.isSuccess(
          yield* Effect.exit(
            parseTarballManifest(JSON.stringify({ ...validManifest(), staleKey: "x" })),
          ),
        ),
      );
    }),
  );

  it("formats checksums and update feeds the way the desktop app parses them", () => {
    const manifest = validManifest();
    assert.deepEqual(parseChecksumFile(renderChecksumFile(manifest.sha256, manifest.fileName)), {
      sha256: manifest.sha256,
      fileName: manifest.fileName,
    });
    assert.isNull(parseChecksumFile("garbage"));

    assert.deepEqual(
      parseAppUpdateYml(
        renderAppUpdateYml({ provider: "github", owner: "xieyh2002", repo: "t3code" }, "latest"),
      ),
      { provider: "github", owner: "xieyh2002", repo: "t3code" },
    );
    assert.deepEqual(
      parseAppUpdateYml(renderAppUpdateYml({ provider: "generic", url: "http://localhost:3000/" })),
      { provider: "generic", url: "http://localhost:3000" },
    );
    assert.isNull(parseAppUpdateYml("provider: github\nowner: only-owner\n"));
    assert.deepEqual(splitRepository("xieyh2002/t3code"), { owner: "xieyh2002", repo: "t3code" });
    assert.isNull(splitRepository("owner/repo/extra"));
  });
});

describe("TarballUpdater", () => {
  it.effect("offers 0.1.16-crew.2 to a 0.1.16-crew.1 install", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const manifest = manifestFor({ version: NEXT_VERSION, archive });
        const server = yield* startUpdateServer({ manifest, archive });
        const updater = makeUpdater({ root, resourcesPath });
        const events = recordEvents(updater);
        const serviceEvents: Array<string> = [];
        yield* updater.service.on("update-available", () => {
          serviceEvents.push("update-available");
        });
        yield* useGenericFeed(updater, server.url);

        yield* updater.service.checkForUpdates(false);

        assert.include(events.names, "checking-for-update");
        assert.include(events.names, "update-available");
        assert.deepEqual(serviceEvents, ["update-available"]);
        const info = yield* decodeUpdateInfo(events.payloads.get("update-available")?.[0]);
        assert.equal(info.version, NEXT_VERSION);
        assert.equal(info.releaseDate, manifest.releaseDate);
      }),
    ),
  );

  it.effect("moves from 0.1.16-crew.N to 0.1.17-crew.1 and stays quiet when current", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = Buffer.from("check-only");
        const check = (version: string) =>
          Effect.gen(function* () {
            const server = yield* startUpdateServer({
              manifest: manifestFor({ version, archive }),
              archive,
            });
            const updater = makeUpdater({ root, resourcesPath });
            const events = recordEvents(updater);
            yield* useGenericFeed(updater, server.url);
            yield* updater.service.checkForUpdates(false);
            return events;
          });

        assert.include((yield* check("0.1.17-crew.1")).names, "update-available");
        assert.include((yield* check(VERSION)).names, "update-not-available");
        assert.notInclude((yield* check(VERSION)).names, "update-available");
      }),
    ),
  );

  it.effect("honours allowDowngrade for an older build", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = Buffer.from("downgrade");
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: "0.1.15-crew.4", archive }),
          archive,
        });
        const updater = makeUpdater({ root, resourcesPath });
        const events = recordEvents(updater);
        yield* useGenericFeed(updater, server.url);

        yield* updater.service.checkForUpdates(false);
        assert.include(events.names, "update-not-available");
        assert.isFalse(yield* updater.service.allowDowngrade);

        yield* updater.service.setAllowDowngrade(true);
        yield* updater.service.checkForUpdates(false);
        assert.include(events.names, "update-available");
      }),
    ),
  );

  it.effect("downloads with progress, verifies SHA-256 and installs atomically", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        const relaunches: Array<string> = [];
        let quit = 0;
        const updater = makeUpdater({
          root,
          resourcesPath,
          relaunch: (input) => {
            relaunches.push(input.execPath);
          },
          quit: () => {
            quit += 1;
          },
        });
        const events = recordEvents(updater);
        yield* useGenericFeed(updater, server.url);

        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;

        const progress = events.payloads.get("download-progress") ?? [];
        assert.isAtLeast(progress.length, 1);
        const lastProgress = yield* decodeDownloadProgress(progress[progress.length - 1]);
        assert.equal(lastProgress.percent, 100);

        const downloaded = yield* decodeUpdateInfo(events.payloads.get("update-downloaded")?.[0]);
        assert.equal(downloaded.version, NEXT_VERSION);
        const downloadedFile = downloaded.downloadedFile ?? "";
        assert.isTrue(downloadedFile.startsWith(NodePath.join(root, "cache")));
        assert.isTrue(
          (yield* Effect.promise(() => NodeFSP.readFile(downloadedFile))).equals(archive),
        );

        yield* updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true });

        assert.isTrue(yield* pathIsFile(NodePath.join(root, NEXT_VERSION, "t3code")));
        const target = yield* Effect.promise(() =>
          NodeFSP.readlink(NodePath.join(root, "current")),
        );
        assert.equal(target, NEXT_VERSION);
        const marker = NodePath.join(root, NEXT_VERSION, ".pending-install");
        assert.isTrue(yield* pathIsFile(marker));
        makeUpdater({ root, resourcesPath, appVersion: NEXT_VERSION });
        assert.isTrue(yield* pathIsFile(marker));
        yield* Effect.promise(() =>
          confirmTarballStartup({
            resourcesPath: NodePath.join(root, NEXT_VERSION, "resources"),
            appVersion: NEXT_VERSION,
          }),
        );
        assert.isFalse(yield* pathIsFile(marker));
        assert.deepEqual(relaunches, [NodePath.join(root, "current", "t3code")]);
        assert.equal(quit, 1);
        const leftovers = yield* Effect.promise(() => NodeFSP.readdir(root));
        assert.deepEqual(
          leftovers.filter((entry) => entry.startsWith(".staging-")),
          [],
        );
      }),
    ),
  );

  it.effect("rejects a tampered archive and leaves no partial download", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: manifestFor({
            version: NEXT_VERSION,
            archive,
            sha256: sha256(Buffer.from("something-else")),
          }),
          archive,
        });
        const updater = makeUpdater({ root, resourcesPath });
        yield* useGenericFeed(updater, server.url);

        yield* updater.service.checkForUpdates(false);
        const exit = yield* Effect.exit(updater.service.downloadUpdate);
        assert.isTrue(Exit.isFailure(exit));
        if (Exit.isFailure(exit)) {
          assert.include(Cause.pretty(exit.cause), "ElectronUpdaterDownloadUpdateError");
        }
        const leftovers = yield* Effect.promise(() =>
          NodeFSP.readdir(NodePath.join(root, "cache")).catch(() => [] as Array<string>),
        );
        assert.deepEqual(
          leftovers.filter((entry) => entry.includes(".part-")),
          [],
        );
        assert.isFalse(yield* pathIsFile(NodePath.join(root, NEXT_VERSION, "t3code")));
      }),
    ),
  );

  it.effect("replaces an existing version directory and works from a flat archive", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({ root, version: NEXT_VERSION, topLevel: null });
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        const relaunches: Array<string> = [];
        const updater = makeUpdater({
          root,
          resourcesPath,
          relaunch: (input) => {
            relaunches.push(input.execPath);
          },
        });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;

        yield* Effect.promise(() =>
          NodeFSP.mkdir(NodePath.join(root, NEXT_VERSION), { recursive: true }),
        );
        yield* Effect.promise(() =>
          NodeFSP.writeFile(NodePath.join(root, NEXT_VERSION, "stale"), "old"),
        );
        yield* updater.service.quitAndInstall({ isSilent: true, isForceRunAfter: false });

        assert.isFalse(yield* pathIsFile(NodePath.join(root, NEXT_VERSION, "stale")));
        assert.isTrue(yield* pathIsFile(NodePath.join(root, NEXT_VERSION, "t3code")));
        assert.deepEqual(relaunches, [NodePath.join(root, "current", "t3code")]);
      }),
    ),
  );

  it.effect("falls back to resources/app-update.yml for the feed", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = Buffer.from("generic-feed");
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        yield* Effect.promise(() =>
          NodeFSP.writeFile(
            NodePath.join(resourcesPath, "app-update.yml"),
            renderAppUpdateYml({ provider: "generic", url: server.url }),
          ),
        );
        const updater = makeUpdater({ root, resourcesPath });
        yield* updater.service.checkForUpdates(false);
        assert.equal(server.requests[0], `/${TARBALL_MANIFEST_FILE}`);
      }),
    ),
  );

  it.effect("refuses to install when the layout has no install root", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        const updater = makeUpdater({ root, resourcesPath, installRoot: null });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;
        const exit = yield* Effect.exit(
          updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true }),
        );
        assert.isTrue(Exit.isFailure(exit));
      }),
    ),
  );
});

describe("tarball install layout", () => {
  it.effect("finds the app directory in single-folder and flat archives", () =>
    Effect.gen(function* () {
      const root = yield* makeTempDirectory("t3-crew-archive-");
      yield* Effect.gen(function* () {
        const nested = NodePath.join(root, "nested", "T3-Code-x");
        yield* Effect.promise(() => NodeFSP.mkdir(nested, { recursive: true }));
        yield* Effect.promise(() =>
          NodeFSP.writeFile(NodePath.join(nested, "t3code"), "", { mode: 0o755 }),
        );
        assert.equal(
          yield* Effect.promise(() => resolveTarballArchiveRoot(NodePath.join(root, "nested"))),
          nested,
        );

        const flat = NodePath.join(root, "flat");
        yield* Effect.promise(() => NodeFSP.mkdir(flat, { recursive: true }));
        yield* Effect.promise(() =>
          NodeFSP.writeFile(NodePath.join(flat, "t3code"), "", { mode: 0o755 }),
        );
        assert.equal(yield* Effect.promise(() => resolveTarballArchiveRoot(flat)), flat);

        const empty = NodePath.join(root, "empty");
        yield* Effect.promise(() => NodeFSP.mkdir(empty, { recursive: true }));
        assert.isNull(yield* Effect.promise(() => resolveTarballArchiveRoot(empty)));
      }).pipe(Effect.ensuring(removeDirectory(root)));
    }),
  );

  it("points launchers at <root>/current and keeps user Exec flags", () => {
    const root = "/home/user/.local/opt/t3-code";
    const execPath = NodePath.join(root, VERSION, "t3code");
    const exists = (path: string) =>
      path === NodePath.join(root, "current") || path === NodePath.join(root, "current", "t3code");

    assert.deepEqual(TarballInstall.detectTarballInstallLayout({ execPath, existsSync: exists }), {
      root,
      version: VERSION,
      appDirectory: NodePath.dirname(execPath),
      currentExecutable: NodePath.join(root, "current", "t3code"),
    });
    // The official 0.1.16 build nests the app under opt/<product name>.
    const officialExec = NodePath.join(root, "0.1.16", "opt", "T3 Code (Beta)", "t3code");
    assert.deepEqual(
      TarballInstall.detectTarballInstallLayout({ execPath: officialExec, existsSync: exists }),
      {
        root,
        version: "0.1.16",
        appDirectory: NodePath.dirname(officialExec),
        currentExecutable: NodePath.join(root, "current", "t3code"),
      },
    );
    assert.equal(
      TarballInstall.resolveStableLinuxExecTarget({ execPath, existsSync: exists }),
      NodePath.join(root, "current", "t3code"),
    );
    assert.equal(
      TarballInstall.resolveStableLinuxExecTarget({ execPath, existsSync: () => false }),
      execPath,
    );
    assert.equal(
      TarballInstall.inferTarballInstallRoot({
        execPath: NodePath.join("/home/user/.local/opt/t3-code", VERSION, "t3code"),
        homeDirectory: "/home/user",
        existsSync: () => false,
      }),
      root,
    );
    assert.isNull(
      TarballInstall.inferTarballInstallRoot({
        execPath: `/opt/elsewhere/${VERSION}/t3code`,
        homeDirectory: "/home/user",
        existsSync: () => false,
      }),
    );

    const shim = TarballInstall.stabilizeCliShimTarget(
      {
        kind: "direct" as const,
        executable: execPath,
        entry: NodePath.join(root, VERSION, "resources", "app.asar", "bin.mjs"),
      },
      { existsSync: exists },
    );
    assert.equal(shim.executable, NodePath.join(root, "current", "t3code"));
    assert.equal(shim.entry, NodePath.join(root, "current", "resources", "app.asar", "bin.mjs"));
  });

  it.effect("PreReady 和 Ready 连续生成启动项时保留稳定路径与完整参数", () =>
    withWorkspace(({ root }) =>
      Effect.gen(function* () {
        const desktopEntryPath = NodePath.join(root, "com.t3tools.T3Code.desktop");
        const execPath = NodePath.join(root, VERSION, "t3code");
        const args = '--ozone-platform=x11  --path "a b" %U';
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(NodePath.dirname(execPath), { recursive: true });
          await NodeFSP.writeFile(execPath, "");
          await linkCurrent(root, VERSION);
          await NodeFSP.writeFile(
            desktopEntryPath,
            `[Desktop Entry]\nExec="${execPath}" ${args}\n`,
          );
        });
        const input = {
          desktopEntryPath,
          scheme: "t3code",
          displayName: "T3 Code",
          execTarget: TarballInstall.resolveStableLinuxExecTarget({
            execPath,
            existsSync: NodeFS.existsSync,
          }),
        };
        const preReady = renderUrlHandlerDesktopEntry(input);
        assert.include(preReady, `Exec=${root}/current/t3code ${args}`);
        yield* Effect.promise(() => NodeFSP.writeFile(desktopEntryPath, preReady));
        const previousEntry = yield* Effect.promise(() =>
          NodeFSP.readFile(desktopEntryPath, "utf8"),
        );
        const ready = renderUrlHandlerDesktopEntry({ ...input, previousEntry });
        assert.equal(ready, preReady);
      }),
    ),
  );
});

describe("DesktopUpdates", () => {
  it.effect("enables updates for a packaged tarball install", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        assert.equal((yield* updates.getState).status, "idle");
      }).pipe(
        Effect.provide(
          makeHarness({ platform: "linux", packageType: `${TARBALL_PACKAGE_TYPE}\n` }).layer,
        ),
      ),
    ),
  );

  it("recognises the packaged marker for the tarball updater layer", () => {
    const detect = (input: {
      readonly isPackaged: boolean;
      readonly contents: string | (() => string);
    }) =>
      isTarballPackageInstall({
        platform: "linux",
        isPackaged: input.isPackaged,
        resourcesPath: "/opt/t3-code/current/resources",
        readFileSync: () => {
          if (typeof input.contents !== "string") return input.contents();
          return input.contents;
        },
      });

    assert.isTrue(detect({ isPackaged: true, contents: `${TARBALL_PACKAGE_TYPE}\n` }));
    assert.isFalse(detect({ isPackaged: true, contents: "deb\n" }));
    assert.isFalse(detect({ isPackaged: false, contents: `${TARBALL_PACKAGE_TYPE}\n` }));
    assert.isFalse(
      detect({
        isPackaged: true,
        contents: () => {
          throw new Error("missing");
        },
      }),
    );
  });
});

const buildUnsafeArchive = async (input: {
  readonly root: string;
  readonly version: string;
  readonly transform?: string;
  readonly entries?: ReadonlyArray<string>;
  readonly prepare: (directory: string) => Promise<void>;
}) => {
  const source = NodePath.join(input.root, `unsafe-source-${input.version}`);
  await NodeFSP.mkdir(source, { recursive: true });
  await input.prepare(source);
  const archivePath = NodePath.join(input.root, `${input.version}-unsafe.tar.gz`);
  const args = [
    "-czf",
    archivePath,
    "-C",
    source,
    ...(input.transform === undefined ? [] : [`--transform=${input.transform}`]),
    ...(input.entries ?? ["."]),
  ];
  await new Promise<void>((resolve, reject) => {
    NodeChildProcess.execFile("tar", args, (error) => (error === null ? resolve() : reject(error)));
  });
  return (await NodeFSP.readFile(archivePath)) as Buffer;
};

const linkCurrent = async (root: string, target: string) => {
  await NodeFSP.rm(NodePath.join(root, "current"), { force: true });
  await NodeFSP.symlink(target, NodePath.join(root, "current"));
};

describe("TarballUpdater hardening", () => {
  it("rejects traversal and absolute archive entries", () => {
    assert.doesNotThrow(() => assertSafeArchiveEntries(["T3-Code/app/t3code", "./resources/x"]));
    assert.throws(() => assertSafeArchiveEntries(["../pwn.txt"]), /escapes its root/u);
    assert.throws(() => assertSafeArchiveEntries(["a/../../pwn.txt"]), /escapes its root/u);
    assert.throws(() => assertSafeArchiveEntries(["/etc/passwd"]), /absolute path/u);
    assert.throws(() => assertSafeArchiveEntries(["a\0b"]), /NUL byte/u);
  });

  it.effect("refuses an archive that writes outside the staging directory", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* Effect.promise(() =>
          buildUnsafeArchive({
            root,
            version: NEXT_VERSION,
            transform: "s,^,../,",
            entries: ["pwn.txt"],
            prepare: (directory) => NodeFSP.writeFile(NodePath.join(directory, "pwn.txt"), "owned"),
          }),
        );
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        const updater = makeUpdater({ root, resourcesPath });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;

        const exit = yield* Effect.exit(
          updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true }),
        );
        assert.isTrue(Exit.isFailure(exit));
        if (Exit.isFailure(exit)) {
          assert.include(Cause.pretty(exit.cause), "escapes its root");
        }
        assert.isFalse(yield* pathIsFile(NodePath.join(root, "pwn.txt")));
      }),
    ),
  );

  it.effect("refuses an archive whose symlink escapes the install", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* Effect.promise(() =>
          buildUnsafeArchive({
            root,
            version: NEXT_VERSION,
            entries: ["t3code", "escape"],
            prepare: async (directory) => {
              await NodeFSP.writeFile(NodePath.join(directory, "t3code"), "#!/bin/sh\n", {
                mode: 0o755,
              });
              await NodeFSP.symlink("/etc/passwd", NodePath.join(directory, "escape"));
            },
          }),
        );
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        const updater = makeUpdater({ root, resourcesPath });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;

        const exit = yield* Effect.exit(
          updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true }),
        );
        assert.isTrue(Exit.isFailure(exit));
        if (Exit.isFailure(exit)) {
          assert.include(Cause.pretty(exit.cause), "escaping the install");
        }
      }),
    ),
  );

  it.effect("waits for the shared install lock and then installs", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        const relaunches: Array<string> = [];
        const updater = makeUpdater({
          root,
          resourcesPath,
          installLockTimeoutMs: 150,
          relaunch: (input) => {
            relaunches.push(input.execPath);
          },
        });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;

        const held = yield* Effect.promise(() => TarballInstall.acquireInstallLock({ root }));
        const blocked = yield* Effect.exit(
          updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true }),
        );
        assert.isTrue(Exit.isFailure(blocked));
        if (Exit.isFailure(blocked)) {
          assert.include(Cause.pretty(blocked.cause), "install is in progress");
        }
        assert.deepEqual(relaunches, []);

        yield* Effect.promise(held.release);
        yield* updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true });
        assert.deepEqual(relaunches, [NodePath.join(root, "current", "t3code")]);
      }),
    ),
  );

  it.effect.each([
    [VERSION, NEXT_VERSION],
    ["0.1.16-swarm.1", VERSION],
  ] as const)("从 %s 升级至 %s 后重启失败时自动回滚", ([previous, next]) =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: next,
          topLevel: tarballArchiveName(next, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: next, archive }),
          archive,
        });
        yield* Effect.promise(() =>
          NodeFSP.mkdir(NodePath.join(root, previous), { recursive: true }),
        );
        yield* Effect.promise(() => linkCurrent(root, previous));
        let quit = 0;
        const updater = makeUpdater({
          root,
          resourcesPath,
          appVersion: previous,
          relaunch: () => {
            throw new Error("relaunch refused");
          },
          quit: () => {
            quit += 1;
          },
        });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;

        const exit = yield* Effect.exit(
          updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true }),
        );
        assert.isTrue(Exit.isFailure(exit));
        assert.equal(
          yield* Effect.promise(() => NodeFSP.readlink(NodePath.join(root, "current"))),
          previous,
        );
        assert.equal(quit, 0);
      }),
    ),
  );

  it.effect("同版本修复重启失败后恢复原文件，拒绝覆盖普通 current 目录", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        const updater = makeUpdater({
          root,
          resourcesPath,
          appVersion: NEXT_VERSION,
          allowReinstall: true,
          relaunch: () => {
            throw new Error("relaunch refused");
          },
        });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;
        const current = NodePath.join(root, "current");
        const original = NodePath.join(root, NEXT_VERSION, "original");
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(NodePath.dirname(original), { recursive: true });
          await NodeFSP.writeFile(original, "old");
          await NodeFSP.mkdir(current);
          await NodeFSP.writeFile(NodePath.join(current, "keep"), "keep");
        });
        const install = updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true });
        const refused = yield* Effect.exit(install);
        assert.isTrue(Exit.isFailure(refused));
        if (Exit.isFailure(refused))
          assert.include(Cause.pretty(refused.cause), "not a symbolic link");
        assert.isTrue(yield* pathIsFile(NodePath.join(current, "keep")));
        yield* Effect.promise(async () => {
          await NodeFSP.rename(current, current + ".saved");
          await linkCurrent(root, NEXT_VERSION);
        });
        const failed = yield* Effect.exit(install);
        assert.isTrue(Exit.isFailure(failed));
        if (Exit.isFailure(failed)) assert.include(Cause.pretty(failed.cause), "relaunch refused");
        assert.equal(yield* Effect.promise(() => NodeFSP.readlink(current)), NEXT_VERSION);
        assert.equal(yield* Effect.promise(() => NodeFSP.readFile(original, "utf8")), "old");
      }),
    ),
  );

  it.effect("rolls the previous version back when the symlink switch fails", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        yield* Effect.promise(() =>
          NodeFSP.mkdir(NodePath.join(root, VERSION), { recursive: true }),
        );
        yield* Effect.promise(() => linkCurrent(root, VERSION));
        yield* Effect.promise(() =>
          NodeFSP.mkdir(NodePath.join(root, NEXT_VERSION), { recursive: true }),
        );
        yield* Effect.promise(() =>
          NodeFSP.writeFile(NodePath.join(root, NEXT_VERSION, "marker.txt"), "previous"),
        );
        // A stray staging link makes the atomic symlink step fail after the move.
        yield* Effect.promise(() => NodeFSP.mkdir(NodePath.join(root, ".current.tmp-4242")));

        const updater = makeUpdater({ root, resourcesPath });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;
        const exit = yield* Effect.exit(
          updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true }),
        );
        assert.isTrue(Exit.isFailure(exit));
        assert.equal(
          yield* Effect.promise(() => NodeFSP.readlink(NodePath.join(root, "current"))),
          VERSION,
        );
        assert.equal(
          yield* Effect.promise(() =>
            NodeFSP.readFile(NodePath.join(root, NEXT_VERSION, "marker.txt"), "utf8"),
          ),
          "previous",
        );
        const leftovers = yield* Effect.promise(() => NodeFSP.readdir(root));
        assert.deepEqual(
          leftovers.filter((entry) => entry.startsWith(".backup-")),
          [],
        );
      }),
    ),
  );

  it.effect("installs only once per download", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        let relaunches = 0;
        const updater = makeUpdater({
          root,
          resourcesPath,
          relaunch: () => {
            relaunches += 1;
          },
        });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        yield* updater.service.downloadUpdate;
        yield* updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true });
        const second = yield* Effect.exit(
          updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true }),
        );
        assert.isTrue(Exit.isFailure(second));
        assert.equal(relaunches, 1);
      }),
    ),
  );

  it.effect("refuses to reinstall the running version without an explicit repair", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archive,
        });
        // A check never offers the running version, so the guard is exercised directly.
        const updater = makeUpdater({ root, resourcesPath, appVersion: NEXT_VERSION });
        updater.state.downloaded = {
          manifest: manifestFor({ version: NEXT_VERSION, archive }),
          archivePath: NodePath.join(root, "cache", tarballArchiveName(NEXT_VERSION, ARCH)),
        };
        const exit = yield* Effect.exit(
          updater.service.quitAndInstall({ isSilent: false, isForceRunAfter: true }),
        );
        assert.isTrue(Exit.isFailure(exit));
        if (Exit.isFailure(exit)) {
          assert.include(Cause.pretty(exit.cause), "refusing to overwrite");
        }

        const target = NodePath.join(root, NEXT_VERSION);
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(target, { recursive: true });
          await NodeFSP.writeFile(NodePath.join(target, "original"), "old");
          await linkCurrent(root, NEXT_VERSION);
        });
        const repair = makeUpdater({
          root,
          resourcesPath,
          appVersion: NEXT_VERSION,
          allowReinstall: true,
        });
        yield* useGenericFeed(repair, server.url);
        yield* repair.service.setAllowDowngrade(true);
        yield* repair.service.checkForUpdates(false);
        yield* repair.service.downloadUpdate;
        yield* repair.service.quitAndInstall({ isSilent: false, isForceRunAfter: true });
        const marker = NodePath.join(target, ".pending-install");
        const pending = yield* Effect.promise(
          async () =>
            JSON.parse(await NodeFSP.readFile(marker, "utf8")) as {
              version: string;
              previousCurrentTarget: string;
              backupPath: string;
            },
        );
        assert.deepEqual(pending, {
          version: NEXT_VERSION,
          previousCurrentTarget: NEXT_VERSION,
          backupPath: pending.backupPath,
        });
        const original = NodePath.join(pending.backupPath, "original");
        assert.isTrue(yield* pathIsFile(original));
        const nextResources = NodePath.join(target, "resources");
        yield* Effect.promise(() =>
          confirmTarballStartup({ resourcesPath: nextResources, appVersion: VERSION }),
        );
        assert.isTrue(yield* pathIsFile(marker));
        assert.isTrue(yield* pathIsFile(original));
        yield* Effect.promise(() =>
          confirmTarballStartup({ resourcesPath: nextResources, appVersion: NEXT_VERSION }),
        );
        assert.isFalse(yield* pathIsFile(marker));
        assert.isFalse(NodeFS.existsSync(pending.backupPath));
        assert.isTrue(yield* pathIsFile(NodePath.join(root, NEXT_VERSION, "t3code")));
      }),
    ),
  );

  it.effect("启动中断时恢复旧目录和软链，缺失备份时报错并保留待确认记录", () =>
    withWorkspace(({ root }) =>
      Effect.gen(function* () {
        const target = NodePath.join(root, NEXT_VERSION);
        const marker = NodePath.join(target, ".pending-install");
        const backupPath = NodePath.join(root, `.backup-${NEXT_VERSION}-4242-123`);
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(target, { recursive: true });
          await NodeFSP.mkdir(NodePath.join(root, VERSION), { recursive: true });
          await linkCurrent(root, NEXT_VERSION);
          await NodeFSP.writeFile(
            marker,
            JSON.stringify({ version: NEXT_VERSION, previousCurrentTarget: VERSION, backupPath }),
          );
        });
        yield* Effect.promise(() =>
          NodeAssert.rejects(recoverPendingInstall(root, NEXT_VERSION), { code: "ENOENT" }),
        );
        assert.isTrue(yield* pathIsFile(marker));
        assert.equal(NodeFS.readlinkSync(NodePath.join(root, "current")), NEXT_VERSION);
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(backupPath);
          await NodeFSP.writeFile(NodePath.join(backupPath, "old"), "old");
          await recoverPendingInstall(root, NEXT_VERSION);
        });
        assert.equal(NodeFS.readlinkSync(NodePath.join(root, "current")), VERSION);
        assert.isTrue(yield* pathIsFile(NodePath.join(target, "old")));
        assert.isFalse(yield* pathIsFile(marker));
      }),
    ),
  );

  it.effect("rejects a nightly channel and a mismatched channel or arch", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = Buffer.from("channel-check");
        const manifest = manifestFor({ version: NEXT_VERSION, archive });
        const server = yield* startUpdateServer({ manifest, archive });

        const nightly = makeUpdater({ root, resourcesPath });
        yield* useGenericFeed(nightly, server.url);
        yield* nightly.service.setChannel("nightly");
        const nightlyExit = yield* Effect.exit(nightly.service.checkForUpdates(false));
        assert.isTrue(Exit.isFailure(nightlyExit));
        if (Exit.isFailure(nightlyExit)) {
          assert.include(Cause.pretty(nightlyExit.cause), "only update from the stable channel");
        }

        const manifestChannel = yield* startUpdateServer({
          manifest: { ...manifest, channel: "nightly" },
          archive,
        });
        const channelUpdater = makeUpdater({ root, resourcesPath });
        yield* useGenericFeed(channelUpdater, manifestChannel.url);
        const channelExit = yield* Effect.exit(channelUpdater.service.checkForUpdates(false));
        assert.isTrue(Exit.isFailure(channelExit));

        const manifestArch = yield* startUpdateServer({
          manifest: { ...manifest, arch: "arm64" },
          archive,
        });
        const archUpdater = makeUpdater({ root, resourcesPath });
        yield* useGenericFeed(archUpdater, manifestArch.url);
        const archExit = yield* Effect.exit(archUpdater.service.checkForUpdates(false));
        assert.isTrue(Exit.isFailure(archExit));
        if (Exit.isFailure(archExit)) {
          assert.include(Cause.pretty(archExit.cause), "runs on x64");
        }
      }),
    ),
  );

  it.effect("rejects a truncated download and keeps no .part file", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const archive = yield* buildFakeAppArchive({
          root,
          version: NEXT_VERSION,
          topLevel: tarballArchiveName(NEXT_VERSION, ARCH),
        });
        const server = yield* startUpdateServer({
          manifest: {
            ...manifestFor({ version: NEXT_VERSION, archive }),
            size: archive.byteLength + 7,
          },
          archive,
        });
        const updater = makeUpdater({ root, resourcesPath });
        yield* useGenericFeed(updater, server.url);
        yield* updater.service.checkForUpdates(false);
        const exit = yield* Effect.exit(updater.service.downloadUpdate);
        assert.isTrue(Exit.isFailure(exit));
        const leftovers = yield* Effect.promise(() =>
          NodeFSP.readdir(NodePath.join(root, "cache")).catch(() => [] as Array<string>),
        );
        assert.deepEqual(
          leftovers.filter((entry) => entry.includes(".part-")),
          [],
        );
      }),
    ),
  );

  it.effect("keeps only the two newest downloaded archives", () =>
    withWorkspace(({ root, resourcesPath }) =>
      Effect.gen(function* () {
        const updater = makeUpdater({ root, resourcesPath });
        for (const version of ["0.1.16-crew.2", "0.1.16-crew.3", "0.1.16-crew.4"]) {
          const archive = yield* buildFakeAppArchive({
            root,
            version,
            topLevel: tarballArchiveName(version, ARCH),
          });
          const server = yield* startUpdateServer({
            manifest: manifestFor({ version, archive }),
            archive,
          });
          yield* useGenericFeed(updater, server.url);
          yield* updater.service.checkForUpdates(false);
          yield* updater.service.downloadUpdate;
        }
        const archives = (yield* Effect.promise(() =>
          NodeFSP.readdir(NodePath.join(root, "cache")),
        )).filter((entry) => entry.endsWith(".tar.gz"));
        assert.equal(archives.length, 2);
        assert.isFalse(archives.some((entry) => entry.includes("crew.2")));
      }),
    ),
  );
});
