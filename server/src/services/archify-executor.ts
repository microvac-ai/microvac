// Archify isolated executor (MON-1538), the mechanism MON-1483 asked for:
// run one untrusted process under the ordinary Microvac image profile with
// no network, no secrets, aggregate CPU/memory/duration limits, and a
// shutdown that stops every descendant before any data is deleted. Core
// provides this mechanism; Takumi's Archify integration (MON-1419/MON-1483)
// is the caller that wires it to `archify prepare` and owns the product
// behavior on top of it.
//
// Fails closed, mirroring archify-trusted-root.ts's MON-1497 pattern: this
// module refuses to run anything rather than run it unconfined when a
// guarantee it claims cannot actually be set up. See
// `checkArchifyExecutorAvailability` and doc/archify-executor.md.
//
// What is and is not kernel-enforced here, so callers never over-claim:
// - Memory (`memory.max`) is a cgroup v2 hard limit: the kernel OOM-kills
//   inside the cgroup itself, with no polling involved. Demonstrated: a
//   process that exceeds `memoryBytes` is killed (SIGKILL, exit 137) by the
//   kernel, repeatedly, under bwrap.
// - Wall-clock duration is enforced by this module's own timer, with no
//   cgroup dependency at all. Demonstrated: a process killed well before
//   its own (much longer) sleep/timeout would have finished.
// - No network reachability: `--unshare-all` includes `--unshare-net`, a
//   network namespace with no interfaces, not merely a denied allowlist.
//   Demonstrated: a DNS/connect attempt from inside fails immediately.
// - Every descendant is stopped via `cgroup.kill` (one write, kernel-atomic,
//   recursive — not reliant on the process ever observing a signal or on
//   PID-namespace reaping alone) before this module reports the run
//   finished, and `cgroup.procs` is polled empty before cleanup proceeds.
//   If that confirmation does not land within the window, `run()` now
//   resolves `ok: false, reason: "descendants_not_confirmed_stopped"`
//   instead of `ok: true` with a `descendantsConfirmedStopped: false` flag
//   a caller could silently ignore (MON-1540, security review MON-1546).
//   This is the fix for the fact cited in MON-1538: snapshot-store.ts's
//   `process.on("exit")` purge (line ~477) can run while a child the
//   snapshot's consumer spawned is still alive. This module does not
//   change that purge; it gives any caller that also needs to delete data
//   tied to this executor's run a point (`run()`'s resolved promise) that
//   is only reached after every descendant is confirmed gone.
// - The sandboxed process is moved into its cgroup *before* bwrap is
//   exec'd at all (MON-1540): the child Node spawns is actually a tiny
//   POSIX shell that writes its own pid to `cgroup.procs` and only then
//   `exec`s bwrap, replacing its own image while keeping the same pid and
//   cgroup membership. Because nothing forks inside that shell before the
//   write, there is no window during which bwrap (or anything it later
//   forks) can exist outside the cgroup — closing the fork-before-attach
//   race MON-1540 was filed for (the previous code called
//   `spawn(bwrapCommand, ...)` directly and only moved its pid into the
//   cgroup *after* spawn() returned).
// - A spawn that fails asynchronously (e.g. the shell/bwrap binary
//   disappearing between the availability check and this call) is caught
//   via the child's own `"error"` event, not just a synchronous try/catch
//   around `spawn()`: an unhandled `"error"` event on a ChildProcess
//   throws and would crash the whole server process. This module now
//   always resolves `run()` with an explicit `ok: false` instead (MON-1540).
// - `cgroup.procs` read failures other than "the directory is gone"
//   (ENOENT) are never treated as "confirmed empty": a cgroup that still
//   exists but could not be read (EACCES, EISDIR, ...) is not confirmed
//   stopped, and `run()` now refuses the whole call
//   (`descendants_not_confirmed_stopped`) rather than reporting success
//   (MON-1540; the previous code's bare `catch { return true; }` could not
//   tell the two cases apart, and even once it could, `run()` still
//   reported `ok: true` regardless).
//
// - Aggregate CPU-seconds is *monitored*, not instantaneously capped: cgroup
//   v2 has no "total CPU time budget" primitive (`cpu.max` is a rate limiter
//   over a period, not an absolute budget), so this module polls
//   `cpu.stat`'s `usage_usec` at `cpuPollIntervalMs` and kills once the
//   configured budget is exceeded. A burst shorter than one poll interval
//   can exceed the budget before the kill lands; this is disclosed, not
//   hidden, in the result and in doc/archify-executor.md.
//   KNOWN RELIABILITY GAP (found while building this, not yet root-caused):
//   on this host, a *second* bwrap-sandboxed process reusing the same
//   delegated cgroup base within one server process's lifetime sometimes
//   reported near-zero `cpu.stat` usage for a command that provably burned
//   CPU for seconds (a plain, non-bwrap child in the same cgroup tree
//   accounted correctly every time; only the bwrap-sandboxed case showed
//   it). A later, cleaner test run under a correctly delegated cgroup *did*
//   show this working end-to-end (kill at the 1-second budget, well before
//   a much longer busy loop finished) — so the mechanism is real, but its
//   reliability across repeated bwrap invocations in one process's lifetime
//   is not yet established. Treat cpuSeconds as best-effort throttling,
//   never as the sole bound on CPU, until this is root-caused on the real
//   deployment target. `wallClockMs` does not depend on cgroup accounting
//   at all and is the guarantee this module actually stands behind for
//   runaway CPU.
// - Process-count (`pids.max`) is written as a cgroup v2 hard limit the same
//   way memory.max is, and the kernel refuses `fork()`/`clone()` once the
//   cgroup's task count reaches it. Previously this was NOT cleanly
//   demonstrated: `pids.current` read back as 0 for a cgroup actively
//   running a bwrap-sandboxed process tree. That was the fork-before-attach
//   race above (MON-1540), not a bwrap/pids-accounting quirk: bwrap's own
//   setup forks ran during the window before this module moved anything
//   into the cgroup, so they were never counted. With that race closed,
//   pids.max is provably enforced from the first instant bwrap's own setup
//   forks happen (demonstrated: concurrent forks past the budget fail with
//   EAGAIN, and `archify-executor.test.ts`'s maxProcesses test asserts the
//   budget actually bites). Still treat `wallClockMs` plus the final
//   `cgroup.kill` as the backstop of last resort for a fork bomb — a
//   process that forks faster than this module's cpuPollIntervalMs can
//   observe could still do brief damage before pids.max or the OOM killer
//   catches it — but maxProcesses is no longer merely best-effort.
// - Disk writes under workspaceDir (MON-1640, prerequisite for MON-1638): the
//   executor binds that exact host directory into the sandbox writable (see
//   the --bind mount below), so writes land on whatever device actually
//   backs it. Before spawning anything, this module resolves that backing
//   mount (see resolveWorkspaceWriteBoundTarget):
//   - tmpfs/ramfs: writes are RAM, already hard-capped by memory.max; no
//     separate device bound is needed or attempted (vacuously satisfied).
//   - a real block device: `io.max`'s `wbps` (write bytes/sec) is set, on
//     this run's own cgroup, to `diskWriteBytes / (wallClockMs / 1000)` — a
//     kernel-enforced rate cap that makes writing past the byte budget
//     within the wall-clock window impossible, not merely detected after
//     the fact. This requires the `io` controller delegated in addition to
//     cpu/memory/pids; if it is not, or the io.max write fails, run()
//     refuses with `disk_write_bound_unavailable` before spawning anything
//     (fail-closed, no elevated privilege requested to get it).
//   - anything else (overlayfs, procfs, NFS, ... — no resolvable block
//     device, or workspaceDir does not exist yet): refused the same way.
//   On top of the hard io.max cap, a poll of `io.stat`'s `wbytes` at
//   `cpuPollIntervalMs` kills the cgroup once the budget is reached, the
//   same best-effort-early-kill pattern as the CPU-seconds monitor (a read
//   failure here only degrades the early-kill signal; the io.max cap still
//   holds regardless, unlike the CPU case which has no hard kernel cap).

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { getArchifyProcessIsolationBoundary } from "./archify-trusted-root.js";

