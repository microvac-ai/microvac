import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV,
  ARCHIFY_TRUSTED_ROOTS_ENV,
  openArchifyTrustedRootPath,
  readArchifyTrustedRootFile,
  resetArchifyTrustedRootsCacheForTests,
  walkArchifyTrustedRoot,
  type ArchifyTrustedWalkEntry,
  type ArchifyTrustedWalkOptions,
} from "./archify-trusted-root.js";

// MON-1500: descriptor-based traversal of a company's trusted root for the
// Archify snapshot. Every fixture lives in a fresh temp directory; no real
// repository, secret, or production path is ever read.

const COMPANY_A = "11111111-1111-1111-1111-111111111111";
const COMPANY_B = "22222222-2222-2222-2222-222222222222";
const SECRET = "company-b-secret-content";

let tmpRoot: string;
let rootA: string;
let rootB: string;
const savedEnv: Record<string, string | undefined> = {};

function configure(mapping: Record<string, string>) {
  process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = "dedicated_os_user_per_company";
  process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify(mapping);
  resetArchifyTrustedRootsCacheForTests();
}

interface Seen {
  kind: ArchifyTrustedWalkEntry["kind"];
  relativePath: string;
  reason?: string;
  data?: string;
}

function walkAll(companyId: string, options?: ArchifyTrustedWalkOptions) {
  const seen: Seen[] = [];
  const result = walkArchifyTrustedRoot(
    companyId,
    (entry) => {
      if (entry.kind === "file") {
        const read = entry.read();
        seen.push({ kind: entry.kind, relativePath: entry.relativePath, data: read.ok ? read.data.toString() : undefined });
      } else if (entry.kind === "rejected") {
        seen.push({ kind: entry.kind, relativePath: entry.relativePath, reason: entry.reason });
      } else {
        seen.push({ kind: entry.kind, relativePath: entry.relativePath });
      }
    },
    options,
  );
  return { result, seen };
}

/** File descriptors of this process that currently point inside `dir`. */
function openFdsUnder(dir: string): string[] {
  const out: string[] = [];
  for (const fd of fs.readdirSync("/proc/self/fd")) {
    try {
      const target = fs.readlinkSync(`/proc/self/fd/${fd}`);
      if (target === dir || target.startsWith(`${dir}/`)) out.push(target);
    } catch {
      // fd closed while listing
    }
  }
  return out;
}

beforeEach(async () => {
  for (const key of [ARCHIFY_TRUSTED_ROOTS_ENV, ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV]) savedEnv[key] = process.env[key];
  tmpRoot = fs.realpathSync(await fs.promises.mkdtemp(path.join(os.tmpdir(), "archify-walk-test-")));
  rootA = path.join(tmpRoot, "company-a-repo");
  rootB = path.join(tmpRoot, "company-b-repo");
  await fs.promises.mkdir(rootA);
  await fs.promises.mkdir(rootB);
  await fs.promises.writeFile(path.join(rootB, "secret.txt"), SECRET);
});

afterEach(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetArchifyTrustedRootsCacheForTests();
  await fs.promises.rm(tmpRoot, { recursive: true, force: true });
});

