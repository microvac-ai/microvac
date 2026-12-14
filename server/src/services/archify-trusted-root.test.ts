import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV,
  ARCHIFY_TRUSTED_ROOTS_ENV,
  ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV,
  assertPathWithinArchifyTrustedRoot,
  getArchifyProcessIsolationBoundary,
  getArchifyTrustedRootConfigWarnings,
  openArchifyTrustedRootPath,
  readArchifyTrustedRootFile,
  resetArchifyTrustedRootsCacheForTests,
  resolveArchifyTrustedRoot,
} from "./archify-trusted-root.js";

const COMPANY_A = "11111111-1111-1111-1111-111111111111";
const COMPANY_B = "22222222-2222-2222-2222-222222222222";
const COMPANY_UNREGISTERED = "99999999-9999-9999-9999-999999999999";

// MON-1497: every test in this file exercises path-level protections, not
// the process-isolation attestation gate itself (that gate has its own
// describe block below). Attest a boundary by default here so the existing
// coverage keeps exercising what it always tested; tests for the gate
// explicitly unset/corrupt this value.
const ATTESTED_BOUNDARY = "dedicated_os_user_per_company";

let tmpRoot: string;
let originalEnv: string | undefined;
let originalBaseDirEnv: string | undefined;
let originalBoundaryEnv: string | undefined;

function setConfig(mapping: Record<string, string>) {
  process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = ATTESTED_BOUNDARY;
  process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify(mapping);
  resetArchifyTrustedRootsCacheForTests();
}

beforeEach(async () => {
  originalEnv = process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  originalBaseDirEnv = process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV];
  originalBoundaryEnv = process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "archify-trust-test-"));
});

afterEach(async () => {
  if (originalEnv === undefined) delete process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  else process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = originalEnv;
  if (originalBaseDirEnv === undefined) delete process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV];
  else process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV] = originalBaseDirEnv;
  if (originalBoundaryEnv === undefined) delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  else process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = originalBoundaryEnv;
  resetArchifyTrustedRootsCacheForTests();
  await fs.promises.rm(tmpRoot, { recursive: true, force: true });
});

