import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV, ARCHIFY_TRUSTED_ROOTS_ENV, resetArchifyTrustedRootsCacheForTests } from "./archify-trusted-root.js";
import { withArchifySnapshot } from "./archify-snapshot.js";

const company = "11111111-1111-1111-1111-111111111111";
let temp: string;
let oldRoots: string | undefined;
let oldBoundary: string | undefined;

beforeEach(() => {
  oldRoots = process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  oldBoundary = process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-test-"));
  const root = path.join(temp, "root");
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "main.ts"), "export const value = 1;");
  fs.writeFileSync(path.join(root, "src", "secret.ts"), "sensitive fixture");
  process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify({ [company]: root });
  process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = "dedicated_os_user_per_company";
  resetArchifyTrustedRootsCacheForTests();
});

afterEach(() => {
  if (oldRoots === undefined) delete process.env[ARCHIFY_TRUSTED_ROOTS_ENV]; else process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = oldRoots;
  if (oldBoundary === undefined) delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV]; else process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = oldBoundary;
  resetArchifyTrustedRootsCacheForTests();
  fs.rmSync(temp, { recursive: true, force: true });
});

it("copies permitted source files into a temporary snapshot and removes it after use", async () => {
  let snapshot = "";
  const result = await withArchifySnapshot(company, async (directory) => {
    snapshot = directory;
    await Promise.resolve();
    expect(fs.readFileSync(path.join(directory, "src/main.ts"), "utf8")).toBe("export const value = 1;");
    expect(fs.existsSync(path.join(directory, "src/secret.ts"))).toBe(false);
    return "ok";
  });
  expect(result).toBe("ok");
  expect(fs.existsSync(snapshot)).toBe(false);
});

it("does not run the consumer for an unconfigured company", async () => {
  let called = false;
  await expect(withArchifySnapshot("22222222-2222-2222-2222-222222222222", () => { called = true; }))
    .rejects.toThrow("snapshot_walk_failed: no_trusted_root_configured");
  expect(called).toBe(false);
});

it("cleans the snapshot if its consumer fails", async () => {
  let snapshot = "";
  await expect(withArchifySnapshot(company, (directory) => {
    snapshot = directory;
    throw new Error("consumer_failed");
  })).rejects.toThrow("consumer_failed");
  expect(fs.existsSync(snapshot)).toBe(false);
});

it("rejects a source file containing a private key even under an ordinary name", async () => {
  fs.writeFileSync(path.join(temp, "root/src/config.ts"), "-----BEGIN PRIVATE " + "KEY-----\nfixture\n-----END PRIVATE " + "KEY-----");
  let called = false;
  await expect(withArchifySnapshot(company, () => { called = true; })).rejects.toThrow("snapshot_sensitive_content");
  expect(called).toBe(false);
});

it.each([
  "-----BEGIN PGP PRIVATE " + "KEY BLOCK-----",
  "ghp_" + "a".repeat(36),
  "AKIA" + "A".repeat(16),
  "xoxb-" + "123456789012-123456789012-abcdefghijklmnopqrstuvwx",
  "sk-proj-" + "a".repeat(48),
])("rejects a known sensitive content format", async (content) => {
  fs.writeFileSync(path.join(temp, "root/src/config.ts"), content);
  await expect(withArchifySnapshot(company, () => "unsafe")).rejects.toThrow("snapshot_sensitive_content");
});

it("rejects an oversized source rather than returning an incomplete snapshot", async () => {
  fs.writeFileSync(path.join(temp, "root/src/large.ts"), Buffer.alloc(1024 * 1024 + 1));
  let called = false;
  await expect(withArchifySnapshot(company, () => { called = true; })).rejects.toThrow("snapshot_entry_rejected: file_too_large");
  expect(called).toBe(false);
});

it("never follows links or copies hidden, key and credential files", async () => {
  const root = path.join(temp, "root");
  fs.symlinkSync(path.join(root, "src/main.ts"), path.join(root, "src/link.ts"));
  fs.mkdirSync(path.join(root, ".git"));
  fs.writeFileSync(path.join(root, ".git/config.ts"), "hidden");
  for (const name of ["apiKey.ts", "credentials.ts", "id_rsa.ts"]) fs.writeFileSync(path.join(root, "src", name), "hidden");
  await withArchifySnapshot(company, (directory) => {
    for (const name of ["src/link.ts", ".git/config.ts", "src/apiKey.ts", "src/credentials.ts", "src/id_rsa.ts"]) {
      expect(fs.existsSync(path.join(directory, name)), name).toBe(false);
    }
  });
});

it("copies legitimate source files whose name merely contains a sensitive substring (MON-1504 F7)", async () => {
  // allowedSegment previously matched "key"/"token" as bare substrings,
  // silently excluding real source files such as a keyboard handler or a
  // tokenizer that never contain any secret.
  const root = path.join(temp, "root");
  fs.writeFileSync(path.join(root, "src", "keyboard.tsx"), "export const Keyboard = () => null;");
  fs.writeFileSync(path.join(root, "src", "tokenizer.ts"), "export function tokenize() { return []; }");
  await withArchifySnapshot(company, (directory) => {
    expect(fs.existsSync(path.join(directory, "src/keyboard.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(directory, "src/tokenizer.ts"))).toBe(true);
  });
});