describe("walkArchifyTrustedRoot: ordinary tree", () => {
  it("visits directories and regular files in sorted order and reads their bytes", async () => {
    await fs.promises.mkdir(path.join(rootA, "src", "lib"), { recursive: true });
    await fs.promises.writeFile(path.join(rootA, "README.md"), "readme");
    await fs.promises.writeFile(path.join(rootA, "src", "index.ts"), "export {};");
    await fs.promises.writeFile(path.join(rootA, "src", "lib", "a.ts"), "a");
    configure({ [COMPANY_A]: rootA, [COMPANY_B]: rootB });

    const { result, seen } = walkAll(COMPANY_A);

    expect(result).toEqual({ ok: true, root: rootA, visited: 5 });
    expect(seen).toEqual([
      { kind: "file", relativePath: "README.md", data: "readme" },
      { kind: "directory", relativePath: "src" },
      { kind: "file", relativePath: "src/index.ts", data: "export {};" },
      { kind: "directory", relativePath: "src/lib" },
      { kind: "file", relativePath: "src/lib/a.ts", data: "a" },
    ]);
  });

  it("does not descend into a directory the visitor skips", async () => {
    await fs.promises.mkdir(path.join(rootA, "node_modules", "pkg"), { recursive: true });
    await fs.promises.writeFile(path.join(rootA, "node_modules", "pkg", "x.js"), "x");
    await fs.promises.writeFile(path.join(rootA, "keep.txt"), "keep");
    configure({ [COMPANY_A]: rootA });

    const visited: string[] = [];
    const result = walkArchifyTrustedRoot(COMPANY_A, (entry) => {
      visited.push(entry.relativePath);
      return entry.relativePath === "node_modules" ? "skip" : undefined;
    });

    expect(result.ok).toBe(true);
    expect(visited).toEqual(["keep.txt", "node_modules"]);
  });
});

