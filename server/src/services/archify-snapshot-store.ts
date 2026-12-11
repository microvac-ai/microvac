// Lifecycle and quota plumbing for the Archify snapshot helper (MON-1506),
// fixing F2, F3 and F6 of the independent security review (MON-1504) of
// archify-snapshot.ts (MON-1482). See doc/archify-trusted-root.md.
//
// F2 — no cleanup after a crash or an abrupt shutdown, copy left in the
// shared tmp directory with no bound on how long it survives. Fixed by a
// configurable, validated snapshot base directory; an orphan purge run once
// at process startup (before anything is pinned); and a `process.on("exit")`
// hook that force-removes every snapshot directory this process still has
// tracked as in-flight, which also covers a bare `process.exit()` call made
// while a snapshot's consumer is still running (the review's P5 fixture).
//
// F3 — no cap on how many snapshots can run at once, globally or per
// company (an unbounded number of concurrent callers can each hold up to the
// per-snapshot byte quota against the same shared filesystem). Fixed by a
// global and a per-company counter, both configurable; a caller over either
// limit is refused before any directory is created, never queued silently.
//
// F6 — a cleanup failure (e.g. a consumer narrowed permissions on part of
// the copy) could throw out of the `finally` block and replace the
// caller's real result/error with an unrelated filesystem error, and left
// the copy on disk. Fixed by `cleanupArchifySnapshotDirectory`: it retries,
// restores permissions before a second attempt, and always reports failure
// through a callback instead of throwing, so the original result or error
// the caller is propagating is never masked, and the startup purge above is
// the backstop if both attempts fail.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ARCHIFY_SNAPSHOT_BASE_DIR_ENV = "PAPERCLIP_ARCHIFY_SNAPSHOT_BASE_DIR";
export const ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL_ENV = "PAPERCLIP_ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL";
export const ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV = "PAPERCLIP_ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY";
export const ARCHIFY_SNAPSHOT_DIR_PREFIX = "archify-snapshot-";

/**
 * Written inside every directory this module creates, immediately after
 * `mkdtemp`, and checked by the startup purge before it removes anything
 * (MON-1507). The `archify-snapshot-` prefix alone is not proof of origin:
 * an operator-provisioned base directory is shared disk space, and anything
 * else that happens to create a same-prefixed directory there (another
 * tool, an operator's own scratch directory, a future bug) must never be
 * recursively deleted just because its name matches. The marker's `magic`
 * value and shape are this module's own private format; a directory missing
 * it, or carrying one that fails to parse, is never treated as ours.
 */
export const ARCHIFY_SNAPSHOT_MARKER_FILENAME = ".archify-snapshot-origin.json";
const ARCHIFY_SNAPSHOT_MARKER_MAGIC = "archify-snapshot-v1";

const DEFAULT_MAX_CONCURRENT_GLOBAL = 4;
const DEFAULT_MAX_CONCURRENT_PER_COMPANY = 2;

/**
 * Mirrors archify-trusted-root.ts's own check: a world-writable directory
 * without the sticky bit (anything but the `/tmp` convention, mode 1777)
 * lets another local user rename or unlink entries they do not own. Applied
 * here to the snapshot base directory for the same reason it is applied to
 * the trusted root: an operator-configured override must not be weaker than
 * the `os.tmpdir()` default it can replace.
 */
function isUnsafeWorldWritable(stat: fs.Stats): boolean {
  const worldWritable = (stat.mode & 0o002) !== 0;
  const sticky = (stat.mode & 0o1000) !== 0;
  return worldWritable && !sticky;
}

/**
 * Resolve the directory new Archify snapshot copies are created under.
 * Defaults to `os.tmpdir()`. An operator override via
 * `PAPERCLIP_ARCHIFY_SNAPSHOT_BASE_DIR` must be an absolute path that
 * resolves to an existing, non-world-writable-without-sticky-bit directory,
 * or the default is used instead (never a silent unsafe fallback).
 */