export const ARCHIFY_EXECUTOR_CGROUP_BASE_ENV = "PAPERCLIP_ARCHIFY_EXECUTOR_CGROUP_BASE";
/** Test-only: forces the next acquireChildCgroup call to retry self-relocation and base-dir resolution (see ensureSelfRelocatedOutOfCgroup / resolveCgroupBaseDir). */
export function resetArchifyExecutorSelfRelocationForTests(): void {
  selfRelocationAttempted = false;
  cachedCgroupBaseDir = undefined;
}
export const ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV = "PAPERCLIP_ARCHIFY_EXECUTOR_BWRAP_COMMAND";
/**
 * Overrides the shell used to atomically move this process into its cgroup
 * before exec'ing bwrap (see runArchifyIsolatedExecutor). Test-only knob to
 * force a Node-level async spawn error deterministically (MON-1540); not
 * expected to be set in a real deployment, since /bin/sh is POSIX-standard.
 */
export const ARCHIFY_EXECUTOR_SHELL_COMMAND_ENV = "PAPERCLIP_ARCHIFY_EXECUTOR_SHELL_COMMAND";

const CGROUP_ROOT = "/sys/fs/cgroup";
const REQUIRED_CONTROLLERS = ["memory", "pids"] as const;
/** cpu is required for the aggregate CPU-seconds monitor below; without it, the budget cannot be read from cpu.stat. */
const ALL_REQUIRED_CONTROLLERS = ["cpu", ...REQUIRED_CONTROLLERS] as const;
/** Required in addition to ALL_REQUIRED_CONTROLLERS only when workspaceDir resolves to a real block device (see resolveWorkspaceWriteBoundTarget). */
const DISK_CONTROLLER = "io" as const;

export type ArchifyExecutorRefusalReason =
  | "platform_unsupported"
  | "process_isolation_not_attested"
  | "bwrap_unavailable"
  | "cgroup_v2_unavailable"
  | "cgroup_delegation_unavailable"
  | "disk_write_bound_unavailable"
  | "descendants_not_confirmed_stopped";

export type ArchifyExecutorLimitHit = "memory" | "pids" | "cpu_seconds" | "wall_clock_ms" | "disk_bytes" | null;

export interface ArchifyExecutorLimits {
  /** Hard cap, enforced by the kernel via memory.max. */
  memoryBytes: number;
  /** Hard cap, enforced by the kernel via pids.max. Bounds fork-bomb amplification. */
  maxProcesses: number;
  /** Aggregate CPU time across every process in the cgroup; monitored, see file header. */
  cpuSeconds: number;
  /** Enforced by this module's own timer, independent of the cgroup. */
  wallClockMs: number;
  /**
   * Hard cap on bytes written under workspaceDir over the run's wall-clock
   * window (MON-1640). On a real block device this is enforced by io.max's
   * wbps, a kernel rate limit, not merely monitored; on tmpfs/ramfs it is
   * vacuously satisfied by memory.max instead (see the file header). Refuses
   * before spawning anything if neither guarantee can be set up.
   */
  diskWriteBytes: number;
  /** How often the CPU-seconds and disk-bytes monitors poll cpu.stat/io.stat. Default 250ms. */
  cpuPollIntervalMs?: number;
}

export interface ArchifyExecutorRunOptions {
  /** Absolute path to the executable, resolved by the caller (e.g. the archify CLI binary). */
  command: string;
  args?: string[];
  /** Workspace the child may read/write; everything else is read-only or absent. Must be absolute. */
  workspaceDir: string;
  limits: ArchifyExecutorLimits;
  /**
   * Extra host paths to bind read-only, beyond /usr, /bin, /lib, /lib64.
   * Needed whenever `command` (or its interpreter/loader) lives outside
   * those standard paths — e.g. a toolchain installed under a non-standard
   * prefix. Each entry must be absolute; a non-existent path is skipped
   * (mirrors `--ro-bind-try`), never a hard failure, since the caller's own
   * exec failure already reports clearly if the command truly cannot run.
   */
  extraReadOnlyPaths?: string[];
}