describe("walkArchifyTrustedRoot: refusals without following or opening", () => {
  it("reports symlinks to files and to directories as rejected and never reads through them", async () => {
    await fs.promises.symlink(path.join(rootB, "secret.txt"), path.join(rootA, "file-link"));
    await fs.promises.symlink(rootB, path.join(rootA, "dir-link"));
    configure({ [COMPANY_A]: rootA, [COMPANY_B]: rootB });

    const { result, seen } = walkAll(COMPANY_A);

    expect(result.ok).toBe(true);
    expect(seen).toEqual([
      { kind: "rejected", relativePath: "dir-link", reason: "symlink" },
      { kind: "rejected", relativePath: "file-link", reason: "symlink" },
    ]);
  });

  it("refuses a symlink at an intermediate component of a single-file open, without following it", async () => {
    await fs.promises.symlink(rootB, path.join(rootA, "dir-link"));
    configure({ [COMPANY_A]: rootA, [COMPANY_B]: rootB });

    const result = readArchifyTrustedRootFile(COMPANY_A, "dir-link/secret.txt");

    expect(result).toEqual({ ok: false, reason: "path_escapes_root", detail: expect.stringContaining("never followed") });
  });

  it("rejects a FIFO with no writer without blocking", async () => {
    expect(spawnSync("mkfifo", [path.join(rootA, "pipe")]).status).toBe(0);
    configure({ [COMPANY_A]: rootA });

    const { result, seen } = walkAll(COMPANY_A);

    expect(result.ok).toBe(true);
    expect(seen).toEqual([{ kind: "rejected", relativePath: "pipe", reason: "special_file" }]);
  }, 3000);

  it("classifies a unix socket from its inode, without the open(2) that would fail with ENXIO", async () => {
    const socketPath = path.join(rootA, "agent.sock");
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    try {
      configure({ [COMPANY_A]: rootA });

      const { seen } = walkAll(COMPANY_A);
      expect(seen).toEqual([{ kind: "rejected", relativePath: "agent.sock", reason: "special_file" }]);

      // The single-file path uses the same primitive: a real open(2) of a
      // socket fails with ENXIO and used to surface as "target_missing".
      const opened = openArchifyTrustedRootPath(COMPANY_A, "agent.sock");
      expect(!opened.ok && opened.reason).toBe("target_not_regular_file");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("rejects a hardlinked file by default, and reports it only when the caller opts in", async () => {
    await fs.promises.link(path.join(rootB, "secret.txt"), path.join(rootA, "linked.txt"));
    configure({ [COMPANY_A]: rootA, [COMPANY_B]: rootB });

    expect(walkAll(COMPANY_A).seen).toEqual([{ kind: "rejected", relativePath: "linked.txt", reason: "hardlinked_file" }]);

    const optedIn = walkAll(COMPANY_A, { allowHardlinks: true });
    expect(optedIn.seen).toEqual([{ kind: "file", relativePath: "linked.txt", data: SECRET }]);
  });

  it("rejects a file larger than maxFileBytes", async () => {
    await fs.promises.writeFile(path.join(rootA, "big.bin"), Buffer.alloc(64));
    await fs.promises.writeFile(path.join(rootA, "small.bin"), Buffer.alloc(8));
    configure({ [COMPANY_A]: rootA });

    const { seen } = walkAll(COMPANY_A, { maxFileBytes: 32 });

    expect(seen.map(({ kind, relativePath, reason }) => ({ kind, relativePath, reason }))).toEqual([
      { kind: "rejected", relativePath: "big.bin", reason: "file_too_large" },
      { kind: "file", relativePath: "small.bin", reason: undefined },
    ]);
  });
});

describe("walkArchifyTrustedRoot: concurrent substitutions", () => {
  it("rejects a directory swapped for a symlink to another company after it was listed", async () => {
    await fs.promises.writeFile(path.join(rootA, "a.txt"), "a");
    await fs.promises.mkdir(path.join(rootA, "b"));
    await fs.promises.writeFile(path.join(rootA, "b", "secret.txt"), "own");
    configure({ [COMPANY_A]: rootA, [COMPANY_B]: rootB });

    const seen: Seen[] = [];
    const result = walkArchifyTrustedRoot(COMPANY_A, (entry) => {
      seen.push({ kind: entry.kind, relativePath: entry.relativePath, reason: entry.kind === "rejected" ? entry.reason : undefined });
      if (entry.relativePath === "a.txt") {
        fs.rmSync(path.join(rootA, "b"), { recursive: true });
        fs.symlinkSync(rootB, path.join(rootA, "b"));
      }
    });

    expect(result.ok).toBe(true);
    expect(seen).toEqual([
      { kind: "file", relativePath: "a.txt", reason: undefined },
      { kind: "rejected", relativePath: "b", reason: "symlink" },
    ]);
  });

  it("stops trusting a directory moved out of the root while it is being walked", async () => {
    await fs.promises.mkdir(path.join(rootA, "d"));
    await fs.promises.writeFile(path.join(rootA, "d", "1.txt"), "1");
    await fs.promises.writeFile(path.join(rootA, "d", "2.txt"), "2");
    configure({ [COMPANY_A]: rootA });

    const outside = path.join(tmpRoot, "moved-out");
    const seen: Seen[] = [];
    const result = walkArchifyTrustedRoot(COMPANY_A, (entry) => {
      seen.push({ kind: entry.kind, relativePath: entry.relativePath, reason: entry.kind === "rejected" ? entry.reason : undefined });
      if (entry.relativePath === "d/1.txt") fs.renameSync(path.join(rootA, "d"), outside);
    });

    expect(result.ok).toBe(true);
    expect(seen).toEqual([
      { kind: "directory", relativePath: "d", reason: undefined },
      { kind: "file", relativePath: "d/1.txt", reason: undefined },
      { kind: "rejected", relativePath: "d/2.txt", reason: "path_changed_during_walk" },
    ]);
  });

  it("fails the whole walk when the root itself is substituted during the walk", async () => {
    await fs.promises.writeFile(path.join(rootA, "a.txt"), "a");
    await fs.promises.writeFile(path.join(rootA, "b.txt"), "b");
    configure({ [COMPANY_A]: rootA });

    const result = walkArchifyTrustedRoot(COMPANY_A, (entry) => {
      if (entry.relativePath === "a.txt") {
        fs.renameSync(rootA, path.join(tmpRoot, "renamed-away"));
        fs.mkdirSync(rootA);
        fs.writeFileSync(path.join(rootA, "b.txt"), "impostor");
      }
    });

    expect(result).toEqual({ ok: false, reason: "root_substituted", detail: expect.any(String) });
  });

  it("never returns another company's bytes while an attacker flips a directory and a symlink", async () => {
    await fs.promises.mkdir(path.join(rootA, "flip"));
    await fs.promises.writeFile(path.join(rootA, "flip", "secret.txt"), "own");
    await fs.promises.symlink(rootB, path.join(rootA, "flip.l"));
    configure({ [COMPANY_A]: rootA, [COMPANY_B]: rootB });

    const flipper = spawn(process.execPath, [
      "-e",
      `const fs = require("fs"); const p = require("path"); const r = ${JSON.stringify(rootA)};
       const f = p.join(r, "flip"), d = p.join(r, "flip.d"), l = p.join(r, "flip.l");
       process.stdout.write("ready\\n");
       for (;;) { try { fs.renameSync(f, d); fs.renameSync(l, f); fs.renameSync(f, l); fs.renameSync(d, f); } catch {} }`,
    ]);
    try {
      await new Promise<void>((resolve) => flipper.stdout.once("data", () => resolve()));
      const leaks: string[] = [];
      const flipSeenAs = new Set<string>();
      const deadline = Date.now() + 400;
      while (Date.now() < deadline) {
        const { seen } = walkAll(COMPANY_A);
        for (const entry of seen) {
          if (entry.data === SECRET) leaks.push(entry.relativePath);
          if (entry.relativePath === "flip") flipSeenAs.add(entry.reason ?? entry.kind);
        }
        const single = readArchifyTrustedRootFile(COMPANY_A, "flip/secret.txt");
        if (single.ok && single.data.toString() === SECRET) leaks.push("readArchifyTrustedRootFile");
      }
      // The race really happened: the walk met "flip" both as the real
      // directory and as the symlink to company B.
      expect(flipSeenAs.has("directory") && flipSeenAs.has("symlink")).toBe(true);
      expect(leaks).toEqual([]);
    } finally {
      flipper.kill("SIGKILL");
    }
  });
});

describe("walkArchifyTrustedRoot: limits and cleanup", () => {
  it("fails closed instead of truncating when maxEntries or maxDepth is exceeded", async () => {
    await fs.promises.mkdir(path.join(rootA, "a", "b", "c"), { recursive: true });
    await fs.promises.writeFile(path.join(rootA, "x"), "x");
    configure({ [COMPANY_A]: rootA });

    expect(walkAll(COMPANY_A, { maxEntries: 2 }).result).toEqual({
      ok: false,
      reason: "limit_exceeded",
      detail: expect.stringContaining("maxEntries"),
    });
    expect(walkAll(COMPANY_A, { maxDepth: 2 }).result).toEqual({
      ok: false,
      reason: "limit_exceeded",
      detail: expect.stringContaining("maxDepth"),
    });
    expect(walkAll(COMPANY_A, { maxDepth: 3 }).result.ok).toBe(true);
  });

  it("closes every descriptor it opened, after success, after a visitor error, and after a limit", async () => {
    await fs.promises.mkdir(path.join(rootA, "a", "b"), { recursive: true });
    await fs.promises.writeFile(path.join(rootA, "a", "b", "f.txt"), "f");
    configure({ [COMPANY_A]: rootA });
    walkAll(COMPANY_A);
    const baseline = openFdsUnder(rootA);
    expect(baseline).toEqual([rootA]); // only the root pinned at parse time

    let entryAfterWalk: ArchifyTrustedWalkEntry | undefined;
    walkArchifyTrustedRoot(COMPANY_A, (entry) => {
      if (entry.kind === "file") entryAfterWalk = entry;
    });
    expect(openFdsUnder(rootA)).toEqual(baseline);
    expect(entryAfterWalk?.kind === "file" && entryAfterWalk.read()).toEqual({
      ok: false,
      reason: "entry_closed",
      detail: expect.any(String),
    });

    expect(() =>
      walkArchifyTrustedRoot(COMPANY_A, (entry) => {
        if (entry.relativePath === "a/b/f.txt") throw new Error("visitor failure");
      }),
    ).toThrow("visitor failure");
    expect(openFdsUnder(rootA)).toEqual(baseline);

    walkAll(COMPANY_A, { maxEntries: 1 });
    expect(openFdsUnder(rootA)).toEqual(baseline);
  });
});

describe("walkArchifyTrustedRoot: required primitives and attestation", () => {
  it("refuses explicitly when the process isolation boundary is not attested", async () => {
    process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify({ [COMPANY_A]: rootA });
    delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
    resetArchifyTrustedRootsCacheForTests();

    expect(walkAll(COMPANY_A).result).toEqual({
      ok: false,
      reason: "process_isolation_not_attested",
      detail: expect.any(String),
    });
  });

  it("refuses explicitly on a platform without the Linux descriptor primitives", async () => {
    configure({ [COMPANY_A]: rootA });
    const original = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "darwin" });
    try {
      expect(walkAll(COMPANY_A).result).toEqual({
        ok: false,
        reason: "platform_unsupported",
        detail: expect.any(String),
      });
      expect(!openArchifyTrustedRootPath(COMPANY_A, "x").ok).toBe(true);
    } finally {
      Object.defineProperty(process, "platform", original);
    }
  });
});

// A same-device bind mount cannot be detected by st_dev. Creating one needs a
// mount namespace: bubblewrap where the host allows it, otherwise
// passwordless sudo (GitHub-hosted runners). Without either, the case is
// reported as skipped, never as passed.
const require = createRequire(import.meta.url);
const tsxCli = require.resolve("tsx/cli");
const modulePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "archify-trusted-root.ts");