export function resolveArchifySnapshotBaseDir(warn: (message: string) => void = () => {}): string {
  const fallback = os.tmpdir();
  const raw = process.env[ARCHIFY_SNAPSHOT_BASE_DIR_ENV];
  if (!raw || !raw.trim()) return fallback;
  const configured = raw.trim();
  if (!path.isAbsolute(configured)) {
    warn(`${ARCHIFY_SNAPSHOT_BASE_DIR_ENV} must be an absolute path; using the default temporary directory instead.`);
    return fallback;
  }
  let canonical: string;
  try {
    canonical = fs.realpathSync(configured);
  } catch {
    warn(`${ARCHIFY_SNAPSHOT_BASE_DIR_ENV} could not be resolved on disk; using the default temporary directory instead.`);
    return fallback;
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(canonical);
  } catch {
    warn(`${ARCHIFY_SNAPSHOT_BASE_DIR_ENV} could not be resolved on disk; using the default temporary directory instead.`);
    return fallback;
  }
  if (!stat.isDirectory()) {
    warn(`${ARCHIFY_SNAPSHOT_BASE_DIR_ENV} does not resolve to a directory; using the default temporary directory instead.`);
    return fallback;
  }
  if (isUnsafeWorldWritable(stat)) {
    warn(
      `${ARCHIFY_SNAPSHOT_BASE_DIR_ENV} (${canonical}) is world-writable without a sticky bit; using the default ` +
        `temporary directory instead. Provision it like /tmp (mode 1777) or under an owner-restricted directory.`,
    );
    return fallback;
  }
  return canonical;
}

/**
 * Best-effort permission restore before a retried removal: a consumer may
 * have narrowed a directory or file's mode (the review's F6 fixture: a
 * sub-directory left 0500) in a way that blocks `fs.rmSync` even with
 * `force: true`. Every failure here is swallowed: this function only
 * improves the odds of the following removal attempt, it never itself
 * decides whether cleanup succeeded.
 */
function restorePermissionsRecursively(target: string): void {
  try {
    fs.chmodSync(target, 0o700);
  } catch {
    // Best effort.
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const child = path.join(target, entry.name);
    if (entry.isDirectory()) {
      restorePermissionsRecursively(child);
    } else {
      try {
        fs.chmodSync(child, 0o600);
      } catch {
        // Best effort.
      }
    }
  }
}

export interface ArchifySnapshotCleanupResult {
  removed: boolean;
}

interface ArchifySnapshotMarker {
  magic: string;
  pid: number;
  createdAtMs: number;
}

function writeArchifySnapshotMarker(directory: string, marker: ArchifySnapshotMarker): void {
  fs.writeFileSync(path.join(directory, ARCHIFY_SNAPSHOT_MARKER_FILENAME), JSON.stringify(marker), {
    mode: 0o600,
  });
}

/**
 * Creates a new Archify snapshot directory under `baseDir` via `mkdtemp`
 * (unpredictable, collision-free name) and immediately stamps it with the
 * private origin marker the startup purge requires before it will ever
 * remove a same-prefixed directory (MON-1507). This is the only supported
 * way to create a directory this module's purge is allowed to delete later;
 * `withArchifySnapshot` must go through this function rather than calling
 * `fs.mkdtempSync` itself.
 */
export function createArchifySnapshotDirectory(baseDir: string): string {
  const directory = fs.mkdtempSync(path.join(baseDir, ARCHIFY_SNAPSHOT_DIR_PREFIX));
  writeArchifySnapshotMarker(directory, { magic: ARCHIFY_SNAPSHOT_MARKER_MAGIC, pid: process.pid, createdAtMs: Date.now() });
  return directory;
}

/**
 * Test-only: create a snapshot directory stamped with an overridden marker
 * (e.g. a `pid` guaranteed to no longer be running), to simulate a snapshot
 * left behind by a different, already-dead or still-live process without
 * actually spawning one for every fixture.
 */
export function createArchifySnapshotDirectoryForTests(
  baseDir: string,
  overrides: Partial<ArchifySnapshotMarker> = {},
): string {
  const directory = fs.mkdtempSync(path.join(baseDir, ARCHIFY_SNAPSHOT_DIR_PREFIX));
  writeArchifySnapshotMarker(directory, {
    magic: ARCHIFY_SNAPSHOT_MARKER_MAGIC,
    pid: process.pid,
    createdAtMs: Date.now(),
    ...overrides,
  });
  return directory;
}

function readArchifySnapshotMarker(directory: string): ArchifySnapshotMarker | undefined {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(directory, ARCHIFY_SNAPSHOT_MARKER_FILENAME), "utf8");
  } catch {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as Record<string, unknown>).magic !== ARCHIFY_SNAPSHOT_MARKER_MAGIC ||
    typeof (parsed as Record<string, unknown>).pid !== "number" ||
    typeof (parsed as Record<string, unknown>).createdAtMs !== "number"
  ) {
    return undefined;
  }
  return parsed as ArchifySnapshotMarker;
}