export type ArchifyExecutorRunResult =
  | {
      ok: true;
      exitCode: number | null;
      signal: NodeJS.Signals | null;
      limitHit: ArchifyExecutorLimitHit;
      wallClockMs: number;
      /**
       * Whether cgroup.procs was actually observed empty within the 5s
       * confirmation window after the final cgroup.kill. Always `true` when
       * `ok: true` (MON-1540: `run()` now refuses with `ok: false,
       * reason: "descendants_not_confirmed_stopped"` instead of ever
       * resolving `ok: true` with this `false` — a caller that only checked
       * `ok`, not this field, used to be able to delete workspace data
       * while a descendant could still be alive; see file header /
       * snapshot-store.ts:477). Kept as an explicit field, not inferred
       * from `ok`, so a caller's existing check of this boolean before
       * deleting data stays correct either way.
       */
      descendantsConfirmedStopped: true;
      /**
       * Whether any cpu.stat read failed during this run (ENOENT, a missing
       * usage_usec line, …), making the cpuSeconds budget's enforcement
       * unreliable for the window those reads covered. CPU-seconds
       * monitoring is already documented as not kernel-enforced
       * (doc/archify-executor.md); this is what makes a degraded run
       * visible instead of indistinguishable from "legitimately under
       * budget" (MON-1560).
       */
      cpuAccountingUnavailable: boolean;
      /**
       * Whether any io.stat read failed during this run, degrading the
       * early-kill polling signal for diskWriteBytes (same posture as
       * cpuAccountingUnavailable). Always `false` when the workspace is
       * memory-bounded (tmpfs/ramfs: there is no device to poll). The
       * io.max rate cap itself, when a real block device is in play, is
       * not affected by this flag — it is a kernel limit, not a poll.
       */
      diskAccountingUnavailable: boolean;
    }
  | { ok: false; reason: ArchifyExecutorRefusalReason; detail: string };

/**
 * Cgroup directories of every currently in-flight run (MON-1560). Lets a
 * graceful shutdown (or any other caller with data tied to a run, e.g. a
 * snapshot workspace) wait for every one of them to confirm its descendants
 * stopped via drainActiveArchifyExecutorRuns before deleting anything.
 */
const activeCgroupDirectories = new Set<string>();

/** Env vars ever passed to the child. Deliberately minimal: no caller env is forwarded, so no secret can leak through it. */
const ALLOWED_CHILD_ENV_KEYS = ["PATH", "HOME", "LANG", "TERM"] as const;

function minimalChildEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ALLOWED_CHILD_ENV_KEYS) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  if (!env.HOME) env.HOME = "/tmp";
  return env;
}

