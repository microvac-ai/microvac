// Cgroup v2 sandboxing primitives shared by every Microvac isolated executor
// (MON-1761, extracted from archify-executor.ts's MON-1538/MON-1540/MON-1597
// work). Network isolation — and anything else that distinguishes one
// caller's guarantee from another's: bwrap flags, an egress nft allowlist,
// … — stays owned by each calling executor (`archify-executor.ts` today, a
// future `floorplan-executor.ts` per ADR 0034), never by this module; see
// `rules/module-boundaries.mdc`. This module only knows how to:
// - resolve this process's own delegatable cgroup v2 base dir, and
//   self-relocate it out of the way when cgroup v2's "no internal process"
//   rule would otherwise refuse to delegate further (MON-1597);
// - acquire and activate a resource-limited child cgroup with the requested
//   controllers;
// - move an about-to-be-sandboxed process into that child cgroup before it
//   ever execs anything, closing the fork-before-attach race a caller like
//   bubblewrap would otherwise open (MON-1540);
// - wait for, and force, every descendant in a cgroup to actually stop
//   (`cgroup.kill` + polling `cgroup.procs`) — the one confirmation every
//   caller needs before deleting data tied to a run;
// - read cpu.stat/io.stat counters for best-effort monitoring.
//
// Every failure here is a fail-closed signal to the caller (`null`/`false`),
// never an exception to propagate: callers decide what a failed guarantee
// means for their own refusal contract (see archify-executor.ts's
// ArchifyExecutorRefusalReason).

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const CGROUP_ROOT = "/sys/fs/cgroup";

export interface AcquiredCgroup {
  dir: string;
  controllers: readonly string[];
}

/** Names a caller supplies so two sandboxing callers sharing one host process never collide on cgroup directory names. */
export interface CgroupSandboxNames {
  /** Prefix for each uniquely named child cgroup this caller acquires (e.g. "archify-exec-"). */
  namePrefix: string;
  /** Name of the dedicated child cgroup this process parks its own PIDs into before delegating further (e.g. "archify-executor-self"). Self-relocation runs once per process regardless of which caller triggers it first. */
  selfParkingDirName: string;
}

function ownCgroupPath(): string | null {
  let raw: string;
  try {
    raw = fs.readFileSync("/proc/self/cgroup", "utf8");
  } catch {
    return null;
  }
  // cgroup v2 is the single "0::<path>" line; a hybrid host with any other
  // (non-zero-numbered) line present cannot be trusted to delegate purely
  // via v2, so this is treated as cgroup v2 unavailable rather than
  // guessing which hierarchy actually controls resources.
  const lines = raw.trim().split("\n").filter(Boolean);
  if (lines.length !== 1) return null;
  const match = /^0::(.+)$/.exec(lines[0]);
  return match ? match[1] : null;
}

// Cached after the first resolution. This must NOT be recomputed from
// /proc/self/cgroup on every call: ensureSelfRelocatedOutOfCgroup moves this
// process into a child of the original base dir, so a naive re-read after
// relocation would resolve to that child instead of the delegatable parent,
// and every later acquireChildCgroup call would then try to relocate (and
// delegate) again one level deeper — failing, because the still-nested
// self-park directory was never given its own subtree_control write beyond
// what it needed for itself.
let cachedCgroupBaseDir: string | null | undefined;

/**
 * Resolves this process's own delegatable cgroup v2 base directory, caching
 * the result for the lifetime of the process (see
 * resetCgroupSandboxSelfRelocationForTests). `overrideBaseDir`, when given —
 * an operator env var owned by the calling executor (e.g.
 * PAPERCLIP_ARCHIFY_EXECUTOR_CGROUP_BASE) — bypasses /proc/self/cgroup
 * auto-detection entirely, for a host where it is not reliable. The caller
 * resolves and trims its own env var; this function only decides whether an
 * already-resolved override is usable (must be absolute).
 */
export function resolveCgroupBaseDir(overrideBaseDir?: string | null): string | null {
  if (cachedCgroupBaseDir !== undefined) return cachedCgroupBaseDir;
  const override = overrideBaseDir?.trim();
  if (override) {
    cachedCgroupBaseDir = path.isAbsolute(override) ? override : null;
    return cachedCgroupBaseDir;
  }
  const own = ownCgroupPath();
  cachedCgroupBaseDir = own ? path.join(CGROUP_ROOT, own) : null;
  return cachedCgroupBaseDir;
}

let selfRelocationAttempted = false;

/** Test-only: forces the next acquireChildCgroup call to retry self-relocation and base-dir resolution (see ensureSelfRelocatedOutOfCgroup / resolveCgroupBaseDir). */
export function resetCgroupSandboxSelfRelocationForTests(): void {
  selfRelocationAttempted = false;
  cachedCgroupBaseDir = undefined;
}

