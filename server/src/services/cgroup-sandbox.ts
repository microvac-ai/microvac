// Shared cgroup v2 sandbox primitives (MON-1761), extracted out of
// archify-executor.ts so a second isolated executor (floorplan-executor.ts,
// MON-1756) can reuse the same guarantees without duplicating ~1200 lines or
// re-discovering the same bugs (fork-before-attach race MON-1540, the
// swap-disable requirement, the unconfirmed-descendant-stop refusal, …).
//
// What lives here, per docs/microvac/adr/0034-floorplan-egress-isolation.md
// and rules/module-boundaries.mdc: guarantees that do not depend on the
// sandboxed process's network policy at all — acquiring/tearing down a
// delegated cgroup v2 child, enforcing its hard memory/pids/swap/disk-write
// limits, reading back its cpu.stat/io.stat counters, confirming every
// descendant is actually stopped before a caller deletes data tied to the
// run, and building the minimal env a sandboxed child gets. Bubblewrap
// argv construction (which namespaces are shared/unshared, which paths are
// bound) and any network-specific policy (Archify's `--unshare-net`,
// Floorplan's future nft egress allowlist) stay owned by each caller: those
// are the "different enough to document and test independently" guarantees
// module-boundaries.mdc asks for, not primitives to share here.
//
// Every function below mirrors the one archify-executor.ts used to own
// privately; see that file's header comment for the full reasoning behind
// each guarantee (swap-disable, fork-before-attach, unconfirmed-stop
// fail-closed, cpu/io accounting caveats). This module does not change any
// of that behavior, only where it lives.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const CGROUP_ROOT = "/sys/fs/cgroup";

function ownCgroupPath(): string | null {
  let raw: string;
  try {
    raw = fs.readFileSync("/proc/self/cgroup", "utf8");
  } catch {
    return null;
  }
  // cgroup v2 is the single "0::<path>" line; a hybrid host with any other
  // (non-zero-numbered) line present cannot be trusted to delegate purely
  // via v2, so this module treats it as cgroup v2 unavailable rather than
  // guessing which hierarchy actually controls resources.
  const lines = raw.trim().split("\n").filter(Boolean);
  if (lines.length !== 1) return null;
  const match = /^0::(.+)$/.exec(lines[0]);
  return match ? match[1] : null;
}

// Cached per override-env-var-name (or "" for "this process's own cgroup",
// when no caller-specific override is set) after first resolution. Two
// callers (e.g. Archify and Floorplan) may configure distinct delegated
// base directories via distinct env vars; caching only by env-var name,
// not globally, keeps their resolutions independent. This must NOT be
// recomputed from /proc/self/cgroup on every call once relocation has run:
// ensureSelfRelocatedOutOfCgroup moves this process into a child of the
// original base dir, so a naive re-read of /proc/self/cgroup after
// relocation would resolve to that child instead of the delegatable
// parent, and every later acquireChildCgroup call would then try to
// relocate (and delegate) again one level deeper — failing, because the
// still-nested self-park directory was never given its own
// subtree_control write beyond what it needed for itself.
const cachedCgroupBaseDirByEnvVar = new Map<string, string | null>();

/** Test-only: forces the next resolveCgroupBaseDir/acquireChildCgroup call to retry self-relocation and base-dir resolution for every cached env-var key. */
export function resetCgroupSandboxCacheForTests(): void {
  cachedCgroupBaseDirByEnvVar.clear();
  selfRelocationAttemptedBaseDirs.clear();
}

/**
 * Resolves the delegated cgroup v2 directory new child cgroups are created
 * under. `overrideEnvVarName`, when given and set, takes that env var's
 * value verbatim (must be absolute); otherwise this process's own cgroup
 * path (`/proc/self/cgroup`) is used. Each distinct `overrideEnvVarName`
 * (including undefined) is cached independently.
 */