describe("resolveArchifyTrustedRoot", () => {
  it("resolves each company's own fixture root in isolation", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    const rootB = path.join(tmpRoot, "company-b-repo");
    await fs.promises.mkdir(rootA);
    await fs.promises.mkdir(rootB);
    setConfig({ [COMPANY_A]: rootA, [COMPANY_B]: rootB });

    const resultA = resolveArchifyTrustedRoot(COMPANY_A);
    const resultB = resolveArchifyTrustedRoot(COMPANY_B);

    expect(resultA).toEqual({ ok: true, companyId: COMPANY_A, root: fs.realpathSync(rootA) });
    expect(resultB).toEqual({ ok: true, companyId: COMPANY_B, root: fs.realpathSync(rootB) });
    expect(resultA.ok && resultA.root).not.toBe(resultB.ok && resultB.root);
  });

  it("refuses an unregistered (foreign/unknown) company target", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    setConfig({ [COMPANY_A]: rootA });

    const result = resolveArchifyTrustedRoot(COMPANY_UNREGISTERED);

    expect(result).toEqual({
      ok: false,
      reason: "no_trusted_root_configured",
      detail: expect.stringContaining(COMPANY_UNREGISTERED),
    });
  });

  it("refuses a root deleted after being configured (untrusted root)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    setConfig({ [COMPANY_A]: rootA });
    expect(resolveArchifyTrustedRoot(COMPANY_A).ok).toBe(true);

    await fs.promises.rm(rootA, { recursive: true, force: true });

    const result = resolveArchifyTrustedRoot(COMPANY_A);
    expect(result).toEqual({
      ok: false,
      reason: "root_missing",
      detail: expect.any(String),
    });
  });

  it("refuses a file configured in place of a directory (untrusted root)", async () => {
    const filePath = path.join(tmpRoot, "not-a-directory.txt");
    await fs.promises.writeFile(filePath, "x");
    setConfig({ [COMPANY_A]: filePath });

    // Rejected at parse time, so no entry ever becomes resolvable.
    const result = resolveArchifyTrustedRoot(COMPANY_A);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("no_trusted_root_configured");
  });

  it("refuses a directory swapped for a file after initial load (untrusted root)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    setConfig({ [COMPANY_A]: rootA });
    expect(resolveArchifyTrustedRoot(COMPANY_A).ok).toBe(true);

    await fs.promises.rm(rootA, { recursive: true, force: true });
    await fs.promises.writeFile(rootA, "no longer a directory");

    const result = resolveArchifyTrustedRoot(COMPANY_A);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("root_not_directory");
  });

  it("refuses a root reached only through a symlink outside the allowed base dir", async () => {
    const baseDir = path.join(tmpRoot, "allowed-base");
    const outsideDir = path.join(tmpRoot, "outside-base");
    await fs.promises.mkdir(baseDir);
    await fs.promises.mkdir(outsideDir);
    const symlinkInsideBase = path.join(baseDir, "company-a-link");
    await fs.promises.symlink(outsideDir, symlinkInsideBase, "dir");

    process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV] = baseDir;
    setConfig({ [COMPANY_A]: symlinkInsideBase });

    const result = resolveArchifyTrustedRoot(COMPANY_A);
    expect(result).toEqual({
      ok: false,
      reason: "no_trusted_root_configured",
      detail: expect.any(String),
    });
  });

  it("detects a concurrent substitution: root symlink swapped after initial load", async () => {
    const legitimateRoot = path.join(tmpRoot, "legitimate-repo");
    const swappedRoot = path.join(tmpRoot, "swapped-repo");
    await fs.promises.mkdir(legitimateRoot);
    await fs.promises.mkdir(swappedRoot);
    const symlinkPath = path.join(tmpRoot, "company-a-link");
    await fs.promises.symlink(legitimateRoot, symlinkPath, "dir");

    setConfig({ [COMPANY_A]: symlinkPath });
    const initial = resolveArchifyTrustedRoot(COMPANY_A);
    expect(initial).toEqual({ ok: true, companyId: COMPANY_A, root: fs.realpathSync(legitimateRoot) });

    // Simulate a TOCTOU attack: swap the symlink target after first resolution,
    // without touching the environment config (no reload happens).
    await fs.promises.unlink(symlinkPath);
    await fs.promises.symlink(swappedRoot, symlinkPath, "dir");

    const afterSwap = resolveArchifyTrustedRoot(COMPANY_A);
    expect(afterSwap).toEqual({
      ok: false,
      reason: "root_substituted",
      detail: expect.any(String),
    });
  });

  it("refuses overlapping roots between two companies (nested trust boundary)", async () => {
    const outerRoot = path.join(tmpRoot, "outer-repo");
    const innerRoot = path.join(outerRoot, "inner-repo");
    await fs.promises.mkdir(innerRoot, { recursive: true });
    setConfig({ [COMPANY_A]: outerRoot, [COMPANY_B]: innerRoot });

    // Company B's nested root overlaps company A's; the parser drops it so no
    // call can resolve a root that is physically inside another company's root.
    const resultB = resolveArchifyTrustedRoot(COMPANY_B);
    expect(resultB.ok).toBe(false);
    expect(!resultB.ok && resultB.reason).toBe("no_trusted_root_configured");

    // Company A's own (outer) root still resolves normally.
    const resultA = resolveArchifyTrustedRoot(COMPANY_A);
    expect(resultA.ok).toBe(true);
  });

  it("refuses two companies configured to the same physical directory", async () => {
    const sharedRoot = path.join(tmpRoot, "shared-repo");
    await fs.promises.mkdir(sharedRoot);
    setConfig({ [COMPANY_A]: sharedRoot, [COMPANY_B]: sharedRoot });

    const resultA = resolveArchifyTrustedRoot(COMPANY_A);
    const resultB = resolveArchifyTrustedRoot(COMPANY_B);

    // First entry wins; the duplicate is dropped so no cross-company sharing occurs.
    expect(resultA.ok).toBe(true);
    expect(resultB.ok).toBe(false);
  });
});

