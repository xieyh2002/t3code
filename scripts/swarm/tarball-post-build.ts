// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- electron-builder hook and build script share plain Node fs and stamp the release time
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";

/**
 * `electron-builder` writes no updater metadata for `tar.gz`; this hook writes both files.
 * Its `PublishManager` later rewrites the feed from `buildConfig.publish` with the same
 * provider/owner/repo (or generic/url), so the release check still verifies the owner.
 */
export const TARBALL_UPDATE_BUILD_ENV = "T3CODE_SWARM_TARBALL_UPDATE";
export const TARBALL_MANIFEST_FILE = "latest-linux-tarball.json";
export const TARBALL_PACKAGE_TYPE = "tarball";
export const DEFAULT_TARBALL_RELEASE_REPOSITORY = "xieyh2002/t3code";
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

export interface TarballBuildConfig {
  readonly channel: string;
  readonly publish: unknown;
}

export interface TarballUpdateFeed {
  readonly provider: "github" | "generic";
  readonly owner?: string;
  readonly repo?: string;
  readonly url?: string;
}

export function readTarballBuildConfig(
  env: NodeJS.ProcessEnv = process.env,
): TarballBuildConfig | null {
  const raw = env[TARBALL_UPDATE_BUILD_ENV]?.trim();
  if (!raw) return null;
  const parsed = JSON.parse(raw) as { readonly channel?: unknown; readonly publish?: unknown };
  return {
    channel:
      typeof parsed.channel === "string" && parsed.channel.length > 0 ? parsed.channel : "latest",
    publish: parsed.publish ?? null,
  };
}

const splitRepository = (value: string): { owner: string; repo: string } | null => {
  const [owner, repo, ...rest] = value.trim().split("/");
  if (!owner || !repo || rest.length > 0) return null;
  if (!/^[A-Za-z0-9._-]+$/u.test(owner) || !/^[A-Za-z0-9._-]+$/u.test(repo)) return null;
  return { owner, repo };
};

const publishEntries = (publish: unknown): ReadonlyArray<Record<string, unknown>> => {
  if (Array.isArray(publish)) {
    return publish.filter(
      (entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null,
    );
  }
  return typeof publish === "object" && publish !== null
    ? [publish as Record<string, unknown>]
    : [];
};

/**
 * Mirrors the provider shape `electron-updater` would have written, because `DesktopUpdates`
 * parses this file line by line and only needs `provider` plus its provider's fields.
 */
export function resolveTarballUpdateFeed(publish: unknown): TarballUpdateFeed {
  for (const entry of publishEntries(publish)) {
    if (entry.provider === "github") {
      const repository =
        splitRepository(`${String(entry.owner ?? "")}/${String(entry.repo ?? "")}`) ??
        splitRepository(DEFAULT_TARBALL_RELEASE_REPOSITORY);
      if (repository !== null) return { provider: "github", ...repository };
    }
    if (entry.provider === "generic" && typeof entry.url === "string") {
      const url = entry.url.trim();
      if (/^https?:\/\//u.test(url)) return { provider: "generic", url };
    }
  }
  const repository = splitRepository(DEFAULT_TARBALL_RELEASE_REPOSITORY) ?? {
    owner: "xieyh2002",
    repo: "t3code",
  };
  return { provider: "github", ...repository };
}

export function renderTarballAppUpdateYml(feed: TarballUpdateFeed, channel: string): string {
  const lines =
    feed.provider === "generic"
      ? ["provider: generic", `url: ${(feed.url ?? "").replace(/\/+$/u, "")}`]
      : ["provider: github", `owner: ${feed.owner ?? ""}`, `repo: ${feed.repo ?? ""}`];
  return `${[...lines, `channel: ${channel}`].join("\n")}\n`;
}

/**
 * Called from the Linux `afterPack` hook, before any target archives the app directory.
 * No-op unless the build script marked this run as a tarball build.
 */
export async function writeTarballUpdateResources(input: {
  readonly appOutDir: string;
  readonly env?: NodeJS.ProcessEnv;
}): Promise<boolean> {
  const config = readTarballBuildConfig(input.env);
  if (config === null) return false;
  const resourcesDir = NodePath.join(input.appOutDir, "resources");
  const feed = resolveTarballUpdateFeed(config.publish);
  await NodeFSP.writeFile(NodePath.join(resourcesDir, "package-type"), `${TARBALL_PACKAGE_TYPE}\n`);
  await NodeFSP.writeFile(
    NodePath.join(resourcesDir, "app-update.yml"),
    renderTarballAppUpdateYml(feed, config.channel),
  );
  return true;
}

export const tarballArtifactName = (version: string, arch: string): string =>
  `T3-Code-${version}-${arch}.tar.gz`;

async function sha256File(path: string): Promise<string> {
  const hash = NodeCrypto.createHash("sha256");
  await NodeStream.promises.pipeline(NodeFS.createReadStream(path), hash);
  return hash.digest("hex");
}

export interface TarballManifestArtifact {
  readonly manifestPath: string;
  readonly checksumPath: string;
  readonly fileName: string;
  readonly sha256: string;
  readonly size: number;
}

/**
 * Runs after `copyDesktopBuildArtifacts`, so the archived file already sits in the release
 * directory. The manifest is the single source both the desktop updater and the CLI read.
 */
export async function writeTarballUpdateManifest(input: {
  readonly outputDir: string;
  readonly version: string;
  readonly channel: string;
  readonly arch: string;
  readonly releaseDate?: string;
  readonly archiveFileName?: string;
}): Promise<TarballManifestArtifact> {
  const fileName = input.archiveFileName ?? tarballArtifactName(input.version, input.arch);
  const archivePath = NodePath.join(input.outputDir, fileName);
  const stats = await NodeFSP.stat(archivePath).catch(() => null);
  if (stats === null || !stats.isFile()) {
    throw new Error(`Expected the tarball artifact at ${archivePath}, but it is missing.`);
  }
  const sha256 = await sha256File(archivePath);
  if (!SHA256_PATTERN.test(sha256)) {
    throw new Error(`Computed an invalid SHA-256 for ${archivePath}.`);
  }

  const checksumPath = `${archivePath}.sha256`;
  await NodeFSP.writeFile(checksumPath, `${sha256}  ${fileName}\n`);

  const manifestPath = NodePath.join(input.outputDir, TARBALL_MANIFEST_FILE);
  const manifest = {
    version: input.version,
    channel: input.channel,
    arch: input.arch,
    fileName,
    sha256,
    size: stats.size,
    releaseDate: input.releaseDate ?? new Date().toISOString(),
  };
  await NodeFSP.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  return { manifestPath, checksumPath, fileName, sha256, size: stats.size };
}