/**
 * cgroup v2's "no internal process" constraint refuses to enable
 * `cgroup.subtree_control` on a cgroup that directly holds any process in
 * its own `cgroup.procs`. Under systemd `Delegate=yes`, that cgroup
 * normally holds only this server's own process, so moving just
 * `process.pid` out used to be enough.
 *
 * A plain Docker container does not give each service its own cgroup the
 * way a systemd unit does: every process started in the container (PID 1,
 * every process it forks, every helper the image runs) lands directly in
 * the same single delegated cgroup (`0::/`). Observed in CI (MON-1597): a
 * boot-smoke run with nothing unusual running still had ~25 PIDs sitting
 * in that one cgroup's `cgroup.procs`. Relocating only this process left
 * every sibling behind, so the parent cgroup was never actually emptied
 * and `subtree_control` kept refusing with `cgroup_delegation_unavailable`
 * — not a permission problem (ownership was already correct), a
 * process-placement one.
 *
 * The fix generalizes the systemd idiom: move *every* PID currently listed
 * in `baseDir`'s `cgroup.procs` into one dedicated child cgroup
 * (`selfParkingDirName`), not only this process's own. All of those
 * processes belong to this same container (this module never touches a
 * cgroup outside its own delegated subtree), so relocating them is safe —
 * cgroup migration only changes accounting/placement, it does not signal,
 * pause, or otherwise disturb the moved process. Run once per process
 * (idempotent from this process's point of view); every later
 * `acquireChildCgroup` call operates on the now-relocatable base. A process
 * that exits between the read and the write is simply absent from
 * `cgroup.procs` by the next read and is not an error; any other write
 * failure (no permission, a PID that never existed) is swallowed per-PID so
 * the rest can still be moved. If the base directory ends up non-empty
 * regardless, relocation is left incomplete and every caller fails closed
 * exactly as it would without this workaround.
 */
export function ensureSelfRelocatedOutOfCgroup(baseDir: string, selfParkingDirName: string): void {
  if (selfRelocationAttempted) return;
  selfRelocationAttempted = true;
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(baseDir, "cgroup.procs"), "utf8");
  } catch {
    return;
  }
  const pids = raw.split(/\s+/).filter(Boolean);
  if (pids.length === 0) return; // Already empty; nothing to relocate.
  const parkingDir = path.join(baseDir, selfParkingDirName);
  try {
    fs.mkdirSync(parkingDir, { recursive: true });
  } catch {
    // Left for the fail-closed path below: acquireChildCgroup will simply
    // find subtree_control still refused and report that back to the caller.
    return;
  }
  const parkingProcs = path.join(parkingDir, "cgroup.procs");
  for (const pid of pids) {
    try {
      fs.writeFileSync(parkingProcs, pid);
    } catch {
      // A single PID's move can fail (it already exited, it is the parking
      // cgroup's kernel-assigned writer restriction, etc.) without blocking
      // the rest; tryEnableSubtreeControllers below is the real gate.
    }
  }
}

export function readControllers(cgroupDir: string): Set<string> {
  try {
    const raw = fs.readFileSync(path.join(cgroupDir, "cgroup.controllers"), "utf8");
    return new Set(raw.trim().split(/\s+/).filter(Boolean));
  } catch {
    return new Set();
  }
}

/**
 * Enables the controllers a caller needs for *children* of `cgroupDir` by
 * writing them to `cgroup.subtree_control`. Only controllers already listed
 * in `cgroupDir`'s own `cgroup.controllers` (i.e. already delegated to this
 * process by its parent) can be enabled this way; anything else, or any
 * write failure (no delegation, or the "no internal processes" rule
 * refusing a cgroup that already holds processes directly), means this
 * process cannot create a resource-limited child cgroup here.
 */