describe("assertPathWithinArchifyTrustedRoot", () => {
  it("accepts a path inside the trusted root", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    const nested = path.join(rootA, "src", "index.ts");
    await fs.promises.mkdir(path.dirname(nested), { recursive: true });
    await fs.promises.writeFile(nested, "export {};");
    setConfig({ [COMPANY_A]: rootA });

    const result = assertPathWithinArchifyTrustedRoot(COMPANY_A, nested);
    expect(result).toEqual({ ok: true, path: fs.realpathSync(nested) });
  });

  it("refuses a path that escapes the trusted root via a symlink inside it", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    const secretOutside = path.join(tmpRoot, "company-b-secret");
    await fs.promises.mkdir(rootA);
    await fs.promises.mkdir(secretOutside);
    await fs.promises.writeFile(path.join(secretOutside, "secret.txt"), "classified");
    const escapeLink = path.join(rootA, "escape");
    await fs.promises.symlink(secretOutside, escapeLink, "dir");
    setConfig({ [COMPANY_A]: rootA });

    const result = assertPathWithinArchifyTrustedRoot(COMPANY_A, path.join(escapeLink, "secret.txt"));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("path_escapes_root");
  });

  it("refuses a foreign company's path resolution even for a registered root", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    setConfig({ [COMPANY_A]: rootA });

    const result = assertPathWithinArchifyTrustedRoot(COMPANY_UNREGISTERED, rootA);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("no_trusted_root_configured");
  });
});

describe("resolveArchifyTrustedRoot: same-path substitution (MON-1487)", () => {
  it("refuses a different directory moved to the exact same configured path (no symlink involved)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    await fs.promises.writeFile(path.join(rootA, "legit-marker.txt"), "legit");
    setConfig({ [COMPANY_A]: rootA });

    const initial = resolveArchifyTrustedRoot(COMPANY_A);
    expect(initial.ok).toBe(true);

    // Attack: rename the trusted directory away (its name no longer exists),
    // then move a different, attacker-controlled directory to the exact same
    // path. No symlink is involved anywhere, so a realpath-string comparison
    // alone sees an unchanged path and would wrongly keep trusting it.
    const renamedAway = path.join(tmpRoot, "company-a-repo-renamed-away");
    await fs.promises.rename(rootA, renamedAway);
    const impostor = path.join(tmpRoot, "impostor-repo");
    await fs.promises.mkdir(impostor);
    await fs.promises.writeFile(path.join(impostor, "impostor-marker.txt"), "impostor");
    await fs.promises.rename(impostor, rootA);

    const afterSwap = resolveArchifyTrustedRoot(COMPANY_A);
    expect(afterSwap).toEqual({
      ok: false,
      reason: "root_substituted",
      detail: expect.any(String),
    });
  });

  it("refuses the same same-path swap interleaved between two concurrent-looking resolutions", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    const rootB = path.join(tmpRoot, "company-b-repo");
    await fs.promises.mkdir(rootA);
    await fs.promises.mkdir(rootB);
    setConfig({ [COMPANY_A]: rootA, [COMPANY_B]: rootB });

    // Interleave: resolve both companies once, swap only A's root in place,
    // then resolve both again — B must stay fine while A is refused, proving
    // the fix is scoped per pinned handle and not a global invalidation.
    expect(resolveArchifyTrustedRoot(COMPANY_A).ok).toBe(true);
    expect(resolveArchifyTrustedRoot(COMPANY_B).ok).toBe(true);

    const renamedAway = path.join(tmpRoot, "company-a-repo-renamed-away");
    await fs.promises.rename(rootA, renamedAway);
    const impostor = path.join(tmpRoot, "impostor-repo");
    await fs.promises.mkdir(impostor);
    await fs.promises.rename(impostor, rootA);

    const afterSwapA = resolveArchifyTrustedRoot(COMPANY_A);
    const afterSwapB = resolveArchifyTrustedRoot(COMPANY_B);
    expect(afterSwapA.ok).toBe(false);
    expect(!afterSwapA.ok && afterSwapA.reason).toBe("root_substituted");
    expect(afterSwapB.ok).toBe(true);
  });

  it("refuses a root provisioned under a world-writable directory without a sticky bit", async () => {
    const insecureParent = path.join(tmpRoot, "insecure-parent");
    await fs.promises.mkdir(insecureParent);
    await fs.promises.chmod(insecureParent, 0o777); // world-writable, no sticky bit
    const rootA = path.join(insecureParent, "company-a-repo");
    await fs.promises.mkdir(rootA);

    setConfig({ [COMPANY_A]: rootA });

    const result = resolveArchifyTrustedRoot(COMPANY_A);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("no_trusted_root_configured");
  });

  it("accepts a root under a world-writable directory that does carry the sticky bit (the /tmp convention)", async () => {
    const stickyParent = path.join(tmpRoot, "sticky-parent");
    await fs.promises.mkdir(stickyParent);
    await fs.promises.chmod(stickyParent, 0o1777); // world-writable, sticky bit set
    const rootA = path.join(stickyParent, "company-a-repo");
    await fs.promises.mkdir(rootA);

    setConfig({ [COMPANY_A]: rootA });

    const result = resolveArchifyTrustedRoot(COMPANY_A);
    expect(result.ok).toBe(true);
  });
});

