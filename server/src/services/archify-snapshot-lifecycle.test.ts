// Lifecycle and quota coverage for the Archify snapshot helper (MON-1506),
// proving the F2/F3/F6 fixtures from the independent security review
// (MON-1504) red-green: each `it` names the finding it exercises. Content
// filtering (symlinks, hidden files, size caps, sensitive content) is
// already covered by archify-snapshot.test.ts and untouched here.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV,
  ARCHIFY_TRUSTED_ROOTS_ENV,
  resetArchifyTrustedRootsCacheForTests,
} from "./archify-trusted-root.js";
import {
  ArchifySnapshotConcurrencyLimitError,
  ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL_ENV,
  ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV,
  cleanupArchifySnapshotDirectory,
  createArchifySnapshotDirectoryForTests,
  drainArchifySnapshotsGracefully,
  getActiveArchifySnapshotDirectoriesForTests,
  purgeOrphanArchifySnapshotsAtStartup,
  resetArchifySnapshotConcurrencyForTests,
  resetArchifySnapshotTrackingForTests,
  trackArchifySnapshotDirectory,
  untrackArchifySnapshotDirectory,
} from "./archify-snapshot-store.js";
import {
  ARCHIFY_SNAPSHOT_CALLBACK_TIMEOUT_MS_ENV,
  withArchifySnapshot,
} from "./archify-snapshot.js";
import {
  registerActiveArchifyExecutorCgroupDirectoryForTests,
  resetArchifyExecutorActiveCgroupsForTests,
} from "./archify-executor.js";

/**
 * A pid guaranteed to no longer be running: `spawnSync` only returns once
 * the child has already exited, so by the time its pid is read here nothing
 * holds it anymore (barring an extremely unlikely immediate pid reuse by
 * the OS, which the F2 orphan fixture below does not need to rule out).
 */
function deadPidForTests(): number {
  const result = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
  if (!result.pid) throw new Error("failed to spawn a throwaway process for a dead pid fixture");
  return result.pid;
}

const company = "33333333-3333-3333-3333-333333333333";
const otherCompany = "44444444-4444-4444-4444-444444444444";
let temp: string;
let oldRoots: string | undefined;
let oldBoundary: string | undefined;
let oldGlobalLimit: string | undefined;
let oldCompanyLimit: string | undefined;
let oldCallbackTimeout: string | undefined;

function writeTrustedRoot(root: string): void {
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "main.ts"), "export const value = 1;");
}

beforeEach(() => {
  oldRoots = process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  oldBoundary = process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  oldGlobalLimit = process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL_ENV];
  oldCompanyLimit = process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV];
  oldCallbackTimeout = process.env[ARCHIFY_SNAPSHOT_CALLBACK_TIMEOUT_MS_ENV];
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-lifecycle-test-"));
  const roots: Record<string, string> = {};
  for (const [name, id] of [
    ["root", company],
    ["other-root", otherCompany],
  ] as const) {
    const root = path.join(temp, name);
    writeTrustedRoot(root);
    roots[id] = root;
  }
  process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify(roots);
  process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = "dedicated_os_user_per_company";
  resetArchifyTrustedRootsCacheForTests();
  resetArchifySnapshotConcurrencyForTests();
  resetArchifySnapshotTrackingForTests();
});

afterEach(() => {
  if (oldRoots === undefined) delete process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  else process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = oldRoots;
  if (oldBoundary === undefined) delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  else process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = oldBoundary;
  if (oldGlobalLimit === undefined) delete process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL_ENV];
  else process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL_ENV] = oldGlobalLimit;
  if (oldCompanyLimit === undefined) delete process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV];
  else process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV] = oldCompanyLimit;
  if (oldCallbackTimeout === undefined) delete process.env[ARCHIFY_SNAPSHOT_CALLBACK_TIMEOUT_MS_ENV];
  else process.env[ARCHIFY_SNAPSHOT_CALLBACK_TIMEOUT_MS_ENV] = oldCallbackTimeout;
  resetArchifyTrustedRootsCacheForTests();
  resetArchifySnapshotConcurrencyForTests();
  resetArchifySnapshotTrackingForTests();
  fs.rmSync(temp, { recursive: true, force: true });
});

// --- F2: purge at startup and after crash/shutdown ------------------------