export function resolveCgroupBaseDir(overrideEnvVarName?: string): string | null {
  const cacheKey = overrideEnvVarName ?? "";
  if (cachedCgroupBaseDirByEnvVar.has(cacheKey)) {
    return cachedCgroupBaseDirByEnvVar.get(cacheKey)!;
  }
  const override = overrideEnvVarName ? process.env[overrideEnvVarName]?.trim() : undefined;
  if (override) {
    const resolved = path.isAbsolute(override) ? override : null;
    cachedCgroupBaseDirByEnvVar.set(cacheKey, resolved);
    return resolved;
  }
  const own = ownCgroupPath();
  const resolved = own ? path.join(CGROUP_ROOT, own) : null;
  cachedCgroupBaseDirByEnvVar.set(cacheKey, resolved);
  return resolved;
}

const SELF_PARKING_CGROUP_NAME = "cgroup-sandbox-self";
const selfRelocationAttemptedBaseDirs = new Set<string>();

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
 * in `baseDir`'s `cgroup.procs` into one dedicated child cgroup, not only
 * this process's own. All of those processes belong to this same
 * container (this module never touches a cgroup outside its own delegated
 * subtree), so relocating them is safe — cgroup migration only changes
 * accounting/placement, it does not signal, pause, or otherwise disturb
 * the moved process. Run once per distinct baseDir (idempotent from this
 * process's point of view); every later acquireChildCgroup call for the
 * same baseDir operates on the now-relocatable base. A process that exits
 * between the read and the write is simply absent from `cgroup.procs` by
 * the next read and is not an error; any other write failure (no
 * permission, a PID that never existed) is swallowed per-PID so the rest
 * can still be moved. If the base directory ends up non-empty regardless,
 * relocation is left incomplete and every caller fails closed exactly as
 * it would without this workaround.
 */
export function ensureSelfRelocatedOutOfCgroup(baseDir: string): void {
  if (selfRelocationAttemptedBaseDirs.has(baseDir)) return;
  selfRelocationAttemptedBaseDirs.add(baseDir);
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(baseDir, "cgroup.procs"), "utf8");
  } catch {
    return;
  }
  const pids = raw.split(/\s+/).filter(Boolean);
  if (pids.length === 0) return; // Already empty; nothing to relocate.
  const parkingDir = path.join(baseDir, SELF_PARKING_CGROUP_NAME);
  try {
    fs.mkdirSync(parkingDir, { recursive: true });
  } catch {
    // Left for the fail-closed path below: acquireChildCgroup will simply
    // find subtree_control still refused and report cgroup_delegation_unavailable.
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

function readControllers(cgroupDir: string): Set<string> {
  try {
    const raw = fs.readFileSync(path.join(cgroupDir, "cgroup.controllers"), "utf8");
    return new Set(raw.trim().split(/\s+/).filter(Boolean));
  } catch {
    return new Set();
  }
}

/**
 * Enables the controllers this module needs for *children* of `cgroupDir`
 * by writing them to `cgroup.subtree_control`. Only controllers already
 * listed in `cgroupDir`'s own `cgroup.controllers` (i.e. already delegated
 * to this process by its parent) can be enabled this way; anything else, or
 * any write failure (no delegation, or the "no internal processes" rule
 * refusing a cgroup that already holds processes directly), means this
 * process cannot create a resource-limited child cgroup here.
 */
function tryEnableSubtreeControllers(cgroupDir: string, controllers: readonly string[]): boolean {
  const available = readControllers(cgroupDir);
  if (!controllers.every((controller) => available.has(controller))) return false;
  try {
    fs.writeFileSync(path.join(cgroupDir, "cgroup.subtree_control"), controllers.map((c) => `+${c}`).join(" "));
    return true;
  } catch {
    return false;
  }
}

export interface AcquiredCgroup {
  dir: string;
  controllers: readonly string[];
}

/**
 * Creates a fresh, uniquely named child cgroup under `baseDir` with the
 * requested controllers enabled, or returns null. Never throws: every
 * failure here is a fail-closed signal to the caller, not an exception to
 * propagate, so one availability probe and the real acquisition in a run
 * can share this exact logic. `namePrefix` lets each caller's cgroups be
 * told apart on a host (e.g. "archify-exec-" vs "floorplan-exec-").
 */
export function acquireChildCgroup(baseDir: string, controllers: readonly string[], namePrefix = "cgroup-sandbox-exec-"): AcquiredCgroup | null {
  ensureSelfRelocatedOutOfCgroup(baseDir);
  if (!tryEnableSubtreeControllers(baseDir, controllers)) return null;
  const name = `${namePrefix}${crypto.randomBytes(8).toString("hex")}`;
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

const VIRTUAL_FILESYSTEM_TYPES = new Set(["tmpfs", "ramfs"]);

/**
 * What, if anything, bounds disk writes under workspaceDir's real host path
 * (MON-1640; the caller binds this exact host directory into its sandbox
 * writable — not a copy — so writes land on whatever device actually backs
 * it):
 * - `memory_bounded`: workspaceDir is on tmpfs/ramfs. Writes are RAM,
 *   already hard-capped by memory.max; no separate bound is needed or
 *   attempted (there is no block device to throttle).
 * - `block_device`: a real block-backed filesystem. major/minor identify it
 *   for io.max (see writeCgroupLimits).
 * - `unresolvable`: workspaceDir does not exist yet, its mount could not be
 *   determined, or it reports an anonymous device (major 0 — overlayfs,
 *   procfs, sysfs, … all share this). There is no real block device this
 *   module can throttle; this is "the guarantee cannot be set up", not
 *   "nothing to bound", so the caller fails closed.
 */
export type WorkspaceWriteBoundTarget =
  | { kind: "memory_bounded" }
  | { kind: "block_device"; major: number; minor: number }
  | { kind: "unresolvable"; detail: string };

function parseMountinfoEntries(raw: string): Array<{ mountPoint: string; major: number; minor: number; fstype: string }> {
  const entries: Array<{ mountPoint: string; major: number; minor: number; fstype: string }> = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    // Format (man 5 proc_pid_mountinfo): "<id> <parentId> <major:minor> <root> <mountPoint> ... - <fstype> <source> <options>".
    const separatorIndex = line.indexOf(" - ");
    if (separatorIndex === -1) continue;
    const pre = line.slice(0, separatorIndex).split(" ");
    const post = line.slice(separatorIndex + 3).split(" ");
    const majorMinor = pre[2];
    const mountPoint = pre[4];
    const fstype = post[0];
    if (!majorMinor || !mountPoint || !fstype) continue;
    const [majorStr, minorStr] = majorMinor.split(":");
    const major = Number(majorStr);
    const minor = Number(minorStr);
    if (!Number.isFinite(major) || !Number.isFinite(minor)) continue;
    entries.push({ mountPoint, major, minor, fstype });
  }
  return entries;
}

export function resolveWorkspaceWriteBoundTarget(workspaceDir: string): WorkspaceWriteBoundTarget {
  let resolvedPath: string;
  try {
    resolvedPath = fs.realpathSync(workspaceDir);
  } catch (error) {
    return { kind: "unresolvable", detail: `Could not resolve workspaceDir (${workspaceDir}) to a real path: ${(error as Error).message}` };
  }
  let mountinfoRaw: string;
  try {
    mountinfoRaw = fs.readFileSync("/proc/self/mountinfo", "utf8");
  } catch (error) {
    return { kind: "unresolvable", detail: `Could not read /proc/self/mountinfo: ${(error as Error).message}` };
  }
  let best: { mountPoint: string; major: number; minor: number; fstype: string } | null = null;
  for (const entry of parseMountinfoEntries(mountinfoRaw)) {
    const prefix = entry.mountPoint.endsWith("/") ? entry.mountPoint : `${entry.mountPoint}/`;
    const isUnderMount = resolvedPath === entry.mountPoint || resolvedPath.startsWith(prefix) || entry.mountPoint === "/";
    if (!isUnderMount) continue;
    if (!best || entry.mountPoint.length > best.mountPoint.length) best = entry;
  }
  if (!best) {
    return { kind: "unresolvable", detail: `Could not find a mount covering ${resolvedPath} in /proc/self/mountinfo.` };
  }
  if (VIRTUAL_FILESYSTEM_TYPES.has(best.fstype)) {
    return { kind: "memory_bounded" };
  }
  if (best.major === 0) {
    return {
      kind: "unresolvable",
      detail: `${resolvedPath} is backed by an anonymous device (${best.major}:${best.minor}, fstype ${best.fstype} — common for overlayfs container roots, procfs, sysfs, …). No real block device to bound writes on; mount a dedicated volume (real block device or tmpfs) at this path to satisfy the guarantee.`,
    };
  }
  return { kind: "block_device", major: best.major, minor: best.minor };
}

export function readCgroupIoWriteBytes(cgroupDir: string, major: number, minor: number): number | null {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(cgroupDir, "io.stat"), "utf8");
  } catch {
    return null;
  }
  // No line for this device yet means zero bytes written to it so far, not
  // a read failure — only an io.stat read failure itself returns null. Parse
  // each io.stat line ("<major>:<minor> rbytes=... wbytes=... ...") by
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