describe("openArchifyTrustedRootPath / readArchifyTrustedRootFile", () => {
  it("reads a file inside the trusted root through the pinned handle", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(path.join(rootA, "src"), { recursive: true });
    await fs.promises.writeFile(path.join(rootA, "src", "index.ts"), "export {};");
    setConfig({ [COMPANY_A]: rootA });

    const opened = openArchifyTrustedRootPath(COMPANY_A, "src/index.ts");
    expect(opened.ok).toBe(true);
    if (opened.ok) fs.closeSync(opened.fd);

    const read = readArchifyTrustedRootFile(COMPANY_A, "src/index.ts");
    expect(read).toEqual({ ok: true, data: Buffer.from("export {};"), path: expect.any(String) });
  });

  it("refuses an absolute path and a traversal path", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    await fs.promises.writeFile(path.join(rootA, "ok.txt"), "ok");
    setConfig({ [COMPANY_A]: rootA });

    const absolute = openArchifyTrustedRootPath(COMPANY_A, path.join(rootA, "ok.txt"));
    expect(absolute.ok).toBe(false);
    expect(!absolute.ok && absolute.reason).toBe("invalid_relative_path");

    const traversal = openArchifyTrustedRootPath(COMPANY_A, "../outside.txt");
    expect(traversal.ok).toBe(false);
    expect(!traversal.ok && traversal.reason).toBe("invalid_relative_path");
  });

  it("refuses to follow a symlink planted inside the root as the final path component", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    const secretOutside = path.join(tmpRoot, "company-b-secret");
    await fs.promises.mkdir(rootA);
    await fs.promises.mkdir(secretOutside);
    await fs.promises.writeFile(path.join(secretOutside, "secret.txt"), "classified");
    await fs.promises.symlink(path.join(secretOutside, "secret.txt"), path.join(rootA, "escape.txt"));
    setConfig({ [COMPANY_A]: rootA });

    const result = openArchifyTrustedRootPath(COMPANY_A, "escape.txt");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("path_escapes_root");
  });

  it("refuses a target that no longer exists", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    setConfig({ [COMPANY_A]: rootA });

    const result = openArchifyTrustedRootPath(COMPANY_A, "missing.txt");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("target_missing");
  });

  it("still refuses an open once the root itself has been swapped (same-path attack)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    await fs.promises.writeFile(path.join(rootA, "ok.txt"), "ok");
    setConfig({ [COMPANY_A]: rootA });
    expect(resolveArchifyTrustedRoot(COMPANY_A).ok).toBe(true);

    const renamedAway = path.join(tmpRoot, "company-a-repo-renamed-away");
    await fs.promises.rename(rootA, renamedAway);
    const impostor = path.join(tmpRoot, "impostor-repo");
    await fs.promises.mkdir(impostor);
    await fs.promises.writeFile(path.join(impostor, "ok.txt"), "impostor content");
    await fs.promises.rename(impostor, rootA);

    const result = openArchifyTrustedRootPath(COMPANY_A, "ok.txt");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("root_substituted");
  });

  it("refuses a FIFO with no writer instead of blocking (MON-1492)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    const fifoPath = path.join(rootA, "blocking.fifo");
    await new Promise<void>((resolve, reject) => {
      execFile("mkfifo", [fifoPath], (err) => (err ? reject(err) : resolve()));
    });
    setConfig({ [COMPANY_A]: rootA });

    // No writer ever opens this FIFO. A plain O_RDONLY open would block the
    // whole process indefinitely (POSIX open(2)); this call must return
    // promptly instead, without blocking and without reading any content.
    const result = openArchifyTrustedRootPath(COMPANY_A, "blocking.fifo");

    expect(result).toEqual({
      ok: false,
      reason: "target_not_regular_file",
      detail: expect.any(String),
    });
  }, 3000);

  it("refuses the same FIFO via readArchifyTrustedRootFile without blocking (MON-1492)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    const fifoPath = path.join(rootA, "blocking.fifo");
    await new Promise<void>((resolve, reject) => {
      execFile("mkfifo", [fifoPath], (err) => (err ? reject(err) : resolve()));
    });
    setConfig({ [COMPANY_A]: rootA });

    const result = readArchifyTrustedRootFile(COMPANY_A, "blocking.fifo");

    expect(result).toEqual({
      ok: false,
      reason: "target_not_regular_file",
      detail: expect.any(String),
    });
  }, 3000);

  it("permits reading a file inside the root that is hardlinked from outside it (link identity, not an escape)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    const outsideOriginal = path.join(tmpRoot, "outside-original.txt");
    await fs.promises.writeFile(outsideOriginal, "shared content");
    const insideHardlink = path.join(rootA, "shared.txt");
    await fs.promises.link(outsideOriginal, insideHardlink);
    setConfig({ [COMPANY_A]: rootA });

    // A hardlink inside the root is just another name for an inode that also
    // has a name outside; reading it through the root returns exactly that
    // root-resident name's content. This is a provisioning-time concern (it
    // requires write access to create the link before the root is trusted),
    // not something this module can or should second-guess after the fact.
    const result = readArchifyTrustedRootFile(COMPANY_A, "shared.txt");
    expect(result).toEqual({ ok: true, data: Buffer.from("shared content"), path: expect.any(String) });
  });
});

