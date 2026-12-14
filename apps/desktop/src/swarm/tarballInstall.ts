// oxlint-disable effecttsgo/node-builtin-import -- launcher and lock helpers run synchronously before the Electron app is ready
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { TARBALL_APP_EXECUTABLE } from "./tarballManifest.ts";

/**
 * The fork installs into `<root>/<version>/t3code`, while the official 0.1.16 build nests the app
 * under `<root>/0.1.16/opt/T3 Code (Beta)/t3code`. `current` always points at the directory that
 * holds `t3code`, so `<root>/current/t3code` works for both layouts.
 */
export interface TarballInstallLayout {
  readonly root: string;
  readonly version: string;
  readonly appDirectory: string;
  readonly currentExecutable: string;
}

const INSTALL_LOCK_FILE = ".install.lock";
const DEFAULT_INSTALL_ROOT_SEGMENTS = [".local", "opt", "t3-code"] as const;
const MAX_ANCESTOR_DEPTH = 6;

export function detectTarballInstallLayout(input: {
  readonly execPath: string;
  readonly existsSync: (path: string) => boolean;
}): TarballInstallLayout | null {
  if (NodePath.basename(input.execPath) !== TARBALL_APP_EXECUTABLE) return null;
  const appDirectory = NodePath.dirname(input.execPath);
  let candidateRoot = NodePath.dirname(appDirectory);
  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    const currentEntry = NodePath.join(candidateRoot, "current");
    if (
      input.existsSync(currentEntry) &&
      input.existsSync(NodePath.join(currentEntry, TARBALL_APP_EXECUTABLE))
    ) {
      const relative = NodePath.relative(candidateRoot, appDirectory);
      if (relative === "" || relative.startsWith("..")) return null;
      const version = relative.split(NodePath.sep)[0];
      if (version === undefined || version.length === 0) return null;
      return {
        root: candidateRoot,
        version,
        appDirectory,
        currentExecutable: NodePath.join(candidateRoot, "current", TARBALL_APP_EXECUTABLE),
      };
    }
    const parent = NodePath.dirname(candidateRoot);
    if (parent === candidateRoot) break;
    candidateRoot = parent;
  }
  return null;
}

/** The updater also needs a root before `current` exists, so the default root is accepted too. */
export function inferTarballInstallRoot(input: {
  readonly execPath: string;
  readonly homeDirectory: string;
  readonly existsSync: (path: string) => boolean;
}): string | null {
  const layout = detectTarballInstallLayout(input);
  if (layout !== null) return layout.root;
  if (NodePath.basename(input.execPath) !== TARBALL_APP_EXECUTABLE) return null;
  const defaultRoot = NodePath.join(input.homeDirectory, ...DEFAULT_INSTALL_ROOT_SEGMENTS);
  let directory = NodePath.dirname(input.execPath);
  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    if (directory === defaultRoot) return defaultRoot;
    const parent = NodePath.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return null;
}

export function resolveStableLinuxExecTarget(input: {
  readonly execPath: string;
  readonly existsSync: (path: string) => boolean;
}): string {
  return detectTarballInstallLayout(input)?.currentExecutable ?? input.execPath;
}

export function stableLinuxProcessExecTarget(): string {
  return resolveStableLinuxExecTarget({
    execPath: process.execPath,
    existsSync: NodeFS.existsSync,
  });
}

const EXEC_LINE = /^(Exec=[ \t]*(?:"(?:\\.|[^"\\\r\n])*"|[^"\s]+))([ \t].*)?$/mu;

export function preserveDesktopEntryExecArgs(input: {
  readonly entry: string;
  readonly execTarget?: string;
  readonly desktopEntryPath: string;
  readonly previousEntry?: string | null;
}): string {
  if (input.execTarget !== undefined && !input.execTarget.endsWith("/current/t3code"))
    return input.entry;
  let previousEntry = input.previousEntry;
  if (previousEntry === null) return input.entry;
  if (previousEntry === undefined) {
    try {
      previousEntry = NodeFS.readFileSync(input.desktopEntryPath, "utf8");
    } catch {
      return input.entry;
    }
  }
  const previous = EXEC_LINE.exec(previousEntry);
  if (!previous) return input.entry;
  return input.entry.replace(
    EXEC_LINE,
    (_, executable: string) => executable + (previous[2] ?? ""),
  );
}

export interface DirectCliShimTarget {
  readonly kind: "direct";
  readonly executable: string;
  readonly entry: string;
}

/**
 * A shim written for `<root>/<version>/t3code` stops working after an update; both its executable
 * and its server entry move with the `current` symlink instead.
 */
export function stabilizeCliShimTarget<T extends DirectCliShimTarget>(
  target: T,
  input: { readonly existsSync: (path: string) => boolean },
): T {
  const layout = detectTarballInstallLayout({ execPath: target.executable, ...input });
  if (layout === null) return target;
  const relativeEntry = NodePath.relative(NodePath.dirname(target.executable), target.entry);
  return {
    ...target,
    executable: layout.currentExecutable,
    entry: NodePath.join(layout.root, "current", relativeEntry),
  };
}

export function stabilizeDirectCliShimTarget<T extends DirectCliShimTarget>(target: T): T {
  return stabilizeCliShimTarget(target, { existsSync: NodeFS.existsSync });
}

export async function acquireInstallLock(input: {
  readonly root: string;
  readonly timeoutMs?: number;
}) {
  await NodeFS.promises.mkdir(input.root, { recursive: true });
  const handle = await NodeFS.promises.open(NodePath.join(input.root, INSTALL_LOCK_FILE), "a");
  try {
    // flock attaches to the open file description shared with fd 3, surviving helper exit.
    const child = NodeChildProcess.spawn(
      "flock",
      ["-w", String((input.timeoutMs ?? 120_000) / 1000), "3"],
      {
        stdio: ["ignore", "ignore", "inherit", handle.fd],
      },
    );
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    if (code !== 0) throw new Error("Another T3 Code install is in progress or flock failed.");
    return { release: () => handle.close() };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export function readCurrentTarget(root: string): string | null {
  const path = NodePath.join(root, "current");
  const stat = NodeFS.lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isSymbolicLink()) throw new Error("current is not a symbolic link");
  return NodeFS.readlinkSync(path);
}

/** Relative link, so the install keeps working if the root moves. */
export async function switchCurrentSymlink(input: {
  readonly root: string;
  readonly target: string;
  readonly processId: number;
}): Promise<void> {
  const staged = NodePath.join(input.root, `.current.tmp-${input.processId}`);
  await NodeFS.promises.rm(staged, { force: true });
  await NodeFS.promises.symlink(input.target, staged);
  try {
    readCurrentTarget(input.root);
    await NodeFS.promises.rename(staged, NodePath.join(input.root, "current"));
  } finally {
    await NodeFS.promises.rm(staged, { force: true });
  }
}

export async function restoreCurrentSymlink(input: {
  readonly root: string;
  readonly target: string | null;
  readonly processId: number;
}): Promise<void> {
  if (readCurrentTarget(input.root) === input.target) return;
  if (input.target === null) {
    await NodeFS.promises.unlink(NodePath.join(input.root, "current"));
    return;
  }
  await switchCurrentSymlink({ ...input, target: input.target });
}
