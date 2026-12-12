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

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { drainActiveArchifyExecutorRuns, killAllActiveArchifyExecutorCgroupsBestEffortSync } from "./archify-executor.js";
import { getArchifyProcessIsolationBoundary } from "./archify-trusted-root.js";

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

/**
 * The marker file's shape and the `archify-snapshot-` prefix are both
 * public: anyone who can write into the base directory as this process's
 * own user can read `archify-snapshot-store.ts` and copy either one
 * verbatim onto a directory they control (MON-1509). A marker alone is
 * therefore never proof of origin by itself. `createArchifySnapshotDirectory`
 * additionally records a per-directory random token in this private ledger
 * file, written only by this module, and the startup purge requires the
 * marker found *inside* the candidate directory to match the ledger entry
 * recorded *outside* it, under this exact name, before it will ever treat
 * the directory as its own. Forging the marker alone (this module's public
 * JSON shape) is not enough; the matching ledger entry is never derivable
 * from anything visible inside the snapshot directory itself.
 */
const ARCHIFY_SNAPSHOT_LEDGER_FILENAME = ".archify-snapshot-ledger.json";

/**
 * MON-1521: the marker/ledger pair from MON-1509 still rests on filesystem
 * state (the marker inside the candidate directory, the ledger entry beside
 * `baseDir`) that a process sharing this module's own uid can write just as
 * freely as this module itself can -- a synthetic fixture confirms a
 * same-uid attacker that forges *both* files together defeats the ledger
 * check exactly like it previously defeated the marker-only check (red
 * before this guard: "purges unrelated same-uid data when both marker and
 * private ledger are forged"). No scheme built from files this process can
 * read and write proves anything about who else can also read and write
 * them; only a deployment-asserted boundary genuinely outside a same-uid
 * attacker's reach can (mirrors archify-trusted-root.ts's MON-1497 fix for
 * the identical problem one layer up). So both snapshot creation and the
 * startup purge now fail closed -- refuse entirely, nothing created, nothing
 * removed -- unless the deployment explicitly attests
 * PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY via
 * `getArchifyProcessIsolationBoundary`. Default (unset, the common case):
 * fail closed on both. Attested: the same-uid adversary this module cannot
 * otherwise rule out is assumed not to exist by the deployment's own
 * declaration, exactly as archify-trusted-root.ts already assumes for its
 * own marker-free root pinning.
 */
export class ArchifySnapshotProcessIsolationError extends Error {
  constructor() {
    super("archify_snapshot_process_isolation_not_attested");
  }
}

/**
 * Throws `ArchifySnapshotProcessIsolationError` unless the deployment has
 * attested a real inter-process isolation boundary. Call this before any
 * filesystem write a same-uid attacker could otherwise forge: snapshot
 * creation (so no directory, marker or ledger entry is ever written without
 * attestation) and the startup purge (so nothing already on disk is ever
 * trusted as this module's own without it either).
 */
function requireArchifyProcessIsolationBoundary(): void {
  if (getArchifyProcessIsolationBoundary() === null) {
    throw new ArchifySnapshotProcessIsolationError();
  }
}

const DEFAULT_MAX_CONCURRENT_GLOBAL = 4;
const DEFAULT_MAX_CONCURRENT_PER_COMPANY = 2;

/**
 * Default base directory private to this module (MON-1509): a dedicated,
 * owner-restricted (0700) subdirectory under `os.tmpdir()`, created on
 * first use, instead of handing snapshot directories straight to the fully
 * shared, world-writable `os.tmpdir()` itself. This does not defend against
 * a process sharing this one's own uid (no filesystem permission can), but
 * it keeps every *other* local user off this module's base directory
 * entirely, which the shared tmpdir convention (mode 1777) does not. Falls
 * back to the raw `os.tmpdir()` if the dedicated subdirectory cannot be
 * created or verified safe (never a hard failure at this stage).
 */
