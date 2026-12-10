import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ARCHIFY_TRUSTED_ROOTS_ENV,
  ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV,
  assertPathWithinArchifyTrustedRoot,
  resetArchifyTrustedRootsCacheForTests,
  resolveArchifyTrustedRoot,
} from "./archify-trusted-root.js";

const COMPANY_A = "11111111-1111-1111-1111-111111111111";
const COMPANY_B = "22222222-2222-2222-2222-222222222222";
const COMPANY_UNREGISTERED = "99999999-9999-9999-9999-999999999999";

let tmpRoot: string;
let originalEnv: string | undefined;
let originalBaseDirEnv: string | undefined;

function setConfig(mapping: Record<string, string>) {
  process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify(mapping);
  resetArchifyTrustedRootsCacheForTests();
}

beforeEach(async () => {
  originalEnv = process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  originalBaseDirEnv = process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV];
  tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "archify-trust-test-"));
});

afterEach(async () => {
  if (originalEnv === undefined) delete process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  else process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = originalEnv;
  if (originalBaseDirEnv === undefined) delete process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV];
  else process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV] = originalBaseDirEnv;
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