/**
 * True when `pid` still names a live process (protection des processus
 * actifs): `process.kill(pid, 0)` sends no signal, it only probes. `ESRCH`
 * means no process has that pid anymore, so the marker's owner is
 * conclusively gone and the directory is an orphan. Any other outcome
 * (success, or `EPERM` for a pid that now belongs to a different user,
 * which can happen after pid reuse) is treated as "still alive" — refusing
 * to remove is the safe direction when this check cannot tell for certain.
 */
function isArchifySnapshotOwnerProcessAlive(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/**
 * True when `stat` is not owned by this process's own user. Skipped on
 * platforms without a uid concept (`process.getuid` is undefined on
 * Windows): there this check cannot run, and the marker/liveness checks are
 * the only guards left — see "Not covered" in doc/archify-trusted-root.md.
 */
function isUnverifiableOwnership(stat: fs.Stats): boolean {
  if (typeof process.getuid !== "function") return false;
  try {
    return stat.uid !== process.getuid();
  } catch {
    return true;
  }
}

/**
 * Removes a snapshot directory resiliently (F6): retries via `fs.rmSync`'s
 * own backoff, then restores permissions and retries once more. Never
 * throws — a cleanup failure is reported through `onFailure` instead of
 * propagating, so it can never replace the original result or error the
 * caller is returning. A directory that still cannot be removed is left for
 * the next `purgeOrphanArchifySnapshotsAtStartup` pass.
 */
export function cleanupArchifySnapshotDirectory(
  directory: string,
  onFailure: (error: unknown) => void = () => {},
): ArchifySnapshotCleanupResult {
  try {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    return { removed: true };
  } catch (firstError) {
    restorePermissionsRecursively(directory);
    try {
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      return { removed: true };
    } catch (secondError) {
      onFailure(secondError ?? firstError);
      return { removed: false };
    }
  }
}

// --- F2: startup orphan purge and shutdown/crash purge -------------------

const activeSnapshotDirectories = new Set<string>();
let exitHookRegistered = false;

function registerArchifySnapshotExitHook(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  // Node only runs strictly synchronous work from an "exit" listener, which
  // is exactly what lets this run even for a bare `process.exit()` call made
  // while a snapshot's consumer is still in flight (the review's P5
  // fixture): `fs.rmSync` is synchronous, so it completes before the process
  // actually terminates.
  process.on("exit", () => {
    for (const directory of activeSnapshotDirectories) {
      try {
        fs.rmSync(directory, { recursive: true, force: true });
      } catch {
        // Nothing more can run from this handler; best effort only.
      }
    }
  });
}

/** Call once a snapshot directory is created, before any caller can use it. */
export function trackArchifySnapshotDirectory(directory: string): void {
  registerArchifySnapshotExitHook();
  activeSnapshotDirectories.add(directory);
}

/** Call once a snapshot directory's normal cleanup has run (success or not). */
export function untrackArchifySnapshotDirectory(directory: string): void {
  activeSnapshotDirectories.delete(directory);
}

/** Test-only visibility into the in-flight registry. */
export function getActiveArchifySnapshotDirectoriesForTests(): string[] {
  return [...activeSnapshotDirectories];
}

/** Test-only: drop the registry and the ability to re-register the exit hook's effects. */
export function resetArchifySnapshotTrackingForTests(): void {
  activeSnapshotDirectories.clear();
}

/**
 * Removes every `archify-snapshot-*` directory already present under
 * `baseDir` that this module can prove it created. Intended to run once,
 * early at process startup, before any snapshot is created: at that point
 * nothing in this process can still be legitimately using one, so every
 * directory that passes all three checks below is an orphan left behind by
 * a previous process that crashed or was killed before its own cleanup (or
 * exit hook) ran.
 *
 * The prefix match alone is never sufficient proof (MON-1507): the base
 * directory is shared disk space, and the directory name is public,
 * guessable shape. Before removing anything this requires, in order:
 * 1. Ownership — the directory belongs to this process's own user
 *    (`isUnverifiableOwnership`, skipped where no uid concept exists).
 * 2. A valid origin marker — written only by `createArchifySnapshotDirectory`
 *    (`readArchifySnapshotMarker`); missing or unparsable means "not ours",
 *    never "assume ours and remove".
 * 3. The marker's owning process is actually gone
 *    (`isArchifySnapshotOwnerProcessAlive`) — protection des processus
 *    actifs: a directory whose creating process is still running (on this
 *    host, or reusing a still-live pid) is left alone even though it
 *    matches the prefix and carries a valid marker.
 *
 * Any directory that fails one of these checks is left in place and logged,
 * never force-removed: refusing to act is the safe default here, not an
 * error. Never throws; each removal failure is reported via `log` and
 * otherwise ignored, mirroring `cleanupArchifySnapshotDirectory`.
 */
export function purgeOrphanArchifySnapshotsAtStartup(
  baseDir: string = resolveArchifySnapshotBaseDir(),
  log: (message: string, detail?: unknown) => void = () => {},
): { scanned: number; removed: number } {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch (err) {
    log(`Archify snapshot startup purge: could not list ${baseDir}`, err);
    return { scanned: 0, removed: 0 };
  }
  let scanned = 0;
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(ARCHIFY_SNAPSHOT_DIR_PREFIX)) continue;
    scanned += 1;
    const target = path.join(baseDir, entry.name);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(target);
    } catch (err) {
      log(`Archify snapshot startup purge: could not stat ${target}`, err);
      continue;
    }
    if (isUnverifiableOwnership(stat)) {
      log(`Archify snapshot startup purge: refusing to remove ${target}: not owned by this process's user`);
      continue;
    }
    const marker = readArchifySnapshotMarker(target);
    if (!marker) {
      log(`Archify snapshot startup purge: refusing to remove ${target}: missing or invalid origin marker`);
      continue;
    }
    if (isArchifySnapshotOwnerProcessAlive(marker.pid)) {
      log(`Archify snapshot startup purge: leaving ${target} alone: owning process ${marker.pid} is still alive`);
      continue;
    }
    const result = cleanupArchifySnapshotDirectory(target, (err) =>
      log(`Archify snapshot startup purge: failed to remove orphan ${target}`, err),
    );
    if (result.removed) removed += 1;
  }
  return { scanned, removed };
}