it("purges an orphaned archify-snapshot-* directory left by a crashed process (F2)", () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-base-test-"));
  try {
    const orphan = createArchifySnapshotDirectoryForTests(baseDir, { pid: deadPidForTests() });
    fs.writeFileSync(path.join(orphan, "leftover.ts"), "leftover");
    const sibling = fs.mkdtempSync(path.join(baseDir, "unrelated-"));
    const result = purgeOrphanArchifySnapshotsAtStartup(baseDir);
    expect(result).toEqual({ scanned: 1, removed: 1 });
    expect(fs.existsSync(orphan)).toBe(false);
    expect(fs.existsSync(sibling)).toBe(true);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

it("does not purge unrelated directories that happen to share the snapshot prefix", () => {
  const unrelated = path.join(temp, "archify-snapshot-unrelated");
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(unrelated, "keep.txt"), "not an Archify snapshot");
  const result = purgeOrphanArchifySnapshotsAtStartup(temp);
  expect(result).toEqual({ scanned: 1, removed: 0 });
  expect(fs.existsSync(path.join(unrelated, "keep.txt"))).toBe(true);
});

it("does not purge unrelated same-uid data with a copied marker", () => {
  const unrelated = path.join(temp, "archify-snapshot-foreign");
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(unrelated, "keep.txt"), "foreign data");
  fs.writeFileSync(path.join(unrelated, ".archify-snapshot-origin.json"), JSON.stringify({ magic: "archify-snapshot-v1", pid: deadPidForTests(), createdAtMs: 1 }));
  purgeOrphanArchifySnapshotsAtStartup(temp);
  expect(fs.existsSync(path.join(unrelated, "keep.txt"))).toBe(true);
});

it("does not purge unrelated same-uid data even with a full marker (magic, pid, createdAtMs, token) and no matching ledger entry (MON-1509)", () => {
  // A more sophisticated forgery than the fixture above: the copied marker
  // now also carries a `token` field, matching this module's exact current
  // shape (readArchifySnapshotMarker's shape check alone would accept it).
  // It must still be refused, because the private ledger alongside `temp`
  // (written only by createArchifySnapshotDirectory/-ForTests) has no entry
  // for this directory name at all.
  const unrelated = path.join(temp, "archify-snapshot-sophisticated-forgery");
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(unrelated, "keep.txt"), "foreign data");
  fs.writeFileSync(
    path.join(unrelated, ".archify-snapshot-origin.json"),
    JSON.stringify({ magic: "archify-snapshot-v1", pid: deadPidForTests(), createdAtMs: 1, token: "a".repeat(64) }),
  );
  const result = purgeOrphanArchifySnapshotsAtStartup(temp);
  expect(result).toEqual({ scanned: 1, removed: 0 });
  expect(fs.existsSync(path.join(unrelated, "keep.txt"))).toBe(true);
});