export function tryEnableSubtreeControllers(cgroupDir: string, controllers: readonly string[]): boolean {
  const available = readControllers(cgroupDir);
  if (!controllers.every((controller) => available.has(controller))) return false;
  try {
    fs.writeFileSync(path.join(cgroupDir, "cgroup.subtree_control"), controllers.map((c) => `+${c}`).join(" "));
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates a fresh, uniquely named child cgroup under `baseDir` with the
 * requested controllers enabled, or returns null. Never throws: every
 * failure here is a fail-closed signal to the caller, not an exception to
 * propagate, so one availability probe and a real acquisition can share
 * this exact logic.
 */
export function acquireChildCgroup(baseDir: string, controllers: readonly string[], names: CgroupSandboxNames): AcquiredCgroup | null {
  ensureSelfRelocatedOutOfCgroup(baseDir, names.selfParkingDirName);
  if (!tryEnableSubtreeControllers(baseDir, controllers)) return null;
  const name = `${names.namePrefix}${crypto.randomBytes(8).toString("hex")}`;
  const dir = path.join(baseDir, name);
  try {
    fs.mkdirSync(dir);
  } catch {
    return null;
  }
  const actual = readControllers(dir);
  if (!controllers.every((controller) => actual.has(controller))) {
    try {
      fs.rmdirSync(dir);
    } catch {
      // Best effort; nothing more to do if this fails too.
    }
    return null;
  }
  return { dir, controllers };
}

export function removeCgroupDirectory(cgroupDir: string): void {
  try {
    fs.rmdirSync(cgroupDir);
  } catch {
    // Left for an operator/future purge pass; never thrown from here.
  }
}

/** Polls cgroup.procs until empty or `timeoutMs` elapses. Returns true only once genuinely empty. */
export async function waitForCgroupEmpty(cgroupDir: string, timeoutMs: number, pollMs = 25): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let raw: string | null = null;
    try {
      raw = fs.readFileSync(path.join(cgroupDir, "cgroup.procs"), "utf8");
    } catch (err) {
      // Only "the cgroup directory itself is gone" (ENOENT) means there is
      // genuinely nothing left to wait for. Any other read failure (EACCES,
      // EISDIR, EIO, ...) means the cgroup may still hold live descendants
      // that this call simply could not observe — treating that as
      // "confirmed empty" would be the opposite of fail-closed (MON-1540).
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return true;
    }
    if (raw !== null && raw.trim() === "") return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

/**
 * Kills every process in the cgroup, recursively, in one atomic kernel
 * operation, then waits for it to actually empty. Returns whether that
 * emptiness was actually confirmed within the timeout: a caller that needs
 * to know "is every descendant really gone" (e.g. before deleting data)
 * must check this, not just that this function resolved. A failed
 * `cgroup.kill` write (older kernel without it, cgroup already gone, a
 * permission problem, ...) is deliberately NOT fatal here by itself: the
 * write is only ever a best-effort trigger, and `waitForCgroupEmpty` below
 * is the one real confirmation this module relies on either way.
 */
export async function killCgroupAndWait(cgroupDir: string, confirmTimeoutMs = 5_000): Promise<boolean> {
  try {
    fs.writeFileSync(path.join(cgroupDir, "cgroup.kill"), "1");
  } catch {
    // The cgroup may already be empty/removed, or cgroup.kill may be
    // unavailable on an older kernel; either way, waitForCgroupEmpty below
    // is the real confirmation, not this write's success.
  }
  return waitForCgroupEmpty(cgroupDir, confirmTimeoutMs);
}

export function readCgroupCpuUsageUsec(cgroupDir: string): number | null {
  try {
    const raw = fs.readFileSync(path.join(cgroupDir, "cpu.stat"), "utf8");
    const match = /^usage_usec (\d+)$/m.exec(raw);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

/** Reads `io.stat`'s `wbytes` field for one device, or null on an io.stat read failure (no line for this device is zero bytes written so far, not a failure). */
export function readCgroupIoWriteBytes(cgroupDir: string, major: number, minor: number): number | null {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(cgroupDir, "io.stat"), "utf8");
  } catch {
    return null;
  }
  // Parse each io.stat line ("<major>:<minor> rbytes=... wbytes=... ...") by
  // splitting on whitespace instead of building a RegExp from major/minor,
  // which a static analyzer otherwise flags as a non-literal regexp (even
  // though both operands are already-validated numbers from mountinfo, not
  // attacker input).
  const deviceKey = `${major}:${minor}`;
  for (const line of raw.split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields[0] !== deviceKey) continue;
    for (const field of fields.slice(1)) {
      const [key, value] = field.split("=");
      if (key === "wbytes") return Number(value);
    }
    return 0;
  }
  return 0;
}

/** Builds the minimal env object to hand a sandboxed child: only `allowedKeys` are forwarded from this process's own env, plus any `defaults` for a key the environment did not set. Deliberately minimal so no caller secret can leak through it. */
export function minimalEnv(allowedKeys: readonly string[], defaults: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of allowedKeys) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  for (const [key, value] of Object.entries(defaults)) {
    if (!env[key]) env[key] = value;
  }
  return env;
}

/**
 * Spawns `command`/`args` moved into its cgroup *before* it ever runs
 * (MON-1540): the actual child process is a tiny POSIX shell whose first
 * and only action before `exec` is writing its own pid to
 * `cgroupProcsPath`. Nothing forks inside that shell before the write
 * lands, and `exec` replaces the process image in place (same pid, same
 * cgroup membership), so there is no window during which `command` (or
 * anything it later forks) can exist outside the cgroup — closing the
 * fork-before-attach race a caller spawning `command` directly and moving
 * its pid into the cgroup only after `spawn()` returns would otherwise
 * leave open.
 */
export function spawnAttachedToCgroup(
  cgroupProcsPath: string,
  command: string,
  args: string[],
  opts: { shellCommand?: string; env: Record<string, string> },
): ChildProcess {
  const shellCommand = opts.shellCommand?.trim() || "/bin/sh";
  // `$1` is the cgroup.procs path; the remaining positional params (after
  // the shift) are `command` and its own args.
  const selfRelocateAndExec = 'echo $$ > "$1" && shift && exec "$@"';
  return spawn(shellCommand, ["-c", selfRelocateAndExec, "sh", cgroupProcsPath, command, ...args], {
    env: opts.env,
    stdio: "ignore",
  });
}