function isBwrapAvailable(command: string): boolean {
  try {
    execFileSync(command, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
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
  // via v2, so this module treats it as cgroup v2 unavailable rather than
  // guessing which hierarchy actually controls resources.
  const lines = raw.trim().split("\n").filter(Boolean);
  if (lines.length !== 1) return null;
  const match = /^0::(.+)$/.exec(lines[0]);
  return match ? match[1] : null;
}

// Cached after the first resolution. This must NOT be recomputed from
// /proc/self/cgroup on every call: ensureSelfRelocatedOutOfCgroup moves
// this process into a child of the original base dir, so a naive re-read
// of /proc/self/cgroup after relocation would resolve to that child
// instead of the delegatable parent, and every later acquireChildCgroup
// call would then try to relocate (and delegate) *again* one level deeper
// — failing, because the still-nested self-park directory was never given
// its own subtree_control write beyond what it needed for itself.
let cachedCgroupBaseDir: string | null | undefined;

function resolveCgroupBaseDir(): string | null {
  if (cachedCgroupBaseDir !== undefined) return cachedCgroupBaseDir;
  const override = process.env[ARCHIFY_EXECUTOR_CGROUP_BASE_ENV]?.trim();
  if (override) {
    cachedCgroupBaseDir = path.isAbsolute(override) ? override : null;
    return cachedCgroupBaseDir;
  }
  const own = ownCgroupPath();
  cachedCgroupBaseDir = own ? path.join(CGROUP_ROOT, own) : null;
  return cachedCgroupBaseDir;
}

const SELF_PARKING_CGROUP_NAME = "archify-executor-self";
let selfRelocationAttempted = false;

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
 * subtree, see docker-entrypoint.sh), so relocating them is safe — cgroup
 * migration only changes accounting/placement, it does not signal, pause,
 * or otherwise disturb the moved process. Run once per process (idempotent
 * from this process's point of view); every later `acquireChildCgroup`
 * call operates on the now-relocatable base. A process that exits between
 * the read and the write is simply absent from `cgroup.procs` by the next
 * read and is not an error; any other write failure (no permission, a PID
 * that never existed) is swallowed per-PID so the rest can still be moved.
 * If the base directory ends up non-empty regardless, relocation is left
 * incomplete and every caller fails closed exactly as it would without
 * this workaround.
 */
function ensureSelfRelocatedOutOfCgroup(baseDir: string): void {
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

interface AcquiredCgroup {
  dir: string;
  controllers: readonly string[];
}

/**
 * Creates a fresh, uniquely named child cgroup under `baseDir` with the
 * requested controllers enabled, or returns null. Never throws: every
 * failure here is a fail-closed signal to the caller, not an exception to
 * propagate, so one probe (`checkArchifyExecutorAvailability`) and the real
 * acquisition in `runArchifyIsolatedExecutor` can share this exact logic.
 */
function acquireChildCgroup(baseDir: string, controllers: readonly string[]): AcquiredCgroup | null {
  ensureSelfRelocatedOutOfCgroup(baseDir);
  if (!tryEnableSubtreeControllers(baseDir, controllers)) return null;
  const name = `archify-exec-${crypto.randomBytes(8).toString("hex")}`;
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
async function waitForCgroupEmpty(cgroupDir: string, timeoutMs: number, pollMs = 25): Promise<boolean> {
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
 * Test-only: exercises waitForCgroupEmpty's real timeout/empty logic against
 * a plain directory with a hand-written `cgroup.procs`, without requiring
 * real cgroup v2 delegation. See archify-executor.test.ts's "descendant
 * confirmation" suite, which covers the MON-1539 security review finding
 * that this boolean used to be silently discarded.
 */
export function waitForCgroupEmptyForTests(cgroupDir: string, timeoutMs: number, pollMs = 25): Promise<boolean> {
  return waitForCgroupEmpty(cgroupDir, timeoutMs, pollMs);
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
 * is the one real confirmation this module relies on either way (MON-1540
 * security review MON-1546: a write failure here used to be silently
 * swallowed with no consequence beyond this function's own return value —
 * that is still correct, but the caller ignoring a resulting `false` is
 * what MON-1540 fixes at the call sites below).
 */
async function killCgroupAndWait(cgroupDir: string, confirmTimeoutMs = 5_000): Promise<boolean> {
  try {
    fs.writeFileSync(path.join(cgroupDir, "cgroup.kill"), "1");
  } catch {
    // The cgroup may already be empty/removed, or cgroup.kill may be
    // unavailable on an older kernel; either way, waitForCgroupEmpty below
    // is the real confirmation, not this write's success.
  }
  return waitForCgroupEmpty(cgroupDir, confirmTimeoutMs);
}

/**
 * Test-only: exercises killCgroupAndWait's real cgroup.kill-write-then-wait
 * logic against a plain directory, without requiring real cgroup v2
 * delegation. Proves the MON-1540/MON-1546 finding directly: a cgroup.kill
 * that cannot be written (e.g. the path is actually a directory, forcing
 * EISDIR) is tolerated, but a cgroup that still reports non-empty when the
 * confirmation window elapses still resolves `false` — see
 * archify-executor.test.ts's "descendant confirmation" suite.
 */
export function killCgroupAndWaitForTests(cgroupDir: string, confirmTimeoutMs = 5_000): Promise<boolean> {
  return killCgroupAndWait(cgroupDir, confirmTimeoutMs);
}

function readCgroupCpuUsageUsec(cgroupDir: string): number | null {
  try {
    const raw = fs.readFileSync(path.join(cgroupDir, "cpu.stat"), "utf8");
    const match = /^usage_usec (\d+)$/m.exec(raw);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

/**
 * Test-only: exercises readCgroupCpuUsageUsec's read/parse behavior against
 * a plain directory, without requiring real cgroup v2 delegation. The
 * monitor loop in runArchifyIsolatedExecutor now surfaces every one of
 * these `null` results as `cpuAccountingUnavailable: true` on the final
 * result instead of silently treating it as "under budget" (MON-1560;
 * doc/archify-executor.md already discloses CPU-seconds accounting as
 * unreliable, but that was previously invisible per-run).
 */
export function readCgroupCpuUsageUsecForTests(cgroupDir: string): number | null {
  return readCgroupCpuUsageUsec(cgroupDir);
}

const VIRTUAL_FILESYSTEM_TYPES = new Set(["tmpfs", "ramfs"]);

/**
 * What, if anything, bounds disk writes under workspaceDir's real host path
 * (MON-1640; see the --bind mount in runArchifyIsolatedExecutorInCgroup
 * below — this is the literal host directory, not a copy, so writes land on
 * whatever device actually backs it):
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
export type ArchifyWorkspaceWriteBoundTarget =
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

function resolveWorkspaceWriteBoundTarget(workspaceDir: string): ArchifyWorkspaceWriteBoundTarget {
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

/** Test-only: exercises resolveWorkspaceWriteBoundTarget's mountinfo parsing/classification directly. */
export function resolveWorkspaceWriteBoundTargetForTests(workspaceDir: string): ArchifyWorkspaceWriteBoundTarget {
  return resolveWorkspaceWriteBoundTarget(workspaceDir);
}

function readCgroupIoWriteBytes(cgroupDir: string, major: number, minor: number): number | null {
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

/** Test-only: exercises readCgroupIoWriteBytes's read/parse behavior against a plain directory, without requiring real cgroup v2 delegation. */
export function readCgroupIoWriteBytesForTests(cgroupDir: string, major: number, minor: number): number | null {
  return readCgroupIoWriteBytes(cgroupDir, major, minor);
}

/** Thrown by writeCgroupLimits when the disk-write bound specifically could not be set up, so the caller reports `disk_write_bound_unavailable` instead of the generic `cgroup_delegation_unavailable`. */
class DiskWriteBoundSetupError extends Error {}

function removeCgroupDirectory(cgroupDir: string): void {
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
 * on a host where it matters (MON-1560 — the previous bare `catch {}` could
 * not tell the two cases apart).
 *
 * `diskWriteBound`, when present (MON-1640), writes io.max's wbps for the
 * workspace's backing device — also fail-closed, but reported via
 * DiskWriteBoundSetupError so the caller can distinguish it from the
 * memory/pids failures above and return `disk_write_bound_unavailable`.
 */
function writeCgroupLimits(
  cgroupDir: string,
  limits: Pick<ArchifyExecutorLimits, "memoryBytes" | "maxProcesses">,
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

/** Test-only: exercises writeCgroupLimits' required-vs-best-effort split against a plain directory, without requiring real cgroup v2 delegation. */
export function writeCgroupLimitsForTests(
  cgroupDir: string,
  limits: Pick<ArchifyExecutorLimits, "memoryBytes" | "maxProcesses">,
  diskWriteBound?: { major: number; minor: number; wbps: number },
): void {
  writeCgroupLimits(cgroupDir, limits, diskWriteBound);
}

/**
 * Checks every guarantee this module claims without running anything. Call
 * this ahead of a batch of `runArchifyIsolatedExecutor` calls to fail fast
 * with one explicit reason instead of discovering the same refusal on the
 * first real run; `runArchifyIsolatedExecutor` performs the identical
 * checks itself, so skipping this call is safe but redundant.
 */
export function checkArchifyExecutorAvailability(): { ok: true } | { ok: false; reason: ArchifyExecutorRefusalReason; detail: string } {
  if (process.platform !== "linux") {
    return { ok: false, reason: "platform_unsupported", detail: "Archify's isolated executor requires Linux (bubblewrap + cgroup v2)." };
  }
  if (getArchifyProcessIsolationBoundary() === null) {
    return {
      ok: false,
      reason: "process_isolation_not_attested",
      detail: "PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY is not attested; refusing to run anything (mirrors archify-trusted-root.ts's MON-1497 gate).",
    };
  }
  const bwrapCommand = process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV]?.trim() || "bwrap";
  if (!isBwrapAvailable(bwrapCommand)) {
    return {
      ok: false,
      reason: "bwrap_unavailable",
      detail: `"${bwrapCommand}" is not runnable on this host/image. Known gap at the time of MON-1538: the Microvac target image does not install bubblewrap.`,
    };
  }
  if (!fs.existsSync(path.join(CGROUP_ROOT, "cgroup.controllers"))) {
    return { ok: false, reason: "cgroup_v2_unavailable", detail: `cgroup v2 is not mounted at ${CGROUP_ROOT}.` };
  }
  const baseDir = resolveCgroupBaseDir();
  if (!baseDir) {
    return { ok: false, reason: "cgroup_v2_unavailable", detail: "Could not resolve this process's own cgroup v2 path from /proc/self/cgroup (hybrid cgroup v1+v2 host, or unreadable)." };
  }
  const probe = acquireChildCgroup(baseDir, ALL_REQUIRED_CONTROLLERS);
  if (!probe) {
    return {
      ok: false,
      reason: "cgroup_delegation_unavailable",
      detail: `Could not create a child cgroup with cpu/memory/pids delegated under ${baseDir}. The deployment must delegate these controllers to this process's cgroup (e.g. a systemd unit with Delegate=yes and DelegateSubgroup, or run it as the leaf of its own scope with nothing else directly inside it).`,
    };
  }
  // cgroup.kill (kernel 5.14+) is what killCgroupAndWait relies on to stop
  // every descendant in one atomic write; on an older kernel the file does
  // not exist at all, and this module would otherwise silently fall back to
  // "hope every descendant exits on its own" — the opposite of fail-closed.
  // Verified here, not just attempted-and-ignored at kill time (MON-1540).
  const hasCgroupKill = fs.existsSync(path.join(probe.dir, "cgroup.kill"));
  removeCgroupDirectory(probe.dir);
  if (!hasCgroupKill) {
    return {
      ok: false,
      reason: "cgroup_v2_unavailable",
      detail: "This kernel's cgroup v2 does not expose cgroup.kill (requires Linux 5.14+); without it this module cannot guarantee every descendant is stopped before reporting a run finished.",
    };
  }
  return { ok: true };
}

/**
 * Runs one command under bubblewrap (no network, minimal read-only
 * filesystem plus the given workspace read-write, no forwarded secrets) and
 * a dedicated cgroup v2 child (hard memory/pids limits, monitored
 * CPU-seconds, this module's own wall-clock timer). Refuses before spawning
 * anything if any guarantee cannot be set up — see
 * `checkArchifyExecutorAvailability` for the exact reasons. The returned
 * promise always resolves, but the cgroup directory is only ever removed
 * once every descendant is confirmed dead (`cgroup.procs` empty); when that
 * cannot be confirmed, the result carries
 * `reason: "descendants_not_confirmed_stopped"` and the directory is
 * deliberately left tracked and in place (MON-1582), not removed. A caller
 * that deletes data afterward (e.g. the workspace / a snapshot copy) must
 * check for that result before assuming no descendant survives — see the
 * file header re: snapshot-store.ts:477.
 */
export async function runArchifyIsolatedExecutor(options: ArchifyExecutorRunOptions): Promise<ArchifyExecutorRunResult> {
  const availability = checkArchifyExecutorAvailability();
  if (!availability.ok) return availability;

  // MON-1640: resolved here, before acquiring any cgroup, so an
  // unresolvable workspace (e.g. backed by overlayfs, or gone entirely)
  // refuses cheaply without ever touching cgroup v2 delegation.
  const diskWriteBoundTarget = resolveWorkspaceWriteBoundTarget(options.workspaceDir);
  if (diskWriteBoundTarget.kind === "unresolvable") {
    return { ok: false, reason: "disk_write_bound_unavailable", detail: diskWriteBoundTarget.detail };
  }

  const baseDir = resolveCgroupBaseDir()!;
  // The `io` controller is only requested when workspaceDir actually sits on
  // a real block device: a tmpfs/ramfs-backed workspace is already bounded
  // by memory.max (see resolveWorkspaceWriteBoundTarget), and requiring
  // `io` unconditionally would refuse perfectly safe runs on a host that
  // never delegates it.
  const needsDiskController = diskWriteBoundTarget.kind === "block_device";
  const controllers = needsDiskController ? ([...ALL_REQUIRED_CONTROLLERS, DISK_CONTROLLER] as const) : ALL_REQUIRED_CONTROLLERS;
  const cgroup = acquireChildCgroup(baseDir, controllers);
  if (!cgroup) {
    return needsDiskController
      ? {
          ok: false,
          reason: "disk_write_bound_unavailable",
          detail: `Could not create a child cgroup with cpu/memory/pids/io delegated under ${baseDir}. Bounding workspace disk writes on a real block device requires the io controller delegated alongside the others; see doc/archify-executor.md.`,
        }
      : {
          ok: false,
          reason: "cgroup_delegation_unavailable",
          detail: `Lost cgroup delegation under ${baseDir} between availability check and run (race, or a concurrent caller exhausted it).`,
        };
  }
  // Tracked for the lifetime of this run so a graceful shutdown (or any
  // other caller with data tied to this run, e.g. a snapshot workspace) can
  // wait for every currently in-flight cgroup to confirm empty via
  // drainActiveArchifyExecutorRuns before deleting anything — the gap the
  // file header's snapshot-store.ts:477 reference describes for an orderly
  // shutdown, where an async wait is actually available (MON-1560).
  activeCgroupDirectories.add(cgroup.dir);
  const result = await runArchifyIsolatedExecutorInCgroup(options, cgroup, Date.now(), diskWriteBoundTarget);
  // MON-1582: only forget this cgroup once its descendants are actually
  // confirmed gone. The previous unconditional `finally { ...delete... }`
  // dropped it from the active set the instant run() resolved, even when
  // the result was the unconfirmed-stop refusal below — the one case that
  // means a descendant may still be alive. That silently defeated every
  // later drainActiveArchifyExecutorRuns call (a graceful shutdown, or any
  // caller with data tied to this run) by making it skip exactly the
  // cgroup it most needed to keep retrying.
  if (!isDescendantsUnconfirmedResult(result)) {
    activeCgroupDirectories.delete(cgroup.dir);
  }
  return result;
}

/**
 * True iff `result` is the unconfirmed-stop refusal: a descendant may still
 * be alive inside `cgroup.dir`, so it is neither safe to remove the cgroup
 * directory nor to forget it from `activeCgroupDirectories` (MON-1582).
 */
function isDescendantsUnconfirmedResult(result: ArchifyExecutorRunResult): boolean {
  return !result.ok && result.reason === "descendants_not_confirmed_stopped";
}

/** Test-only: exposes isDescendantsUnconfirmedResult's classification directly (MON-1582). */
export function isDescendantsUnconfirmedResultForTests(result: ArchifyExecutorRunResult): boolean {
  return isDescendantsUnconfirmedResult(result);
}

async function runArchifyIsolatedExecutorInCgroup(
  options: ArchifyExecutorRunOptions,
  cgroup: { dir: string },
  startedAt: number,
  diskWriteBoundTarget: ArchifyWorkspaceWriteBoundTarget,
): Promise<ArchifyExecutorRunResult> {
  let diskWriteBound: { major: number; minor: number; wbps: number } | undefined;
  if (diskWriteBoundTarget.kind === "block_device") {
    const wallClockSeconds = Math.max(1, options.limits.wallClockMs / 1000);
    const wbps = Math.max(1, Math.ceil(options.limits.diskWriteBytes / wallClockSeconds));
    diskWriteBound = { major: diskWriteBoundTarget.major, minor: diskWriteBoundTarget.minor, wbps };
  }

  try {
    writeCgroupLimits(cgroup.dir, options.limits, diskWriteBound);
  } catch (err) {
    removeCgroupDirectory(cgroup.dir);
    if (err instanceof DiskWriteBoundSetupError) {
      return { ok: false, reason: "disk_write_bound_unavailable", detail: err.message };
    }
    return { ok: false, reason: "cgroup_delegation_unavailable", detail: `Could not set memory.max/pids.max: ${(err as Error).message}` };
  }

  const bwrapCommand = process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV]?.trim() || "bwrap";
  const workspaceDir = path.resolve(options.workspaceDir);
  const bwrapArgs = [
    "--die-with-parent",
    "--new-session",
    "--unshare-all", // includes --unshare-net: no network namespace access at all, not merely a denied allowlist.
    "--unshare-pid",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--ro-bind",
    "/usr",
    "/usr",
    "--ro-bind",
    "/bin",
    "/bin",
    "--ro-bind-try",
    "/lib",
    "/lib",
    "--ro-bind-try",
    "/lib64",
    "/lib64",
    "--tmpfs",
    "/tmp",
    ...(options.extraReadOnlyPaths ?? []).filter((p) => path.isAbsolute(p)).flatMap((p) => ["--ro-bind-try", p, p]),
    "--bind",
    workspaceDir,
    workspaceDir,
    "--chdir",
    workspaceDir,
    "--",
    options.command,
    ...(options.args ?? []),
  ];

  let limitHit: ArchifyExecutorLimitHit = null;
  let child: ChildProcess;
  const shellCommand = process.env[ARCHIFY_EXECUTOR_SHELL_COMMAND_ENV]?.trim() || "/bin/sh";
  const cgroupProcsPath = path.join(cgroup.dir, "cgroup.procs");
  // Move the process into its cgroup *before* bwrap ever runs (MON-1540):
  // spawn a tiny shell whose first and only action before `exec` is writing
  // its own pid to cgroup.procs. Nothing forks inside that shell before the
  // write lands, and `exec` replaces the process image in place (same pid,
  // same cgroup membership), so there is no window during which bwrap or
  // anything it later forks can exist outside the cgroup. `$1` is the
  // cgroup.procs path; the remaining positional params (after the shift)
  // are bwrapCommand and its own args.
  const selfRelocateAndExec = 'echo $$ > "$1" && shift && exec "$@"';
  try {
    child = spawn(shellCommand, ["-c", selfRelocateAndExec, "sh", cgroupProcsPath, bwrapCommand, ...bwrapArgs], {
      env: minimalChildEnv(),
      stdio: "ignore",
    });
  } catch (err) {
    removeCgroupDirectory(cgroup.dir);
    return { ok: false, reason: "bwrap_unavailable", detail: `Failed to spawn bwrap: ${(err as Error).message}` };
  }

  // A plain `let` here would make TypeScript narrow this to the literal
  // `null` at the check below (it does not treat an assignment inside a
  // nested callback as reachable control flow), collapsing `!== null` to
  // `never`. A boxed ref sidesteps that: TypeScript does not control-flow
  // narrow an object property the same way, so its declared type
  // (`Error | null`) is preserved at the read below.
  const asyncSpawnError: { current: Error | null } = { current: null };
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
    // Covers a spawn that fails asynchronously (MON-1540): an unhandled
    // "error" event on a ChildProcess throws and would crash the whole
    // server process. Captured here and turned into an explicit ok:false
    // refusal below instead.
    child.once("error", (err) => {
      asyncSpawnError.current = err;
      resolve({ code: null, signal: null });
    });
  });

  // Fallback re-affirmation that the sandboxed process really is in its
  // cgroup: the shell spawned above should already have moved itself there
  // before this point (see selfRelocateAndExec), so this write is normally
  // a harmless no-op. Kept as the fail-closed backstop if that somehow did
  // not happen. MON-1560: this used to SIGKILL only the single parent
  // `child` handle and remove the cgroup directory immediately, without
  // ever confirming via cgroup.kill + waitForCgroupEmpty that every
  // descendant (anything bwrap itself may already have forked before this
  // write failed) was actually gone — exactly the unconfirmed-stop race
  // buildFinishedRunResult already fails closed on below. Route through the
  // same confirm-then-decide helper instead.
  try {
    if (child.pid) fs.writeFileSync(cgroupProcsPath, String(child.pid));
  } catch {
    child.kill("SIGKILL");
    return refuseCgroupAttachFailure(cgroup.dir);
  }

  const cpuPollIntervalMs = options.limits.cpuPollIntervalMs ?? 250;
  const cpuBudgetUsec = Math.max(1, Math.floor(options.limits.cpuSeconds * 1_000_000));
  let stopped = false;
  // MON-1560: a cpu.stat read/parse failure used to be indistinguishable
  // from "legitimately under budget" — silently continuing the loop with no
  // signal anywhere, on top of CPU-seconds accounting already being
  // documented as unreliable (doc/archify-executor.md). Tracked here and
  // surfaced on the final result instead of discarded.
  let cpuAccountingUnavailable = false;
  // MON-1640: same posture as cpuAccountingUnavailable above, for the
  // disk-bytes early-kill poll. Only degrades the poll's responsiveness;
  // io.max's wbps (set in writeCgroupLimits, when diskWriteBound is set)
  // keeps holding regardless, since it is a kernel rate cap, not a poll.
  let diskAccountingUnavailable = false;
  const stopMonitors = (): void => {
    stopped = true;
  };

  const wallClockTimer = setTimeout(() => {
    if (limitHit === null) limitHit = "wall_clock_ms";
    void killCgroupAndWait(cgroup.dir);
  }, options.limits.wallClockMs);
  wallClockTimer.unref?.();

  const cpuMonitor = (async () => {
    while (!stopped) {
      await new Promise((resolve) => setTimeout(resolve, cpuPollIntervalMs));
      if (stopped) return;
      const usage = readCgroupCpuUsageUsec(cgroup.dir);
      if (usage === null) {
        cpuAccountingUnavailable = true;
        continue;
      }
      if (usage >= cpuBudgetUsec) {
        if (limitHit === null) limitHit = "cpu_seconds";
        void killCgroupAndWait(cgroup.dir);
        return;
      }
    }
  })();

  const memoryMonitor = (async () => {
    while (!stopped) {
      await new Promise((resolve) => setTimeout(resolve, cpuPollIntervalMs));
      if (stopped) return;
      try {
        const events = fs.readFileSync(path.join(cgroup.dir, "memory.events"), "utf8");
        const match = /^oom_kill (\d+)$/m.exec(events);
        if (match && Number(match[1]) > 0 && limitHit === null) limitHit = "memory";
      } catch {
        // Best effort classification only; the kernel's own OOM kill already happened regardless.
      }
    }
  })();

  // MON-1640: only polls when diskWriteBound is set (a real block device is
  // in play). A tmpfs/ramfs-backed workspace has nothing to poll — its
  // writes are already bounded by memory.max, enforced above.
  const diskMonitor = (async () => {
    if (!diskWriteBound) return;
    const { major, minor } = diskWriteBound;
    const diskBudgetBytes = options.limits.diskWriteBytes;
    while (!stopped) {
      await new Promise((resolve) => setTimeout(resolve, cpuPollIntervalMs));
      if (stopped) return;
      const usage = readCgroupIoWriteBytes(cgroup.dir, major, minor);
      if (usage === null) {
        diskAccountingUnavailable = true;
        continue;
      }
      if (usage >= diskBudgetBytes) {
        if (limitHit === null) limitHit = "disk_bytes";
        void killCgroupAndWait(cgroup.dir);
        return;
      }
    }
  })();

  const result = await exited;
  clearTimeout(wallClockTimer);
  stopMonitors();

  if (asyncSpawnError.current !== null) {
    const descendantsConfirmedStoppedAfterAsyncError = await killCgroupAndWait(cgroup.dir);
    if (!descendantsConfirmedStoppedAfterAsyncError) {
      // MON-1582: an async spawn error used to be reported as the generic
      // "bwrap_unavailable" refusal and the cgroup directory removed
      // regardless of whether the resulting kill actually confirmed the
      // cgroup empty. Report the stronger unconfirmed-stop refusal instead,
      // matching every other path below, and leave the directory in place
      // (the outer wrapper keeps it tracked based on this same reason).
      return {
        ok: false,
        reason: "descendants_not_confirmed_stopped",
        detail: `Spawn failed asynchronously (${asyncSpawnError.current.message}) and the resulting kill did not leave the cgroup (${cgroup.dir}) confirmed empty within the confirmation window; a descendant may still be running.`,
      };
    }
    removeCgroupDirectory(cgroup.dir);
    return { ok: false, reason: "bwrap_unavailable", detail: `Spawn failed asynchronously: ${asyncSpawnError.current.message}` };
  }

  // A fast OOM-kill (observed in testing: a kill within tens of
  // milliseconds, well under one cpuPollIntervalMs) can resolve `exited`
  // before the memoryMonitor loop's first poll ever runs, leaving
  // `limitHit` unclassified even though the kernel really did OOM-kill the
  // process. Do one last synchronous check here, independent of the
  // monitor loops, so a fast OOM is always classified correctly.
  if (limitHit === null) {
    try {
      const events = fs.readFileSync(path.join(cgroup.dir, "memory.events"), "utf8");
      const match = /^oom_kill (\d+)$/m.exec(events);
      if (match && Number(match[1]) > 0) limitHit = "memory";
    } catch {
      // The cgroup may already be gone; nothing more to classify from here.
    }
  }

  // Whether the process exited on its own or was killed above, confirm
  // every descendant is actually gone before this function returns: a
  // caller that deletes workspace data right after `await run(...)` must
  // never race a surviving child (the fact this module exists to fix).
  const descendantsConfirmedStopped = await killCgroupAndWait(cgroup.dir);
  // MON-1582: only physically remove the cgroup directory once its
  // descendants are actually confirmed gone — removing it regardless, as
  // before, raced an unconfirmed (possibly still-alive) descendant purely
  // on disk cleanup, on top of the outer wrapper's own active-set bug.
  if (descendantsConfirmedStopped) removeCgroupDirectory(cgroup.dir);

  return buildFinishedRunResult(
    descendantsConfirmedStopped,
    cgroup.dir,
    {
      exitCode: result.code,
      signal: result.signal,
      limitHit,
      wallClockMs: Date.now() - startedAt,
    },
    cpuAccountingUnavailable,
    diskAccountingUnavailable,
  );
}

/**
 * Stops and confirms every currently in-flight run's cgroup within
 * timeoutMs. A caller that must never let data tied to a run be deleted
 * (e.g. its snapshot workspace, see archify-snapshot-store.ts's
 * drainArchifySnapshotsGracefully) calls this before doing so. Returns
 * false if any cgroup could not be confirmed empty before the budget ran
 * out: the caller must then treat that descendant as possibly still alive
 * (MON-1560, closing the gap behind snapshot-store.ts's
 * `process.on("exit")` purge for an *orderly* shutdown, where — unlike the
 * "exit" event — an async wait is actually available).
 */
export async function drainActiveArchifyExecutorRuns(timeoutMs = 5_000): Promise<boolean> {
  const dirs = [...activeCgroupDirectories];
  if (dirs.length === 0) return true;
  const results = await Promise.all(dirs.map((dir) => killCgroupAndWait(dir, timeoutMs)));
  return results.every(Boolean);
}

/**
 * Non-destructive peek (MON-1582): true iff any archify-executor run is
 * currently in flight with its cgroup not yet confirmed empty. Unlike
 * drainActiveArchifyExecutorRuns, this never writes cgroup.kill. A caller
 * that must only defer a decision rather than force an unrelated kill just
 * to make it — e.g. archify-snapshot.ts refusing to delete a snapshot
 * directory while some run, anywhere, is still unconfirmed — uses this
 * instead.
 */
export function hasActiveArchifyExecutorRuns(): boolean {
  return activeCgroupDirectories.size > 0;
}

/**
 * Synchronous, best-effort (MON-1582): writes cgroup.kill to every
 * currently tracked cgroup without waiting for confirmation. Exists for
 * contexts where only strictly synchronous code can run (Node's "exit"
 * event — see archify-snapshot-store.ts's exit hook). It cannot prove a
 * descendant is dead the way killCgroupAndWait can, but writing
 * cgroup.kill is strictly better than assuming one is dead and deleting
 * data out from under it without ever trying to stop it first.
 */
export function killAllActiveArchifyExecutorCgroupsBestEffortSync(): void {
  for (const dir of activeCgroupDirectories) {
    try {
      fs.writeFileSync(path.join(dir, "cgroup.kill"), "1");
    } catch {
      // Best effort only; same posture as killCgroupAndWait's own write.
    }
  }
}

/** Test-only: direct visibility into which cgroups a drain would currently act on. */
export function getActiveArchifyExecutorCgroupDirectoriesForTests(): string[] {
  return [...activeCgroupDirectories];
}

/** Test-only: registers a plain directory as "active" without a real run, to exercise drainActiveArchifyExecutorRuns. */
export function registerActiveArchifyExecutorCgroupDirectoryForTests(cgroupDir: string): void {
  activeCgroupDirectories.add(cgroupDir);
}

/** Test-only: clears the active-run registry between tests. */
export function resetArchifyExecutorActiveCgroupsForTests(): void {
  activeCgroupDirectories.clear();
}

/**
 * Fail-closed decision for the "could not confirm the sandboxed process
 * entered its cgroup" path: kills and confirms via cgroup.kill +
 * waitForCgroupEmpty before the cgroup directory is ever removed, instead
 * of removing it immediately on the assumption that a SIGKILL of the single
 * parent handle was enough (MON-1560). An unconfirmed stop is reported as
 * the stronger `descendants_not_confirmed_stopped` refusal rather than the
 * generic `cgroup_delegation_unavailable` one, matching
 * buildFinishedRunResult's posture below.
 */
async function refuseCgroupAttachFailure(cgroupDir: string, confirmTimeoutMs = 5_000): Promise<ArchifyExecutorRunResult> {
  const descendantsConfirmedStopped = await killCgroupAndWait(cgroupDir, confirmTimeoutMs);
  if (!descendantsConfirmedStopped) {
    // MON-1582: do not remove the cgroup directory here — a descendant may
    // still be alive inside it. The caller (runArchifyIsolatedExecutor)
    // keeps this directory tracked in activeCgroupDirectories based on
    // this exact reason, so a later drain can retry instead of a cleanup
    // pass silently forgetting a possibly-live descendant.
    return {
      ok: false,
      reason: "descendants_not_confirmed_stopped",
      detail: `Could not confirm the sandboxed process entered its cgroup, and the resulting SIGKILL did not leave the cgroup (${cgroupDir}) confirmed empty within the confirmation window; a descendant may still be running.`,
    };
  }
  removeCgroupDirectory(cgroupDir);
  return { ok: false, reason: "cgroup_delegation_unavailable", detail: "Could not confirm the sandboxed process is in its cgroup." };
}

/** Test-only: exercises refuseCgroupAttachFailure's confirm-then-decide logic directly, without spawning anything or needing real cgroup v2 delegation. */
export function refuseCgroupAttachFailureForTests(cgroupDir: string, confirmTimeoutMs = 5_000): Promise<ArchifyExecutorRunResult> {
  return refuseCgroupAttachFailure(cgroupDir, confirmTimeoutMs);
}

/**
 * Shapes the final result once the sandboxed process has exited and its
 * cgroup has been given a last chance to confirm every descendant is gone.
 * MON-1540 (security review MON-1546): this used to always return
 * `ok: true` here, with `descendantsConfirmedStopped` as a boolean a caller
 * could silently ignore — exactly the race this module exists to close (a
 * caller deleting workspace data while a descendant might still be alive;
 * see the file header / snapshot-store.ts:477). Fail closed instead: an
 * unconfirmed stop is reported as a refusal, not a success with a flag.
 */
function buildFinishedRunResult(
  descendantsConfirmedStopped: boolean,
  cgroupDir: string,
  exitInfo: { exitCode: number | null; signal: NodeJS.Signals | null; limitHit: ArchifyExecutorLimitHit; wallClockMs: number },
  cpuAccountingUnavailable = false,
  diskAccountingUnavailable = false,
): ArchifyExecutorRunResult {
  if (!descendantsConfirmedStopped) {
    return {
      ok: false,
      reason: "descendants_not_confirmed_stopped",
      detail: `cgroup.kill did not leave the cgroup (${cgroupDir}) confirmed empty within the confirmation window; a descendant may still be running. Refusing to report success so no caller deletes data assuming the process tree is gone.`,
    };
  }
  return {
    ok: true,
    exitCode: exitInfo.exitCode,
    signal: exitInfo.signal,
    limitHit: exitInfo.limitHit,
    wallClockMs: exitInfo.wallClockMs,
    descendantsConfirmedStopped: true,
    cpuAccountingUnavailable,
    diskAccountingUnavailable,
  };
}

/**
 * Test-only: exercises buildFinishedRunResult's ok:true/ok:false decision
 * directly, without spawning anything or needing real cgroup v2
 * delegation. Proves the MON-1540/MON-1546 fix: an unconfirmed stop must
 * resolve `ok: false` with an explicit reason, never `ok: true` with
 * `descendantsConfirmedStopped: false`. Also proves the MON-1560
 * `cpuAccountingUnavailable` pass-through.
 */
export function buildFinishedRunResultForTests(
  descendantsConfirmedStopped: boolean,
  cgroupDir: string,
  exitInfo: { exitCode: number | null; signal: NodeJS.Signals | null; limitHit: ArchifyExecutorLimitHit; wallClockMs: number },
  cpuAccountingUnavailable = false,
  diskAccountingUnavailable = false,
): ArchifyExecutorRunResult {
  return buildFinishedRunResult(descendantsConfirmedStopped, cgroupDir, exitInfo, cpuAccountingUnavailable, diskAccountingUnavailable);
}