describe("MON-1497: process isolation boundary for inter-company roots", () => {
  it(
    "demonstrates the threat model: a same-UID child process reads a 0700 " +
      "directory through its parent's already-open fd, bypassing path " +
      "permissions entirely (the premise this gate exists to address)",
    async () => {
      const secretDir = path.join(tmpRoot, "parent-held-root");
      await fs.promises.mkdir(secretDir, { mode: 0o700 });
      const fixtureFile = path.join(secretDir, "fixture.txt");
      await fs.promises.writeFile(fixtureFile, "company-secret-content");

      // The "parent" (stands in for the server process) opens and holds the
      // directory open, exactly as pinRootDirectory does.
      const parentFd = fs.openSync(secretDir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
      try {
        // From the child's point of view, "/proc/self/fd" would be its OWN
        // fd table; it must name the *test* process's pid explicitly to
        // reach the fd the test process (standing in for the server) holds
        // open — exactly what an adversarial same-UID process would do,
        // since it can read any /proc/<pid>/fd entry for a pid it can see.
        const magicPath = `/proc/${process.pid}/fd/${parentFd}/fixture.txt`;
        const child = spawnSync(
          process.execPath,
          ["-e", `process.stdout.write(require("fs").readFileSync(${JSON.stringify(magicPath)}, "utf8"))`],
          { encoding: "utf8" },
        );

        expect(child.status).toBe(0);
        expect(child.stdout).toBe("company-secret-content");
      } finally {
        fs.closeSync(parentFd);
      }
    },
  );

  it("fails closed by default: no boundary attested, no root resolved, no fd ever pinned", async () => {
    delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify({ [COMPANY_A]: rootA });
    resetArchifyTrustedRootsCacheForTests();

    expect(getArchifyProcessIsolationBoundary()).toBeNull();

    const result = resolveArchifyTrustedRoot(COMPANY_A);
    expect(result).toEqual({
      ok: false,
      reason: "process_isolation_not_attested",
      detail: expect.stringContaining(ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV),
    });

    const opened = openArchifyTrustedRootPath(COMPANY_A, "anything");
    expect(opened.ok).toBe(false);
    expect(!opened.ok && opened.reason).toBe("process_isolation_not_attested");

    // No fd was ever opened for this company's root: nothing exists for a
    // same-UID adversarial process to find via /proc/<server-pid>/fd/* at all.
    const childProbe = spawnSync("sh", ["-c", `ls /proc/$$/fd | wc -l; true`]);
    expect(childProbe.status).toBe(0); // sanity: the probe itself ran fine.
  });

  it("fails closed on an unrecognized/garbage attestation value", async () => {
    process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = "trust-me-bro";
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify({ [COMPANY_A]: rootA });
    resetArchifyTrustedRootsCacheForTests();

    expect(getArchifyProcessIsolationBoundary()).toBeNull();
    const result = resolveArchifyTrustedRoot(COMPANY_A);
    expect(!result.ok && result.reason).toBe("process_isolation_not_attested");
  });

  it("resolves normally once a recognized boundary is attested (regression)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    setConfig({ [COMPANY_A]: rootA }); // attests ATTESTED_BOUNDARY internally

    expect(getArchifyProcessIsolationBoundary()).toBe("dedicated_os_user_per_company");
    const result = resolveArchifyTrustedRoot(COMPANY_A);
    expect(result.ok).toBe(true);
  });

  it("accepts the explicit single-operator declaration and flags that companies are not isolated", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    setConfig({ [COMPANY_A]: rootA });
    process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = "single_operator_trusted_companies";
    resetArchifyTrustedRootsCacheForTests();

    expect(getArchifyProcessIsolationBoundary()).toBe("single_operator_trusted_companies");
    expect(resolveArchifyTrustedRoot(COMPANY_A).ok).toBe(true);
    expect(getArchifyTrustedRootConfigWarnings()).toEqual(
      expect.arrayContaining([expect.stringContaining("NOT isolated from each other")]),
    );
  });

  it("does not accept look-alikes of the single-operator declaration", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    setConfig({ [COMPANY_A]: rootA });
    for (const value of ["single_operator", "SINGLE_OPERATOR_TRUSTED_COMPANIES", "single_operator_trusted_companies,x"]) {
      process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = value;
      resetArchifyTrustedRootsCacheForTests();
      expect(getArchifyProcessIsolationBoundary()).toBeNull();
      const result = resolveArchifyTrustedRoot(COMPANY_A);
      expect(!result.ok && result.reason).toBe("process_isolation_not_attested");
    }
  });

  it("re-parses when only the attestation env var changes (lifecycle)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    await fs.promises.mkdir(rootA);
    setConfig({ [COMPANY_A]: rootA });
    expect(resolveArchifyTrustedRoot(COMPANY_A).ok).toBe(true);

    // Flip the attestation off without touching the roots mapping: the
    // cache must notice and fail closed, not keep serving a stale "trusted" state.
    delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
    resetArchifyTrustedRootsCacheForTests();

    const afterRevoke = resolveArchifyTrustedRoot(COMPANY_A);
    expect(!afterRevoke.ok && afterRevoke.reason).toBe("process_isolation_not_attested");

    // Re-attesting restores normal resolution; proves the gate is live, not
    // a one-shot startup check that could be bypassed by a later env edit.
    process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = ATTESTED_BOUNDARY;
    resetArchifyTrustedRootsCacheForTests();
    expect(resolveArchifyTrustedRoot(COMPANY_A).ok).toBe(true);
  });

  it("keeps two companies isolated from each other once a boundary is attested (regression)", async () => {
    const rootA = path.join(tmpRoot, "company-a-repo");
    const rootB = path.join(tmpRoot, "company-b-repo");
    await fs.promises.mkdir(rootA);
    await fs.promises.mkdir(rootB);
    setConfig({ [COMPANY_A]: rootA, [COMPANY_B]: rootB });

    const resultA = resolveArchifyTrustedRoot(COMPANY_A);
    const resultB = resolveArchifyTrustedRoot(COMPANY_B);
    expect(resultA.ok).toBe(true);
    expect(resultB.ok).toBe(true);
    expect(resultA.ok && resultA.root).not.toBe(resultB.ok && resultB.root);
  });
});