/** Thrown by writeCgroupLimits when the disk-write bound specifically could not be set up, so the caller reports its own equivalent of `disk_write_bound_unavailable` instead of a generic delegation failure. */
export class DiskWriteBoundSetupError extends Error {}

export function removeCgroupDirectory(cgroupDir: string): void {
  try {
    fs.rmdirSync(cgroupDir);
  } catch {
    // Left for an operator/future purge pass; never thrown from here, same
    // posture as cleanupArchifySnapshotDirectory in archify-snapshot-store.ts.
  }
}

/**
 * Writes the hard cgroup v2 limits for one run: memory.max and pids.max are
 * required (a write failure here is fail-closed; the caller refuses the run
 * and removes the cgroup), plus memory.swap.max=0. Without disabling swap, a
 * process that hits memory.max on a host with swap enabled can be reclaimed
 * onto disk instead of OOM-killed, defeating memoryBytes as a hard bound
 * (MON-1540 "risque swap"). Only ENOENT on the swap write is tolerated: that
 * means memory.swap.max does not exist at all (no swap controller delegated,
 * nothing to disable, no risk to begin with). Any other error (EACCES,
 * EISDIR, …) is fail-closed exactly like memory.max/pids.max: it propagates
 * and the caller refuses the run, instead of silently leaving swap enabled
 * on a host where it matters.
 *
 * `diskWriteBound`, when present (MON-1640), writes io.max's wbps for the
 * workspace's backing device — also fail-closed, but reported via
 * DiskWriteBoundSetupError so the caller can distinguish it from the
 * memory/pids failures above.
 */