function ensurePrivateSnapshotBaseDir(): string {
  const sharedFallback = os.tmpdir();
  const target = path.join(sharedFallback, "archify-snapshots");
  try {
    fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  } catch {
    return sharedFallback;
  }
  try {
    const stat = fs.lstatSync(target);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return sharedFallback;
    if (typeof process.getuid === "function" && stat.uid !== process.getuid()) return sharedFallback;
    fs.chmodSync(target, 0o700);
  } catch {
    return sharedFallback;
  }
  return target;
}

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
  const fallback = ensurePrivateSnapshotBaseDir();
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
  // `target` itself is only ever the snapshot directory or a descendant
  // reached by this function's own recursion from entries readdir already
  // typed as directories (never a symlink target), so chmod-ing it directly
  // is safe.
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
    // A symlink is never chmod'd or descended into here (MON-1509): `chmod`
    // follows symlinks (Node has no portable `lchmod`), so chmod-ing a
    // symlink a consumer left inside the snapshot would widen permissions
    // on whatever foreign path it points at instead of anything this
    // module owns. Leaving the link itself untouched does not block the
    // directory's own removal: `fs.rmSync` unlinks a symlink entry without
    // following it.
    if (entry.isSymbolicLink()) continue;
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
  token: string;
}

interface ArchifySnapshotLedgerEntry {
  pid: number;
  token: string;
}

function archifySnapshotLedgerPath(baseDir: string): string {
  return path.join(baseDir, ARCHIFY_SNAPSHOT_LEDGER_FILENAME);
}

function readArchifySnapshotLedger(baseDir: string): Record<string, ArchifySnapshotLedgerEntry> {
  let raw: string;
  try {
    raw = fs.readFileSync(archifySnapshotLedgerPath(baseDir), "utf8");
  } catch {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    return parsed as Record<string, ArchifySnapshotLedgerEntry>;
  } catch {
    return {};
  }
}

/**
 * Overwrites the ledger file atomically (write to a process-unique temp
 * name, then `rename` over the real path) so a reader never observes a
 * half-written file. This does not make concurrent writers from two
 * processes sharing one base directory race-free (last writer wins, same
 * documented limit as the rest of this module's shared-base-directory
 * assumptions) — only readers are protected from a torn read.
 */
function writeArchifySnapshotLedger(baseDir: string, ledger: Record<string, ArchifySnapshotLedgerEntry>): void {
  const target = archifySnapshotLedgerPath(baseDir);
  const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(ledger), { mode: 0o600 });
  fs.renameSync(tmp, target);
}

/** Call once, right after a snapshot directory's marker is written. */
function recordArchifySnapshotLedgerEntry(baseDir: string, name: string, entry: ArchifySnapshotLedgerEntry): void {
  const ledger = readArchifySnapshotLedger(baseDir);
  ledger[name] = entry;
  writeArchifySnapshotLedger(baseDir, ledger);
}

/** Call once a snapshot directory has actually been removed. Best-effort: never throws. */
function removeArchifySnapshotLedgerEntry(baseDir: string, name: string): void {
  try {
    const ledger = readArchifySnapshotLedger(baseDir);
    if (!(name in ledger)) return;
    delete ledger[name];
    writeArchifySnapshotLedger(baseDir, ledger);
  } catch {
    // Best effort: a stale ledger entry only ever makes a future purge more
    // conservative (it still requires the directory to exist with a
    // matching marker), never less.
  }
}

function writeArchifySnapshotMarker(directory: string, marker: ArchifySnapshotMarker): void {
  fs.writeFileSync(path.join(directory, ARCHIFY_SNAPSHOT_MARKER_FILENAME), JSON.stringify(marker), {
    mode: 0o600,
  });
}

/**
 * Creates a new Archify snapshot directory under `baseDir` via `mkdtemp`
 * (unpredictable, collision-free name), stamps it with the origin marker,
 * and records a matching entry in the private ledger alongside `baseDir`
 * (MON-1509). The startup purge treats a directory as this module's own
 * only when both agree — see the comment on `ARCHIFY_SNAPSHOT_LEDGER_FILENAME`
 * for why the marker alone is not enough. This is the only supported way to
 * create a directory the purge is allowed to delete later; `withArchifySnapshot`
 * must go through this function rather than calling `fs.mkdtempSync` itself.
 */