it("does not purge a directory whose marker token disagrees with the ledger entry recorded under its name (MON-1509)", () => {
  // Simulates a directory name reused to host a forged marker after the
  // legitimate one with that name was already removed/replaced: the ledger
  // still has an entry for the name, but the token inside the directory's
  // own marker does not match it.
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-base-test-"));
  try {
    const legitimate = createArchifySnapshotDirectoryForTests(baseDir, { pid: deadPidForTests() });
    const markerPath = path.join(legitimate, ".archify-snapshot-origin.json");
    const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
    fs.writeFileSync(markerPath, JSON.stringify({ ...marker, token: "forged-token-does-not-match-ledger" }));
    const result = purgeOrphanArchifySnapshotsAtStartup(baseDir);
    expect(result).toEqual({ scanned: 1, removed: 0 });
    expect(fs.existsSync(legitimate)).toBe(true);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

it("MON-1521 red: purges unrelated same-uid data when both marker and private ledger are forged, absent a real isolation boundary", () => {
  // The MON-1509 ledger only raises the bar from "copy one public JSON
  // marker" to "also write a second private file with the right shape" --
  // a process sharing this one's own uid can read and rewrite *both* (it
  // has the same filesystem permissions this module itself has). This
  // fixture builds exactly that forgery by writing the ledger file
  // directly, the way an attacking process would, instead of going through
  // createArchifySnapshotDirectoryForTests. No PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY
  // is attested here (the production default): nothing then distinguishes
  // this process from a same-uid attacker, so the purge must refuse
  // everything rather than trust a forgeable marker+ledger pair.
  delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-base-test-"));
  try {
    const foreign = fs.mkdtempSync(path.join(baseDir, "archify-snapshot-"));
    fs.writeFileSync(path.join(foreign, "keep.txt"), "foreign data");
    const forgedToken = "forged-token-written-by-a-same-uid-attacker";
    const forgedPid = deadPidForTests();
    fs.writeFileSync(
      path.join(foreign, ".archify-snapshot-origin.json"),
      JSON.stringify({ magic: "archify-snapshot-v1", pid: forgedPid, createdAtMs: 1, token: forgedToken }),
    );
    // The attacker also forges the private ledger entry: same uid means
    // the ledger file (mode 0600, owned by this process's own user) is
    // just as readable and writable to them as it is to this module.
    fs.writeFileSync(
      path.join(baseDir, ".archify-snapshot-ledger.json"),
      JSON.stringify({ [path.basename(foreign)]: { pid: forgedPid, token: forgedToken } }),
    );
    const result = purgeOrphanArchifySnapshotsAtStartup(baseDir);
    expect(result).toEqual({ scanned: 0, removed: 0 });
    expect(fs.existsSync(path.join(foreign, "keep.txt"))).toBe(true);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

it("MON-1521: refuses to create a snapshot absent a real isolation boundary attestation (fail-closed default)", async () => {
  delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  await expect(withArchifySnapshot(company, () => undefined)).rejects.toThrow(
    "archify_snapshot_process_isolation_not_attested",
  );
});

it("leaves a snapshot directory alone when its owning process is still alive (F2, protection des processus actifs)", () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-base-test-"));
  try {
    // pid omitted so it defaults to this test process's own pid, which
    // isArchifySnapshotOwnerProcessAlive treats as conclusively alive —
    // simulates another still-running process's snapshot on the same host.
    const stillInUse = createArchifySnapshotDirectoryForTests(baseDir);
    const result = purgeOrphanArchifySnapshotsAtStartup(baseDir);
    expect(result).toEqual({ scanned: 1, removed: 0 });
    expect(fs.existsSync(stillInUse)).toBe(true);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

it("force-removes a still-tracked snapshot directory when the process exit event fires (F2, crash fixture)", () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-base-test-"));
  try {
    const directory = fs.mkdtempSync(path.join(baseDir, "archify-snapshot-"));
    fs.writeFileSync(path.join(directory, "in-flight.ts"), "in flight");
    trackArchifySnapshotDirectory(directory);
    expect(getActiveArchifySnapshotDirectoriesForTests()).toContain(directory);
    // A bare `process.exit()` mid-callback (the review's P5 fixture) fires
    // the "exit" event synchronously before the process actually dies;
    // emitting it here exercises that listener without ending this test run.
    process.emit("exit", 0 as never);
    expect(fs.existsSync(directory)).toBe(false);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

it("still removes its snapshot directory even if the process exits abruptly mid-callback (F2)", async () => {
  let snapshot = "";
  await withArchifySnapshot(company, (directory) => {
    snapshot = directory;
    expect(getActiveArchifySnapshotDirectoriesForTests()).toContain(directory);
    // Simulate the process dying here (process.exit mid-callback): the
    // directory must already be gone once the exit hook has run, regardless
    // of whether the normal `finally` cleanup ever gets to execute.
    process.emit("exit", 0 as never);
    expect(fs.existsSync(directory)).toBe(false);
  });
  expect(fs.existsSync(snapshot)).toBe(false);
});

// MON-1560: the "exit" event only runs strictly synchronous code, so it can
// never confirm an archify-executor run's cgroup is actually empty before
// purging the snapshot directory that run's workspace might still be —
// drainArchifySnapshotsGracefully is the graceful-shutdown counterpart
// (called before the process ever reaches "exit") that closes that gap by
// awaiting confirmation first.
it("waits for the drain callback to settle before removing any tracked snapshot directory (MON-1560)", async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-base-test-"));
  try {
    const directory = fs.mkdtempSync(path.join(baseDir, "archify-snapshot-"));
    fs.writeFileSync(path.join(directory, "in-flight.ts"), "in flight");
    trackArchifySnapshotDirectory(directory);
    let directoryExistedDuringDrain = false;
    const result = await drainArchifySnapshotsGracefully({
      drainActiveRuns: async () => {
        directoryExistedDuringDrain = fs.existsSync(directory);
        return true;
      },
    });
    expect(directoryExistedDuringDrain).toBe(true);
    expect(result.allConfirmedStopped).toBe(true);
    expect(fs.existsSync(directory)).toBe(false);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

// MON-1582: the previous behavior purged every tracked snapshot directory
// even when the drain could not confirm every descendant stopped — exactly
// the race this ticket exists to close (a live descendant could still be
// reading or writing the directory the moment it is removed). A directory
// is now only purged once a drain actually confirms it safe; an unconfirmed
// drain leaves every tracked directory in place, still tracked, for a later
// retry or the next startup purge.
it("conserves every tracked snapshot directory when a drain could not confirm every descendant stopped (MON-1582)", async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-base-test-"));
  try {
    const directory = fs.mkdtempSync(path.join(baseDir, "archify-snapshot-"));
    fs.writeFileSync(path.join(directory, "in-flight.ts"), "in flight");
    trackArchifySnapshotDirectory(directory);
    const unconfirmed: string[][] = [];
    const result = await drainArchifySnapshotsGracefully({
      drainActiveRuns: async () => false,
      onUnconfirmed: (dirs) => unconfirmed.push([...dirs]),
    });
    expect(result.allConfirmedStopped).toBe(false);
    expect(unconfirmed).toHaveLength(1);
    expect(unconfirmed[0]).toContain(directory);
    expect(fs.existsSync(directory)).toBe(true);
    expect(getActiveArchifySnapshotDirectoriesForTests()).toContain(directory);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

// --- F6: resilient cleanup must never mask the original result/error ------

// MON-1582: withArchifySnapshot used to call cleanup() unconditionally the
// instant its callback settled, regardless of whether some archify-executor
// run elsewhere was still in flight with its cgroup unconfirmed empty — the
// module has no record of which snapshot directory a run's workspace is, so
// deleting on that unproven assumption was exactly the race this ticket
// exists to close. It must now defer removal while any run, anywhere, is
// still unconfirmed.
it("defers removing its snapshot directory while an archify-executor run is still unconfirmed (MON-1582)", async () => {
  const fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-fake-cgroup-lifecycle-"));
  fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
  registerActiveArchifyExecutorCgroupDirectoryForTests(fakeCgroupDir);
  let snapshot = "";
  try {
    await withArchifySnapshot(company, (directory) => {
      snapshot = directory;
    });
    // The callback settled, but nothing here proves the still-in-flight
    // run has nothing to do with this directory: it must be left alone.
    expect(fs.existsSync(snapshot)).toBe(true);
    expect(getActiveArchifySnapshotDirectoriesForTests()).toContain(snapshot);
  } finally {
    resetArchifyExecutorActiveCgroupsForTests();
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
    if (snapshot) fs.rmSync(snapshot, { recursive: true, force: true });
    untrackArchifySnapshotDirectory(snapshot);
  }
});

it("removes its snapshot directory normally once no archify-executor run is active (MON-1582 control)", async () => {
  expect(getActiveArchifySnapshotDirectoriesForTests()).toHaveLength(0);
  let snapshot = "";
  await withArchifySnapshot(company, (directory) => {
    snapshot = directory;
  });
  expect(fs.existsSync(snapshot)).toBe(false);
});

it("surfaces the consumer's own error even when cleanup must retry past restrictive permissions (F6)", async () => {
  let snapshot = "";
  await expect(
    withArchifySnapshot(company, (directory) => {
      snapshot = directory;
      // A consumer that narrowed permissions on part of the copy (the
      // review's F6 fixture) must not turn a later EACCES/ENOTEMPTY from
      // rmSync into the rejection reason seen by the caller.
      fs.chmodSync(path.join(directory, "src"), 0o500);
      throw new Error("consumer_failed");
    }),
  ).rejects.toThrow("consumer_failed");
  // Resilient cleanup restores permissions and retries, so the directory is
  // still gone once nothing more is holding a result/error to protect.
  expect(fs.existsSync(snapshot)).toBe(false);
});

it("never chmods through a symlink, and never deletes what it points at, during the permission-restoring retry (MON-1509)", () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-base-test-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-outside-target-"));
  try {
    const foreignFile = path.join(outside, "foreign.txt");
    fs.writeFileSync(foreignFile, "foreign data", { mode: 0o600 });
    const directory = createArchifySnapshotDirectoryForTests(baseDir);
    const linkPath = path.join(directory, "escape-link");
    fs.symlinkSync(outside, linkPath);
    // Narrow a real subdirectory too, so cleanup actually needs its retry
    // path (the one that calls restorePermissionsRecursively) rather than
    // succeeding on the first fs.rmSync attempt.
    const nested = path.join(directory, "nested");
    fs.mkdirSync(nested);
    fs.chmodSync(nested, 0o500);
    const result = cleanupArchifySnapshotDirectory(directory);
    expect(result.removed).toBe(true);
    // The symlink itself is gone (part of the removed directory), but the
    // foreign directory and file it pointed at are untouched: still present
    // and still at their original permissions.
    expect(fs.existsSync(foreignFile)).toBe(true);
    expect(fs.statSync(foreignFile).mode & 0o777).toBe(0o600);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

// --- F3: the walk itself must not block the event loop ---------------------

it("keeps the event loop free while a large snapshot walk runs in a worker (F3)", async () => {
  const root = path.join(temp, "root");
  for (let i = 0; i < 2_500; i += 1) {
    fs.writeFileSync(path.join(root, "src", `file-${i}.ts`), `export const n = ${i};`);
  }
  let ticks = 0;
  const interval = setInterval(() => {
    ticks += 1;
  }, 1);
  try {
    await withArchifySnapshot(company, () => undefined);
  } finally {
    clearInterval(interval);
  }
  expect(ticks).toBeGreaterThan(0);
}, 20_000);

// --- F3: global and per-company concurrency limits -------------------------

it("refuses a snapshot once the global concurrency limit is already held (F3)", async () => {
  process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL_ENV] = "1";
  process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV] = "5";
  let releaseFirst: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const first = withArchifySnapshot(company, () => held);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await expect(withArchifySnapshot(otherCompany, () => undefined)).rejects.toBeInstanceOf(ArchifySnapshotConcurrencyLimitError);
  releaseFirst();
  await first;
});

it("refuses a snapshot once a company's own concurrency limit is already held, independent of other companies (F3)", async () => {
  process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL_ENV] = "5";
  process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV] = "1";
  let releaseFirst: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const first = withArchifySnapshot(company, () => held);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const second = withArchifySnapshot(company, () => undefined);
  await expect(second).rejects.toMatchObject({ scope: "company" });
  // A different company is not affected by this company's own limit.
  await expect(withArchifySnapshot(otherCompany, () => "ok")).resolves.toBe("ok");
  releaseFirst();
  await first;
});

// --- F3: the consumer callback is itself bounded, safely -------------------

it("retains the snapshot and quota until a timed-out consumer settles", async () => {
  process.env[ARCHIFY_SNAPSHOT_CALLBACK_TIMEOUT_MS_ENV] = "30";
  process.env[ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV] = "1";
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  let laggingCallbackSettled = false;
  let laggingCallbackSawMissingFile = false;
  const consumerSleepMs = 3_000;
  try {
    const startedAt = Date.now();
    await expect(
      withArchifySnapshot(company, async (directory) => {
        await new Promise((resolve) => setTimeout(resolve, consumerSleepMs));
        laggingCallbackSawMissingFile = !fs.existsSync(path.join(directory, "src/main.ts"));
        laggingCallbackSettled = true;
      }),
    ).rejects.toThrow("snapshot_callback_timed_out");
    // The rejection must arrive well before the full 3s the lingering
    // consumer sleeps for (worker thread spin-up adds fixed overhead, so
    // this only needs a wide margin, not a tight bound on the 30ms timeout).
    expect(Date.now() - startedAt).toBeLessThan(consumerSleepMs - 1_000);
    await expect(withArchifySnapshot(company, () => undefined)).rejects.toMatchObject({ scope: "company" });
    // The consumer still sees the copy until it finishes.
    await new Promise((resolve) => setTimeout(resolve, consumerSleepMs));
    expect(laggingCallbackSettled).toBe(true);
    expect(laggingCallbackSawMissingFile).toBe(false);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
  expect(unhandled).toEqual([]);
}, 20_000);