export function writeCgroupLimits(
  cgroupDir: string,
  limits: { memoryBytes: number; maxProcesses: number },
  diskWriteBound?: { major: number; minor: number; wbps: number },
): void {
  fs.writeFileSync(path.join(cgroupDir, "memory.max"), String(Math.max(1, Math.floor(limits.memoryBytes))));
  fs.writeFileSync(path.join(cgroupDir, "pids.max"), String(Math.max(1, Math.floor(limits.maxProcesses))));
  try {
    fs.writeFileSync(path.join(cgroupDir, "memory.swap.max"), "0");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  if (diskWriteBound) {
    try {
      fs.writeFileSync(path.join(cgroupDir, "io.max"), `${diskWriteBound.major}:${diskWriteBound.minor} wbps=${diskWriteBound.wbps}`);
    } catch (error) {
      throw new DiskWriteBoundSetupError(
        `Could not write io.max for device ${diskWriteBound.major}:${diskWriteBound.minor}: ${(error as Error).message}`,
      );
    }
  }
}

/** Env vars ever passed to a sandboxed child by default. Deliberately minimal: no caller env is forwarded beyond this list, so no secret can leak through it. A caller injecting its own credential (e.g. Floorplan's per-company LLM key) adds it explicitly to the object this returns, not by widening this list. */
const ALLOWED_CHILD_ENV_KEYS = ["PATH", "HOME", "LANG", "TERM"] as const;

export function minimalChildEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ALLOWED_CHILD_ENV_KEYS) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  if (!env.HOME) env.HOME = "/tmp";
  return env;
}

export function isBwrapAvailable(command: string): boolean {
  try {
    execFileSync(command, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