// --- F3: global and per-company concurrency limits ------------------------

function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function maxConcurrentGlobal(): number {
  return positiveIntEnv(ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL_ENV, DEFAULT_MAX_CONCURRENT_GLOBAL);
}

function maxConcurrentPerCompany(): number {
  return positiveIntEnv(ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV, DEFAULT_MAX_CONCURRENT_PER_COMPANY);
}

export class ArchifySnapshotConcurrencyLimitError extends Error {
  constructor(
    public readonly scope: "global" | "company",
    public readonly limit: number,
  ) {
    super(`archify_snapshot_concurrency_limit_exceeded_${scope}`);
  }
}

let globalActiveCount = 0;
const perCompanyActiveCount = new Map<string, number>();

export interface ArchifySnapshotSlot {
  release: () => void;
}

/**
 * Reserve one of the global and one of `companyId`'s concurrency slots
 * before any snapshot directory is created. Throws
 * `ArchifySnapshotConcurrencyLimitError` synchronously, before any
 * filesystem work happens, when either limit is already at capacity —
 * callers are refused, never silently queued. `release()` is idempotent and
 * must run exactly once the snapshot is fully done (success or failure).
 */
export function acquireArchifySnapshotSlot(companyId: string): ArchifySnapshotSlot {
  const globalLimit = maxConcurrentGlobal();
  if (globalActiveCount >= globalLimit) {
    throw new ArchifySnapshotConcurrencyLimitError("global", globalLimit);
  }
  const companyLimit = maxConcurrentPerCompany();
  const companyCount = perCompanyActiveCount.get(companyId) ?? 0;
  if (companyCount >= companyLimit) {
    throw new ArchifySnapshotConcurrencyLimitError("company", companyLimit);
  }
  globalActiveCount += 1;
  perCompanyActiveCount.set(companyId, companyCount + 1);
  let released = false;
  return {
    release: () => {
      if (released) return;
      released = true;
      globalActiveCount = Math.max(0, globalActiveCount - 1);
      const next = (perCompanyActiveCount.get(companyId) ?? 1) - 1;
      if (next <= 0) perCompanyActiveCount.delete(companyId);
      else perCompanyActiveCount.set(companyId, next);
    },
  };
}

/** Test-only: visibility into current occupancy. */
export function getArchifySnapshotConcurrencyForTests(): { global: number; perCompany: Map<string, number> } {
  return { global: globalActiveCount, perCompany: new Map(perCompanyActiveCount) };
}

/** Test-only: force counters back to zero between tests. */
export function resetArchifySnapshotConcurrencyForTests(): void {
  globalActiveCount = 0;
  perCompanyActiveCount.clear();
}
