// oxlint-disable effecttsgo/node-builtin-import -- the CLI is exercised end to end with the real archive tools
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from "vite-plus/test";

const SCRIPT = NodePath.join(import.meta.dirname, "t3-crew-update.sh");
const ROOTS: Array<string> = [];

afterEach(() => {
  for (const root of ROOTS.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

const tempRoot = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-crew-cli-"));
  ROOTS.push(root);
  return root;
};

interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const proxySnapshot = () => {
  const path = "/home/aoko/.local/bin/t3-code-proxy";
  if (!NodeFS.existsSync(path)) return null;
  return {
    sha256: NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path)).digest("hex"),
    mtime: NodeFS.statSync(path, { bigint: true }).mtimeNs,
  };
};
const baseline = proxySnapshot();
beforeAll(() => {
  expect(proxySnapshot()).toEqual(baseline);
});
afterAll(() => {
  expect(proxySnapshot()).toEqual(baseline);
});
let fakeHome: string;
beforeEach(() => {
  fakeHome = tempRoot();
});
const isolatedEnv = () => ({
  HOME: fakeHome,
  PATH: process.env.PATH ?? "",
  XDG_BIN_HOME: NodePath.join(fakeHome, "bin"),
  XDG_DATA_HOME: NodePath.join(fakeHome, "share"),
  XDG_CACHE_HOME: NodePath.join(fakeHome, "cache"),
  TMPDIR: fakeHome,
  T3CODE_CREW_ARCH: "x64",
});