export function createArchifySnapshotDirectory(baseDir: string): string {
  const directory = fs.mkdtempSync(path.join(baseDir, ARCHIFY_SNAPSHOT_DIR_PREFIX));
  const token = crypto.randomBytes(32).toString("hex");
  const marker: ArchifySnapshotMarker = { magic: ARCHIFY_SNAPSHOT_MARKER_MAGIC, pid: process.pid, createdAtMs: Date.now(), token };
  writeArchifySnapshotMarker(directory, marker);
  recordArchifySnapshotLedgerEntry(baseDir, path.basename(directory), { pid: marker.pid, token });
  return directory;
}

/**
 * Test-only: create a snapshot directory stamped with an overridden marker
 * (e.g. a `pid` guaranteed to no longer be running), to simulate a snapshot
 * left behind by a different, already-dead or still-live process without
 * actually spawning one for every fixture. Still records a matching ledger
 * entry, exactly like `createArchifySnapshotDirectory`, so fixtures built
 * from this helper exercise a *legitimate* snapshot's lifecycle; a fixture
 * that needs to simulate a forged/copied marker must write its own
 * directory and marker file directly, bypassing this module entirely, the
 * way an actual forgery attempt would.
 */
export function createArchifySnapshotDirectoryForTests(
  baseDir: string,
  overrides: Partial<ArchifySnapshotMarker> = {},
): string {
  const directory = fs.mkdtempSync(path.join(baseDir, ARCHIFY_SNAPSHOT_DIR_PREFIX));
  const marker: ArchifySnapshotMarker = {
    magic: ARCHIFY_SNAPSHOT_MARKER_MAGIC,
    pid: process.pid,
    createdAtMs: Date.now(),
    token: crypto.randomBytes(32).toString("hex"),
    ...overrides,
  };
  writeArchifySnapshotMarker(directory, marker);
  recordArchifySnapshotLedgerEntry(baseDir, path.basename(directory), { pid: marker.pid, token: marker.token });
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
    typeof (parsed as Record<string, unknown>).createdAtMs !== "number" ||
    typeof (parsed as Record<string, unknown>).token !== "string" ||
    (parsed as Record<string, unknown>).token === ""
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
  const pruneLedger = (): void => removeArchifySnapshotLedgerEntry(path.dirname(directory), path.basename(directory));
  try {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    pruneLedger();
    return { removed: true };
  } catch (firstError) {
    restorePermissionsRecursively(directory);
    try {
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      pruneLedger();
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
    // MON-1582: a bare process.exit() (or a real crash) reaching this
    // listener must not just assume every descendant an archify-executor
    // run may have spawned into one of these directories' workspace is
    // already dead. "exit" only runs strictly synchronous code, so a real
    // confirm-then-wait (killCgroupAndWait) is not available here — but a
    // synchronous, best-effort cgroup.kill write is, and is strictly
    // better than silently deleting data out from under a descendant
    // without ever trying to stop it first.
    killAllActiveArchifyExecutorCgroupsBestEffortSync();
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
 * Graceful-shutdown counterpart to the exit hook above (MON-1560): "exit"
 * only runs strictly synchronous code, so it can never confirm that an
 * archify-executor run's cgroup is actually empty before purging the
 * snapshot directory that run's workspace might still be — the exact race
 * this module exists to close for F2 is still open for an *orderly*
 * shutdown, where an async wait is available. Call this early in the
 * server's ordered shutdown sequence, before the process ever reaches
 * "exit": it waits (bounded by timeoutMs) for every currently in-flight
 * archify-executor run to confirm its cgroup empty before removing any
 * tracked snapshot directory, so no directory a live sandboxed descendant
 * might still be reading or writing is deleted out from under it.
 *
 * A run that cannot be confirmed stopped within the budget is NOT purged
 * here (MON-1582): purging on an unproven assumption of death is exactly
 * the race this closes, so every tracked directory is left in place and
 * still tracked for a later graceful-shutdown retry or the next startup's
 * `purgeOrphanArchifySnapshotsAtStartup` pass to settle once it can
 * actually confirm the owning process is gone. `onUnconfirmed` is told
 * exactly which directories were affected, so that deferral is visible to
 * the caller instead of happening silently.
 *
 * `drainActiveRuns` defaults to archify-executor.ts's own
 * `drainActiveArchifyExecutorRuns`; a caller may inject a different one
 * (tests do, to exercise the unconfirmed branch without a real cgroup).
 */
export async function drainArchifySnapshotsGracefully(
  options: {
    timeoutMs?: number;
    onUnconfirmed?: (directories: readonly string[]) => void;
    drainActiveRuns?: (timeoutMs: number) => Promise<boolean>;
  } = {},
): Promise<{ allConfirmedStopped: boolean }> {
  const drain = options.drainActiveRuns ?? drainActiveArchifyExecutorRuns;
  const allConfirmedStopped = await drain(options.timeoutMs ?? 5_000);
  if (!allConfirmedStopped) {
    options.onUnconfirmed?.([...activeSnapshotDirectories]);
    // MON-1582: a drain that cannot confirm every in-flight cgroup empty
    // means some directory still tracked here might be read or written by
    // a live descendant. Purging anyway — the previous behavior — was
    // exactly the race this ticket exists to close: conserve every
    // tracked snapshot directory instead, leaving it tracked (not
    // untracked, not removed) for a later graceful-shutdown retry or the
    // next startup's purgeOrphanArchifySnapshotsAtStartup pass to settle
    // once it can actually confirm the owning process is gone.
    return { allConfirmedStopped };
  }
  for (const directory of [...activeSnapshotDirectories]) {
    cleanupArchifySnapshotDirectory(directory);
    untrackArchifySnapshotDirectory(directory);
  }
  return { allConfirmedStopped };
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
 * guessable shape. Before removing anything, this first requires a
 * deployment-attested process isolation boundary (MON-1521; see
 * `requireArchifyProcessIsolationBoundary` above) -- without it, the whole
 * pass refuses before even listing `baseDir`, since nothing below can then
 * distinguish this module's own marker/ledger writes from a same-uid
 * attacker's forged copies of both. Attested, it additionally requires, in
 * order:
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
  if (getArchifyProcessIsolationBoundary() === null) {
    log(
      "Archify snapshot startup purge: refusing to scan or remove anything: no real inter-process isolation " +
        "boundary is attested via PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY. Without it, nothing distinguishes " +
        "this module's own marker and private ledger from a same-uid process's forged copies of both (MON-1521).",
    );
    return { scanned: 0, removed: 0 };
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch (err) {
    log(`Archify snapshot startup purge: could not list ${baseDir}`, err);
    return { scanned: 0, removed: 0 };
  }
  // Read once per pass, not once per candidate: every candidate in this
  // pass is checked against the same on-disk snapshot of the ledger.
  const ledger = readArchifySnapshotLedger(baseDir);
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
    // MON-1509: the marker's shape and the prefix are both public — copying
    // either onto a directory this module never created is exactly how the
    // "unrelated same-uid data with a copied marker" fixture is built. The
    // ledger entry recorded alongside the marker's own creation is the part
    // that cannot be reconstructed from anything visible inside the
    // snapshot directory, so it is required to match before anything here
    // is trusted as this module's own.
    const ledgerEntry = ledger[entry.name];
    if (!ledgerEntry || ledgerEntry.token !== marker.token || ledgerEntry.pid !== marker.pid) {
      log(
        `Archify snapshot startup purge: refusing to remove ${target}: marker does not match the private ledger ` +
          `(copied or forged marker, or a ledger this process cannot verify)`,
      );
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
  requireArchifyProcessIsolationBoundary();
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
