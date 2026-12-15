import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";

/**
 * Build-time and runtime contract for the fork's Linux tarball updates. `electron-builder`
 * never writes these files for `tar.gz`, so the build injects them into `resources/` itself.
 */
export const TARBALL_PACKAGE_TYPE = "tarball";
export const TARBALL_MANIFEST_FILE = "latest-linux-tarball.json";
export const TARBALL_APP_EXECUTABLE = "t3code";
export const DEFAULT_TARBALL_RELEASE_REPOSITORY = "xieyh2002/t3code";

export const TarballManifestSchema = Schema.Struct({
  version: Schema.String,
  channel: Schema.String,
  arch: Schema.String,
  fileName: Schema.String,
  sha256: Schema.String,
  size: Schema.Number,
  releaseDate: Schema.String,
});
export type TarballManifest = typeof TarballManifestSchema.Type;

const decodeTarballManifestJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(TarballManifestSchema),
);

export class TarballManifestError extends Schema.TaggedError<TarballManifestError>()(
  "TarballManifestError",
  {
    reason: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Invalid Linux tarball update manifest: ${this.reason}.`;
  }
}

export function compareTarballVersions(candidate: string, current: string): number {
  const crew = /^(\d+\.\d+\.\d+)-crew\.\d+$/u.exec(candidate);
  const legacy = /^(\d+\.\d+\.\d+)-swarm\.\d+$/u.exec(current);
  if (crew && legacy && crew[1] === legacy[1]) return 1;
  return compareSemverVersions(candidate, current);
}

const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/u;
const FILE_NAME_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._-]*\.tar\.gz$/u;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

/** A manifest file name becomes a download path segment; anything but a bare archive name is refused. */
export function isSafeTarballFileName(fileName: string): boolean {
  return FILE_NAME_PATTERN.test(fileName);
}

function isSafeTarballVersion(version: string): boolean {
  return VERSION_PATTERN.test(version);
}

export const tarballArchiveName = (version: string, arch: string): string =>
  `T3-Code-${version}-${arch}.tar.gz`;

/** `sha256sum`-compatible line so `sha256sum -c` works against a downloaded archive. */
export const renderChecksumFile = (sha256: string, fileName: string): string =>
  `${sha256}  ${fileName}\n`;

export function parseChecksumFile(
  raw: string,
): { readonly sha256: string; readonly fileName: string } | null {
  const match = /^([0-9a-fA-F]{64})\s+\*?(\S+)\s*$/u.exec(raw.trim());
  if (!match?.[1] || !match[2]) return null;
  return { sha256: match[1].toLowerCase(), fileName: match[2] };
}

const validateTarballManifest = (
  manifest: TarballManifest,
): Effect.Effect<TarballManifest, TarballManifestError> => {
  if (!isSafeTarballVersion(manifest.version)) {
    return Effect.fail(
      new TarballManifestError({
        reason: `version ${JSON.stringify(manifest.version)} is not a safe directory name`,
      }),
    );
  }
  if (!isSafeTarballFileName(manifest.fileName)) {
    return Effect.fail(
      new TarballManifestError({
        reason: `file name ${JSON.stringify(manifest.fileName)} is not a plain .tar.gz name`,
      }),
    );
  }
  if (!SHA256_PATTERN.test(manifest.sha256.toLowerCase())) {
    return Effect.fail(
      new TarballManifestError({ reason: "sha256 is not a lowercase hex digest" }),
    );
  }
  if (!Number.isFinite(manifest.size) || manifest.size < 0) {
    return Effect.fail(new TarballManifestError({ reason: "size is not a positive number" }));
  }
  return Effect.succeed({ ...manifest, sha256: manifest.sha256.toLowerCase() });
};

export const parseTarballManifest = Effect.fn("tarballManifest.parse")(function* (raw: string) {
  const decoded = yield* decodeTarballManifestJson(raw).pipe(
    Effect.mapError(
      (cause) =>
        new TarballManifestError({ reason: "the document does not match the schema", cause }),
    ),
  );
  return yield* validateTarballManifest(decoded);
});

export interface TarballUpdateFeedGeneric {
  readonly provider: "generic";
  readonly url: string;
}

export interface TarballUpdateFeedGitHub {
  readonly provider: "github";
  readonly owner: string;
  readonly repo: string;
}

export type TarballUpdateFeed = TarballUpdateFeedGeneric | TarballUpdateFeedGitHub;

const REPOSITORY_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/u;

export function splitRepository(
  repository: string,
): { readonly owner: string; readonly repo: string } | null {
  const [owner, repo, ...rest] = repository.trim().split("/");
  if (!owner || !repo || rest.length > 0) return null;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return null;
  if (!REPOSITORY_SEGMENT_PATTERN.test(owner) || !REPOSITORY_SEGMENT_PATTERN.test(repo)) {
    return null;
  }
  return { owner, repo };
}

/**
 * Same flat `key: value` shape `DesktopUpdates` parses out of `resources/app-update.yml`.
 * `electron-updater` does not read this file in tarball mode; the fork's updater does.
 */
export function renderAppUpdateYml(feed: TarballUpdateFeed, channel?: string): string {
  const lines =
    feed.provider === "generic"
      ? ["provider: generic", `url: ${feed.url.replace(/\/+$/u, "")}`]
      : ["provider: github", `owner: ${feed.owner}`, `repo: ${feed.repo}`];
  return `${[...lines, ...(channel === undefined ? [] : [`channel: ${channel}`])].join("\n")}\n`;
}

export function parseAppUpdateYml(raw: string): TarballUpdateFeed | null {
  const entries: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const match = /^(\w+):\s*(.+)$/u.exec(line);
    if (match?.[1] && match[2]) entries[match[1]] = match[2].trim();
  }
  if (entries.provider === "generic") {
    const url = entries.url?.trim() ?? "";
    return /^https?:\/\//u.test(url) ? { provider: "generic", url } : null;
  }
  if (entries.provider === "github") {
    const repository = splitRepository(`${entries.owner ?? ""}/${entries.repo ?? ""}`);
    return repository === null ? null : { provider: "github", ...repository };
  }
  return null;
}