function mountWrapper(source: string, target: string): string[] | null {
  const bwrap = ["bwrap", "--dev-bind", "/", "/", "--bind", source, target, "--"];
  if (spawnSync(bwrap[0], [...bwrap.slice(1), "true"]).status === 0) return bwrap;
  if (spawnSync("sudo", ["-n", "true"]).status === 0) {
    return ["sudo", "-n", "unshare", "-m", "--", "sh", "-c", 'mount --bind "$1" "$2" && shift 2 && exec "$@"', "sh", source, target];
  }
  return null;
}

function probeMountWrapper(): boolean {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-mount-probe-"));
  try {
    fs.mkdirSync(path.join(dir, "s"));
    fs.mkdirSync(path.join(dir, "t"));
    const wrapper = mountWrapper(path.join(dir, "s"), path.join(dir, "t"));
    return wrapper !== null && spawnSync(wrapper[0], [...wrapper.slice(1), "true"]).status === 0;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const canBindMount = process.platform === "linux" && probeMountWrapper();

describe("walkArchifyTrustedRoot: same-device bind mount", () => {
  it.skipIf(!canBindMount)("refuses to cross a bind mount of another company's directory on the same device", async () => {
    await fs.promises.mkdir(path.join(rootA, "bound"));
    await fs.promises.writeFile(path.join(rootA, "own.txt"), "own");
    expect(fs.statSync(rootA).dev).toBe(fs.statSync(rootB).dev);
    const runner = path.join(tmpRoot, "runner.mts");
    await fs.promises.writeFile(
      runner,
      `const [modulePath, root, companyId] = process.argv.slice(2);
       process.env.${ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV} = "dedicated_os_user_per_company";
       process.env.${ARCHIFY_TRUSTED_ROOTS_ENV} = JSON.stringify({ [companyId]: root });
       const mod = await import(modulePath);
       const seen = [];
       const result = mod.walkArchifyTrustedRoot(companyId, (e) =>
         { seen.push({ kind: e.kind, relativePath: e.relativePath, reason: e.reason }); });
       const single = mod.readArchifyTrustedRootFile(companyId, "bound/secret.txt");
       process.stdout.write(JSON.stringify({ result, seen, single: { ok: single.ok, reason: single.reason } }));`,
    );

    const wrapper = mountWrapper(rootB, path.join(rootA, "bound"))!;
    const child = spawnSync(wrapper[0], [...wrapper.slice(1), process.execPath, tsxCli, runner, modulePath, rootA, COMPANY_A], {
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(child.status, child.stderr).toBe(0);
    const out = JSON.parse(child.stdout);

    expect(out.result).toMatchObject({ ok: true });
    expect(out.seen).toEqual([
      { kind: "rejected", relativePath: "bound", reason: "mount_crossing" },
      { kind: "file", relativePath: "own.txt" },
    ]);
    expect(out.single).toEqual({ ok: false, reason: "mount_crossing" });
  }, 30_000);
});