const run = (args: ReadonlyArray<string>, env: Record<string, string> = {}): RunResult => {
  const result = NodeChildProcess.spawnSync("bash", [SCRIPT, ...args], {
    encoding: "utf8",
    timeout: 30_000,
    env: { ...isolatedEnv(), ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

const writeExecutable = (path: string, content: string) => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, content, { mode: 0o755 });
};

const writeApp = (directory: string) => {
  writeExecutable(NodePath.join(directory, "t3code"), "#!/bin/sh\necho t3code\n");
};

const buildArchive = (input: {
  readonly root: string;
  readonly version: string;
  readonly nested?: ReadonlyArray<string>;
}): string => {
  const parent = NodePath.join(input.root, `archive-src-${input.version}`);
  const topLevel = `T3-Code-${input.version}-x64`;
  const appDirectory = NodePath.join(parent, topLevel, ...(input.nested ?? []));
  writeApp(appDirectory);
  const archive = NodePath.join(input.root, `${topLevel}.tar.gz`);
  NodeChildProcess.execFileSync("tar", ["-czf", archive, "-C", parent, topLevel], {
    env: isolatedEnv(),
  });
  bridgeChecksum(archive);
  return archive;
};

const bridgeChecksum = (archive: string) => {
  const digest = NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(archive)).digest("hex");
  NodeFS.writeFileSync(`${archive}.sha256`, `${digest}  ${NodePath.basename(archive)}\n`);
};

const readLink = (path: string) => NodeFS.readlinkSync(path);

describe("t3-crew-update.sh", () => {
  it.each([false, true])("从旧渠道升级后回滚，指定版本为 %s", (explicit) => {
    const work = tempRoot();
    const root = NodePath.join(work, "install");
    const legacy = "0.1.16-swarm.1";
    const version = "0.1.16-crew.1";
    writeApp(NodePath.join(root, legacy));
    NodeFS.symlinkSync(legacy, NodePath.join(root, "current"));
    const archive = buildArchive({ root: work, version });
    NodeFS.writeFileSync(
      NodePath.join(work, "latest-linux-tarball.json"),
      JSON.stringify({
        version,
        arch: "x64",
        channel: "latest",
        fileName: NodePath.basename(archive),
        size: NodeFS.statSync(archive).size,
        sha256: NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(archive)).digest("hex"),
      }),
    );
    const command = ["--root", root];
    const current = NodePath.join(root, "current");
    expect(run([...command, "--mock-url", "file://" + work, "update"]).status).toBe(0);
    expect(readLink(current)).toBe(version);
    writeApp(NodePath.join(root, "unrelated"));
    expect(run([...command, "list"]).stdout).toContain(legacy);
    expect(run([...command, "rollback", ...(explicit ? [legacy] : [])]).status).toBe(0);
    expect(readLink(current)).toBe(legacy);
    expect(run([...command, "install", legacy]).stderr).toContain("invalid version");
  });

  it("rolls back to the official nested 0.1.16 layout and lists it as current", () => {
    const work = tempRoot();
    const root = NodePath.join(work, "opt dir", "t3-code");
    const applications = NodePath.join(work, "share", "applications");
    NodeFS.mkdirSync(root, { recursive: true });
    writeApp(NodePath.join(root, "0.1.16", "opt", "T3 Code (Beta)"));

    const archive = buildArchive({ root: work, version: "0.1.16-crew.1" });
    const first = run(["--root", root, "install", archive]);
    expect([first.status, first.stderr]).toEqual([0, expect.stringContaining("installed")]);

    const rollback = run(["--root", root, "rollback", "0.1.16"]);
    expect(rollback.status).toBe(0);
    expect(readLink(NodePath.join(root, "current"))).toBe("0.1.16/opt/T3 Code (Beta)");
    expect(NodeFS.existsSync(NodePath.join(root, "current", "t3code"))).toBe(true);

    const listed = run(["--root", root, "list"], { XDG_DATA_HOME: work });
    expect(listed.stdout).toContain("* 0.1.16 (current -> 0.1.16/opt/T3 Code (Beta)");
    expect(listed.stdout).toContain("  0.1.16-crew.1");

    const desktop = run(["--root", root, "setup-desktop"], {
      XDG_DATA_HOME: NodePath.join(work, "share"),
    });
    expect(desktop.status).toBe(0);
    const entry = NodeFS.readFileSync(
      NodePath.join(applications, "com.t3tools.T3Code.desktop"),
      "utf8",
    );
    expect(entry).toContain(
      `Exec="${NodePath.join(root, "current", "t3code")}" --ozone-platform=x11 %U`,
    );

    const previous = run(["--root", root, "rollback"]);
    expect(previous.status).toBe(0);
    expect(readLink(NodePath.join(root, "current"))).toBe("0.1.16-crew.1");
  });

  it("migrates the t3-code-proxy wrapper once and keeps its env, flags and arguments", () => {
    const work = tempRoot();
    const root = NodePath.join(work, "opt", "t3-code");
    NodeFS.mkdirSync(root, { recursive: true });
    const archive = buildArchive({ root: work, version: "0.1.16-crew.1" });
    expect(run(["--root", root, "install", archive]).status).toBe(0);

    const proxy = NodePath.join(work, "bin", "t3-code-proxy");
    const original = [
      "#!/bin/sh",
      'export T3CODE_HOME="$HOME/.t3"',
      "export ELECTRON_RUN_AS_NODE=1",
      'export OTHER="/different/t3code"',
      `exec "${NodePath.join(root, "0.1.16", "opt", "T3 Code (Beta)", "t3code")}" --ozone-platform=x11 "$@"`,
      "",
    ].join("\n");
    writeExecutable(proxy, original);

    const first = run(["--root", root, "setup-desktop", "--proxy-script", proxy], {
      XDG_DATA_HOME: NodePath.join(work, "share"),
    });
    expect(first.status).toBe(0);
    const migrated = NodeFS.readFileSync(proxy, "utf8");
    expect(migrated).toContain(
      `exec "${NodePath.join(root, "current", "t3code")}" --ozone-platform=x11 "$@"`,
    );
    expect(migrated).toContain('export T3CODE_HOME="$HOME/.t3"');
    expect(migrated).toContain("export ELECTRON_RUN_AS_NODE=1");
    expect(migrated).toContain('export OTHER="/different/t3code"');
    expect(NodeFS.readFileSync(`${proxy}.bak`, "utf8")).toBe(original);

    const second = run(["--root", root, "setup-desktop", "--proxy-script", proxy], {
      XDG_DATA_HOME: NodePath.join(work, "share"),
    });
    expect(second.stderr).toContain("already points at");
    expect(NodeFS.readFileSync(proxy, "utf8")).toBe(migrated);
  });

  it("leaves an unrecognized proxy script untouched", () => {
    const work = tempRoot();
    const root = NodePath.join(work, "opt", "t3-code");
    NodeFS.mkdirSync(root, { recursive: true });
    expect(
      run(["--root", root, "install", buildArchive({ root: work, version: "0.1.16-crew.1" })])
        .status,
    ).toBe(0);

    const proxy = NodePath.join(work, "bin", "other-tool");
    writeExecutable(proxy, "#!/bin/sh\necho hello\n");
    const result = run(["--root", root, "setup-desktop", "--proxy-script", proxy], {
      XDG_DATA_HOME: NodePath.join(work, "share"),
    });
    expect(result.status).toBe(0);
    expect(NodeFS.readFileSync(proxy, "utf8")).toBe("#!/bin/sh\necho hello\n");
    expect(NodeFS.existsSync(`${proxy}.bak`)).toBe(false);
  });

  it("preserves NoDisplay and extra Exec flags when rewriting the desktop entry", () => {
    const work = tempRoot();
    const root = NodePath.join(work, "opt", "t3-code");
    NodeFS.mkdirSync(root, { recursive: true });
    expect(
      run(["--root", root, "install", buildArchive({ root: work, version: "0.1.16-crew.1" })])
        .status,
    ).toBe(0);

    const applications = NodePath.join(work, "share", "applications");
    NodeFS.mkdirSync(applications, { recursive: true });
    const entryPath = NodePath.join(applications, "com.t3tools.T3Code.desktop");
    NodeFS.writeFileSync(
      entryPath,
      [
        "[Desktop Entry]",
        "Type=Application",
        'Exec="/old install with spaces/t3code" --ozone-platform=wayland --enable-features=Foo  --path "a b" %U',
        "NoDisplay=true",
        "",
      ].join("\n"),
    );

    const result = run(["--root", root, "setup-desktop"], {
      XDG_DATA_HOME: NodePath.join(work, "share"),
    });
    expect(result.status).toBe(0);
    const entry = NodeFS.readFileSync(entryPath, "utf8");
    expect(entry).toContain("--ozone-platform=wayland");
    expect(entry).toContain('--enable-features=Foo  --path "a b" %U');
    expect(entry).toContain("NoDisplay=true");
    expect(entry).toContain(`Exec=${NodePath.join(root, "current", "t3code")}`);
  });

  it("refuses to overwrite the running version without --force", () => {
    const work = tempRoot();
    const root = NodePath.join(work, "opt", "t3-code");
    NodeFS.mkdirSync(root, { recursive: true });
    const archive = buildArchive({ root: work, version: "0.1.16-crew.1" });
    expect(run(["--root", root, "install", archive]).status).toBe(0);

    const blocked = run(["--root", root, "install", archive]);
    expect(blocked.status).not.toBe(0);
    expect(blocked.stderr).toContain("currently running");

    const forced = run(["--root", root, "install", archive, "--force"]);
    expect([forced.status, forced.stderr]).toEqual([0, expect.stringContaining("installed")]);
    expect(readLink(NodePath.join(root, "current"))).toBe("0.1.16-crew.1");
  });

  it("rejects an archive that escapes through .. before extracting it", () => {
    const work = tempRoot();
    const root = NodePath.join(work, "opt", "t3-code");
    NodeFS.mkdirSync(root, { recursive: true });
    const source = NodePath.join(work, "evil");
    NodeFS.mkdirSync(source, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(source, "pwn.txt"), "owned");
    const archive = NodePath.join(work, "T3-Code-0.1.16-crew.9-x64.tar.gz");
    NodeChildProcess.execFileSync(
      "tar",
      ["-czf", archive, "-C", source, "--transform=s,^,../,", "."],
      { env: isolatedEnv() },
    );
    bridgeChecksum(archive);

    const result = run(["--root", root, "install", archive]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("escapes its root");
    expect(NodeFS.existsSync(NodePath.join(work, "pwn.txt"))).toBe(false);
  });

  it("requires a checksum asset for a version install and reuses a stale lock", async () => {
    const work = tempRoot();
    const root = NodePath.join(work, "opt", "t3-code");
    NodeFS.mkdirSync(root, { recursive: true });
    const releases = NodePath.join(work, "releases");
    const version = "0.1.16-crew.5";
    const fileName = `T3-Code-${version}-x64.tar.gz`;
    const downloadDirectory = NodePath.join(releases, "download", `v${version}`);
    NodeFS.mkdirSync(downloadDirectory, { recursive: true });
    const archive = buildArchive({ root: work, version });
    await NodeFSP.copyFile(archive, NodePath.join(downloadDirectory, fileName));
    NodeFS.writeFileSync(NodePath.join(root, ".install.lock"), "99999999\n");

    const missing = run([
      "--root",
      root,
      "--release-base",
      `file://${releases}`,
      "install",
      version,
    ]);
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain("refusing to install an unverified archive");

    bridgeChecksum(NodePath.join(downloadDirectory, fileName));
    const installed = run([
      "--root",
      root,
      "--release-base",
      `file://${releases}`,
      "install",
      version,
    ]);
    expect([installed.status, installed.stderr]).toEqual([0, expect.stringContaining("installed")]);
    expect(NodeFS.existsSync(NodePath.join(root, ".install.lock"))).toBe(true);
    expect(readLink(NodePath.join(root, "current"))).toBe(version);
  });

  it("拒绝缺失校验文件及无效发布清单", () => {
    const root = tempRoot();
    const version = "0.1.16-crew.1";
    const archive = buildArchive({ root, version });
    const sha256 = NodeCrypto.createHash("sha256")
      .update(NodeFS.readFileSync(archive))
      .digest("hex");
    NodeFS.unlinkSync(archive + ".sha256");
    expect(run(["install", archive]).stderr).toContain("unverified");
    const manifest = {
      version,
      sha256,
      arch: "x64",
      channel: "latest",
      fileName: NodePath.basename(archive),
      size: NodeFS.statSync(archive).size,
    };
    const update = (changes: Partial<typeof manifest>) => {
      NodeFS.writeFileSync(
        NodePath.join(root, "latest-linux-tarball.json"),
        JSON.stringify({ ...manifest, ...changes }),
      );
      return run(["--mock-url", "file://" + root, "update"]);
    };
    for (const changes of [
      { arch: "arm64" },
      { channel: "beta" },
      { fileName: "other.tar.gz" },
      { version: "../x" },
      { size: 1 },
    ]) {
      expect(update(changes).status).not.toBe(0);
    }
    expect(update({}).status).toBe(0);
  });

  it("下载归档与校验文件共用截止时间，到期后不再请求", () => {
    const bin = isolatedEnv().XDG_BIN_HOME;
    const env = { PATH: bin + ":" + isolatedEnv().PATH };
    const times = NodePath.join(fakeHome, "times");
    const calls = NodePath.join(fakeHome, "calls");
    writeExecutable(
      NodePath.join(bin, "date"),
      `#!/bin/bash
head -n1 "$HOME/times"
sed -i '1d' "$HOME/times"
`,
    );
    writeExecutable(
      NodePath.join(bin, "curl"),
      `#!/bin/bash
if [[ "$*" == *latest-linux-tarball.json* ]]; then
  echo '{"version":"0.1.16-crew.1","channel":"latest","arch":"x64","fileName":"T3-Code-0.1.16-crew.1-x64.tar.gz","size":1,"sha256":"${"a".repeat(64)}"}' > "\${!#}"
fi
while [[ $# -gt 0 && "$1" != --max-time ]]; do shift; done
echo "$2" >> "$HOME/calls"
`,
    );
    NodeFS.writeFileSync(times, "1000\n1001\n1590\n");
    expect(run(["install", "0.1.16-crew.1"], env).status).not.toBe(0);
    expect(NodeFS.readFileSync(calls, "utf8")).toBe("599\n10\n");
    NodeFS.writeFileSync(times, "1000\n1001\n1600\n");
    expect(run(["install", "0.1.16-crew.1"], env).stderr).toContain("deadline exceeded");
    expect(NodeFS.readFileSync(calls, "utf8")).toBe("599\n10\n599\n");
    NodeFS.writeFileSync(times, "1000\n1010\n1580\n");
    NodeFS.writeFileSync(calls, "");
    expect(run(["update"], env).status).not.toBe(0);
    expect(NodeFS.readFileSync(calls, "utf8")).toBe("590\n20\n");
  });

  it("拒绝歧义代理并保留首次备份", () => {
    const root = tempRoot();
    writeApp(NodePath.join(root, "current"));
    const proxy = NodePath.join(isolatedEnv().XDG_BIN_HOME, "t3-code-proxy");
    const line = 'exec "/old/t3code" --path "a b" "$@"\n';
    writeExecutable(proxy, line + line);
    const setup = () => run(["--root", root, "setup-desktop"]);
    expect(setup().stderr).toContain("ambiguous");
    expect(NodeFS.readFileSync(proxy, "utf8")).toBe(line + line);
    for (const prefix of [
      'if true; then exec "/other/t3code" "$@"; fi',
      "export FOO=bar && echo other",
      "export FOO=bar || exit 1",
      'case "$1" in *) echo other;; esac',
      'export FOO="$(echo other)"',
    ]) {
      const complex = "#!/bin/sh\n" + prefix + "\n" + line;
      NodeFS.writeFileSync(proxy, complex);
      expect(setup().stderr).toContain("ambiguous");
      expect(NodeFS.readFileSync(proxy, "utf8")).toBe(complex);
      expect(NodeFS.existsSync(proxy + ".bak")).toBe(false);
    }
    NodeFS.writeFileSync(proxy + ".bak", "original");
    NodeFS.writeFileSync(proxy, line);
    expect(setup().status).toBe(0);
    expect(NodeFS.readFileSync(proxy, "utf8")).toBe(line.replace("/old", root + "/current"));
    expect(NodeFS.readFileSync(proxy + ".bak", "utf8")).toBe("original");
    expect(NodeFS.statSync(proxy).mode & 0o777).toBe(0o755);
  });

  it.each(["move", "switch"] as const)("在 %s 失败时恢复旧目录和软链", (step) => {
    const root = tempRoot();
    const version = "0.1.16-crew.1";
    const archive = buildArchive({ root: fakeHome, version });
    const bin = isolatedEnv().XDG_BIN_HOME;
    writeExecutable(
      NodePath.join(bin, "mv"),
      `#!/bin/bash
if [[ "$FAIL" == move && "$2" == */.staging-* ]] || [[ "$FAIL" == switch && "$1" == -Tf ]]; then exit 1; fi
exec /usr/bin/mv "$@"
`,
    );
    for (const repair of [false, true]) {
      const previous = repair ? version : "0.1.16";
      writeApp(NodePath.join(root, previous));
      NodeFS.writeFileSync(NodePath.join(root, previous, "old"), "original");
      NodeFS.symlinkSync(previous, NodePath.join(root, "current"));
      const result = run(["--root", root, "install", archive, "--force"], {
        FAIL: step,
        PATH: bin + ":" + isolatedEnv().PATH,
      });
      expect(result.stderr).toContain(
        step === "move" ? "could not move the new" : "could not switch",
      );
      expect(readLink(NodePath.join(root, "current"))).toBe(previous);
      expect(NodeFS.readFileSync(NodePath.join(root, previous, "old"), "utf8")).toBe("original");
      expect(NodeFS.existsSync(NodePath.join(root, version))).toBe(repair);
      NodeFS.unlinkSync(NodePath.join(root, "current"));
    }
  });

  it("两个安装进程竞争遗留锁文件时只有一个能进入事务", async () => {
    const root = tempRoot();
    const bin = isolatedEnv().XDG_BIN_HOME;
    const lock = NodePath.join(root, ".install.lock");
    NodeFS.writeFileSync(lock, "99999999\n");
    const inode = NodeFS.statSync(lock).ino;
    writeExecutable(
      NodePath.join(bin, "flock"),
      `#!/bin/bash
if [[ "$ROLE" == first ]]; then
  /usr/bin/flock "$@" || exit 1
  echo locked
  read -r release
else
  if /usr/bin/flock -n 9; then echo overlap; exit 1; fi
  echo blocked
  exec /usr/bin/flock "$@"
fi
`,
    );
    const launch = (role: string, version: string) => {
      const archive = buildArchive({ root: fakeHome, version });
      const child = NodeChildProcess.spawn("bash", [SCRIPT, "--root", root, "install", archive], {
        env: { ...isolatedEnv(), ROLE: role, PATH: bin + ":" + isolatedEnv().PATH },
      });
      return {
        child,
        done: new Promise<number | null>((resolve, reject) => {
          child.once("error", reject);
          child.once("close", resolve);
        }),
        signal: new Promise<string>((resolve, reject) => {
          child.stdout.once("data", (data: Buffer) => resolve(data.toString().trim()));
          child.once("close", () => reject(new Error("未收到锁竞争信号")));
        }),
      };
    };
    const first = launch("first", "0.1.16-crew.1");
    try {
      expect(await first.signal).toBe("locked");
      const second = launch("second", "0.1.16-crew.2");
      expect(await second.signal).toBe("blocked");
      first.child.stdin.end("release\n");
      expect(await first.done).toBe(0);
      expect(await second.done).toBe(0);
      expect(NodeFS.statSync(lock).ino).toBe(inode);
      expect(readLink(NodePath.join(root, "current"))).toBe("0.1.16-crew.2");
    } finally {
      first.child.stdin.end();
    }
  });
});

it("同步推送前拒绝已移动的远端基线", () => {
  const workflow = NodeFS.readFileSync(
    NodePath.join(import.meta.dirname, "../../.github/workflows/sync-upstream.yml"),
    "utf8",
  );
  const start = workflow.indexOf('remote_base="$(git ls-remote');
  const end = workflow.indexOf("git push --force-with-lease", start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const verify = (remote: string) =>
    NodeChildProcess.spawnSync(
      "bash",
      [
        "-c",
        `
    set -euo pipefail
    git() { [[ "$*" == "ls-remote --exit-code origin refs/heads/swarm-dev" ]] || exit 2; printf '%s\\trefs/heads/swarm-dev\\n' "$REMOTE"; }
    ${workflow.slice(start, end)}
  `,
      ],
      {
        cwd: fakeHome,
        env: { ...isolatedEnv(), BASE_SHA: "old", REMOTE: remote },
        encoding: "utf8",
      },
    );
  expect(verify("old").status).toBe(0);
  expect(verify("new").status).toBe(1);
  expect(verify("new").stdout).toContain("取消推送");
});
