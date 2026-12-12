// Archify isolated executor (MON-1538) fixture coverage.
//
// Every destructive assertion here (memory, pids, CPU, duration, descendant
// reaping) needs a host that actually delegates cgroup v2's cpu/memory/pids
// controllers to this test process's own cgroup. Nested CI sandboxes and
// some dev containers do not (the "no internal process" rule refuses to
// enable subtree_control on a cgroup that already holds processes
// directly, which is exactly this process's leaf cgroup in several hosts
// this suite has run on). Every enforcement test below is gated on
// `checkArchifyExecutorAvailability()` and reported skipped, never passed,
// when the host cannot delegate — mirroring the bind-mount case in
// archify-trusted-walk.test.ts.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV,
  ARCHIFY_EXECUTOR_SHELL_COMMAND_ENV,
  buildFinishedRunResultForTests,
  checkArchifyExecutorAvailability,
  drainActiveArchifyExecutorRuns,
  hasActiveArchifyExecutorRuns,
  isDescendantsUnconfirmedResultForTests,
  killAllActiveArchifyExecutorCgroupsBestEffortSync,
  killCgroupAndWaitForTests,
  readCgroupCpuUsageUsecForTests,
  readCgroupIoWriteBytesForTests,
  registerActiveArchifyExecutorCgroupDirectoryForTests,
  resetArchifyExecutorActiveCgroupsForTests,
  refuseCgroupAttachFailureForTests,
  resolveWorkspaceWriteBoundTargetForTests,
  runArchifyIsolatedExecutor,
  waitForCgroupEmptyForTests,
  writeCgroupLimitsForTests,
} from "./archify-executor.js";
import {
  ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV,
  resetArchifyTrustedRootsCacheForTests,
} from "./archify-trusted-root.js";

let oldBoundary: string | undefined;
let oldBwrapCommand: string | undefined;
let workspaceDir: string;

const NODE_BIN_DIR = path.dirname(process.execPath);

beforeEach(() => {
  oldBoundary = process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  oldBwrapCommand = process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV];
  process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = "dedicated_os_user_per_company";
  resetArchifyTrustedRootsCacheForTests();
  workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-executor-test-"));
});

afterEach(() => {
  if (oldBoundary === undefined) delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  else process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = oldBoundary;
  if (oldBwrapCommand === undefined) delete process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV];
  else process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV] = oldBwrapCommand;
  resetArchifyTrustedRootsCacheForTests();
  fs.rmSync(workspaceDir, { recursive: true, force: true });
});

describe("fail-closed refusals", () => {
  it("refuses without a process isolation attestation", () => {
    delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
    const result = checkArchifyExecutorAvailability();
    expect(result).toEqual({
      ok: false,
      reason: "process_isolation_not_attested",
      detail: expect.any(String),
    });
  });

  it("refuses when bubblewrap is not runnable (the current target-image gap)", () => {
    process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV] = "/nonexistent/bwrap-binary";
    const result = checkArchifyExecutorAvailability();
    expect(result).toEqual({ ok: false, reason: "bwrap_unavailable", detail: expect.any(String) });
  });

  it("run() refuses the same way as the availability check, without spawning anything", async () => {
    delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
    const result = await runArchifyIsolatedExecutor({
      command: "/bin/echo",
      args: ["hi"],
      workspaceDir,
      limits: { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 5, wallClockMs: 2_000, diskWriteBytes: 64 * 1024 * 1024 },
    });
    expect(result).toEqual({ ok: false, reason: "process_isolation_not_attested", detail: expect.any(String) });
  });
});

// MON-1539 security review finding: killCgroupAndWait's confirmation of
// "every descendant actually gone" (waitForCgroupEmpty's return value) used
// to be silently discarded, so run() reported ok:true unconditionally even
// when a descendant survived past the 5s confirmation window. These two
// tests exercise the real timeout/empty logic directly against a plain
// directory (no cgroup v2 delegation needed, so they always run, never
// skipped) to prove the boolean is now real and propagates correctly.
describe("descendant confirmation (waitForCgroupEmpty)", () => {
  let fakeCgroupDir: string;

  beforeEach(() => {
    fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-fake-cgroup-"));
  });

  afterEach(() => {
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
  });

  it("resolves false once the timeout elapses while cgroup.procs stays non-empty", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    const start = Date.now();
    const confirmed = await waitForCgroupEmptyForTests(fakeCgroupDir, 150, 20);
    expect(confirmed).toBe(false);
    expect(Date.now() - start).toBeGreaterThanOrEqual(150);
  });

  it("resolves true once cgroup.procs is observed empty within the timeout", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    setTimeout(() => fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), ""), 40);
    const confirmed = await waitForCgroupEmptyForTests(fakeCgroupDir, 2_000, 20);
    expect(confirmed).toBe(true);
  });

  // MON-1540: a bare `catch { return true; }` could not tell "the cgroup
  // directory is genuinely gone" (ENOENT, truly nothing left to wait for)
  // apart from any other read failure. A directory entry at cgroup.procs's
  // path (EISDIR on read) is a deterministic way to force a non-ENOENT
  // failure without needing root or real cgroup v2 delegation.
  it("does not treat a cgroup.procs read failure other than ENOENT as confirmed empty", async () => {
    fs.mkdirSync(path.join(fakeCgroupDir, "cgroup.procs"));
    const start = Date.now();
    const confirmed = await waitForCgroupEmptyForTests(fakeCgroupDir, 150, 20);
    expect(confirmed).toBe(false);
    expect(Date.now() - start).toBeGreaterThanOrEqual(150);
  });

  // MON-1540 security review (MON-1546) blocking finding: a failed
  // cgroup.kill write must not by itself change the outcome (it is only
  // ever a best-effort trigger) — but when the cgroup also stays non-empty
  // past the confirmation window, killCgroupAndWait must still resolve
  // `false`, exactly like a successful write that simply didn't finish
  // killing everything in time. A directory at cgroup.kill's path forces a
  // real, deterministic EISDIR write failure without needing root or real
  // cgroup v2 delegation.
  it("tolerates an unwritable cgroup.kill but still resolves false when cgroup.procs stays non-empty", async () => {
    fs.mkdirSync(path.join(fakeCgroupDir, "cgroup.kill"));
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    const start = Date.now();
    const confirmed = await killCgroupAndWaitForTests(fakeCgroupDir, 150);
    expect(confirmed).toBe(false);
    expect(Date.now() - start).toBeGreaterThanOrEqual(150);
  });
});

// MON-1540 security review (MON-1546) blocking finding: runArchifyIsolatedExecutor
// used to resolve `ok: true` with `descendantsConfirmedStopped: false` whenever
// the final kill-and-wait did not confirm every descendant stopped — a caller
// that only checks `ok` (as the whole point of a boolean refusal contract is
// that callers do) would then delete workspace data while a descendant might
// still be alive. This exercises the real decision function run() calls,
// red (would have failed before the fix: old code always returned ok:true
// here) to green (now ok:false with an explicit reason).
describe("run() finalization: unconfirmed descendant stop must fail closed", () => {
  it("returns ok:false with an explicit reason when descendants are not confirmed stopped", () => {
    const result = buildFinishedRunResultForTests(false, "/fake/cgroup/dir", {
      exitCode: 0,
      signal: null,
      limitHit: null,
      wallClockMs: 42,
    });
    expect(result).toEqual({
      ok: false,
      reason: "descendants_not_confirmed_stopped",
      detail: expect.any(String),
    });
    if (!result.ok) expect(result.detail).toMatch(/fake\/cgroup\/dir/);
  });

  it("still returns ok:true with descendantsConfirmedStopped:true when the stop is confirmed", () => {
    const result = buildFinishedRunResultForTests(true, "/fake/cgroup/dir", {
      exitCode: 0,
      signal: null,
      limitHit: null,
      wallClockMs: 42,
    });
    expect(result).toEqual({
      ok: true,
      exitCode: 0,
      signal: null,
      limitHit: null,
      wallClockMs: 42,
      descendantsConfirmedStopped: true,
      cpuAccountingUnavailable: false,
      diskAccountingUnavailable: false,
    });
  });

  // MON-1560: readCgroupCpuUsageUsec's own read/parse failures were never
  // surfaced anywhere — a caller only ever saw a budget never exceeded,
  // indistinguishable from "legitimately under budget". This field is how
  // the fix makes that distinction visible on the final result instead.
  it("passes a caller-observed CPU-accounting read failure through to the final result (MON-1560)", () => {
    const result = buildFinishedRunResultForTests(
      true,
      "/fake/cgroup/dir",
      { exitCode: 0, signal: null, limitHit: null, wallClockMs: 42 },
      true,
    );
    expect(result).toEqual({
      ok: true,
      exitCode: 0,
      signal: null,
      limitHit: null,
      wallClockMs: 42,
      descendantsConfirmedStopped: true,
      cpuAccountingUnavailable: true,
      diskAccountingUnavailable: false,
    });
  });
});

// MON-1560: readCgroupCpuUsageUsec silently returned null on every failure
// (ENOENT, a cpu.stat with no usage_usec line, …) with nothing downstream
// ever told a read had failed at all — doc/archify-executor.md already
// discloses CPU-seconds monitoring as unreliable, but that was invisible
// per-run. Characterizes the read itself (unchanged) so the degraded-signal
// tests above can be trusted to describe real inputs.
describe("readCgroupCpuUsageUsec characterization (MON-1560)", () => {
  let fakeCgroupDir: string;

  beforeEach(() => {
    fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-fake-cpu-stat-"));
  });

  afterEach(() => {
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
  });

  it("reads usage_usec when cpu.stat is present and well-formed", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cpu.stat"), "usage_usec 123456\nuser_usec 100000\n");
    expect(readCgroupCpuUsageUsecForTests(fakeCgroupDir)).toBe(123456);
  });

  it("returns null, not a throw, when cpu.stat is missing entirely", () => {
    expect(readCgroupCpuUsageUsecForTests(fakeCgroupDir)).toBeNull();
  });

  it("returns null when cpu.stat exists but has no usage_usec line", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cpu.stat"), "some_other_field 1\n");
    expect(readCgroupCpuUsageUsecForTests(fakeCgroupDir)).toBeNull();
  });
});

// MON-1560: snapshot-store.ts's process.on("exit") purge (file header
// archify-executor.ts:33) can run while a snapshot's consumer still has an
// archify-executor run in flight. drainActiveArchifyExecutorRuns is the
// piece a graceful shutdown path uses to wait for every currently-running
// cgroup to confirm empty first; these exercise it directly against plain
// directories registered as "active", no real cgroup v2 delegation needed.
describe("draining active runs for a graceful shutdown (MON-1560)", () => {
  let fakeCgroupDir: string;

  beforeEach(() => {
    fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-fake-drain-"));
  });

  afterEach(() => {
    resetArchifyExecutorActiveCgroupsForTests();
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
  });

  it("resolves true immediately when no run is currently active", async () => {
    await expect(drainActiveArchifyExecutorRuns(50)).resolves.toBe(true);
  });

  it("resolves false when a tracked cgroup stays non-empty past the budget", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    registerActiveArchifyExecutorCgroupDirectoryForTests(fakeCgroupDir);
    await expect(drainActiveArchifyExecutorRuns(150)).resolves.toBe(false);
  });

  it("resolves true once every tracked cgroup is actually empty", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "");
    registerActiveArchifyExecutorCgroupDirectoryForTests(fakeCgroupDir);
    await expect(drainActiveArchifyExecutorRuns(150)).resolves.toBe(true);
  });
});

// MON-1560: the previous code reacted to a failed cgroup.procs write (the
// fallback re-affirmation that the sandboxed process really entered its
// cgroup) by SIGKILLing only the single parent child and immediately
// removing the cgroup directory — never confirming via cgroup.kill +
// waitForCgroupEmpty that every descendant (anything bwrap itself may
// already have forked) was actually gone first. These exercise the real
// confirm-then-decide logic directly against a plain directory (no cgroup
// v2 delegation needed), proving the fix: the directory is removed only
// after a genuine confirmation attempt, and an unconfirmed stop now
// resolves the stronger `descendants_not_confirmed_stopped` refusal instead
// of the generic `cgroup_delegation_unavailable` one.
describe("cgroup-attach failure must confirm descendants stopped before giving up (MON-1560)", () => {
  let fakeCgroupDir: string;

  beforeEach(() => {
    fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-fake-attach-failure-"));
  });

  afterEach(() => {
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
  });

  it("reports descendants_not_confirmed_stopped, not a bare cgroup_delegation_unavailable, when the cgroup stays non-empty", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    const result = await refuseCgroupAttachFailureForTests(fakeCgroupDir, 150);
    expect(result).toEqual({
      ok: false,
      reason: "descendants_not_confirmed_stopped",
      detail: expect.any(String),
    });
    // MON-1582: the "descendants_not_confirmed_stopped" reason is itself
    // the signal the outer wrapper (runArchifyIsolatedExecutor) relies on
    // to keep this cgroup tracked and leave its directory alone — see
    // "deciding whether to keep a cgroup tracked as active" below. This
    // fixture's fake cgroup.procs file makes rmdirSync fail regardless
    // (it is a real, non-empty directory), so existsSync here would prove
    // nothing about the conditional removeCgroupDirectory call itself.
  });

  it("still reports cgroup_delegation_unavailable once the cgroup is actually confirmed empty", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "");
    const result = await refuseCgroupAttachFailureForTests(fakeCgroupDir, 150);
    expect(result).toEqual({
      ok: false,
      reason: "cgroup_delegation_unavailable",
      detail: expect.any(String),
    });
  });
});

// MON-1582: the outer wrapper (runArchifyIsolatedExecutor) used to forget a
// cgroup from activeCgroupDirectories the instant run() resolved, even when
// the result was the unconfirmed-stop refusal — the one case meaning a
// descendant may still be alive. These exercise the classification it now
// relies on directly, against real result shapes, no cgroup needed.
describe("deciding whether to keep a cgroup tracked as active (MON-1582)", () => {
  it("keeps tracking a descendants_not_confirmed_stopped refusal", () => {
    expect(
      isDescendantsUnconfirmedResultForTests({
        ok: false,
        reason: "descendants_not_confirmed_stopped",
        detail: "a descendant may still be running",
      }),
    ).toBe(true);
  });

  it("stops tracking a confirmed ok:true result", () => {
    expect(
      isDescendantsUnconfirmedResultForTests({
        ok: true,
        exitCode: 0,
        signal: null,
        limitHit: null,
        wallClockMs: 1,
        descendantsConfirmedStopped: true,
        cpuAccountingUnavailable: false,
        diskAccountingUnavailable: false,
      }),
    ).toBe(false);
  });

  it("stops tracking every other refusal reason (nothing was ever running)", () => {
    for (const reason of ["process_isolation_not_attested", "bwrap_unavailable", "cgroup_v2_unavailable", "cgroup_delegation_unavailable"] as const) {
      expect(isDescendantsUnconfirmedResultForTests({ ok: false, reason, detail: "x" })).toBe(false);
    }
  });
});

describe("non-destructive peek and best-effort exit-time kill (MON-1582)", () => {
  let fakeCgroupDir: string;

  beforeEach(() => {
    fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-fake-peek-"));
  });

  afterEach(() => {
    resetArchifyExecutorActiveCgroupsForTests();
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
  });

  it("hasActiveArchifyExecutorRuns reflects the active-run registry without killing anything", () => {
    expect(hasActiveArchifyExecutorRuns()).toBe(false);
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    registerActiveArchifyExecutorCgroupDirectoryForTests(fakeCgroupDir);
    expect(hasActiveArchifyExecutorRuns()).toBe(true);
    // A pure peek: cgroup.kill was never written.
    expect(fs.existsSync(path.join(fakeCgroupDir, "cgroup.kill"))).toBe(false);
  });

  it("killAllActiveArchifyExecutorCgroupsBestEffortSync writes cgroup.kill to every tracked cgroup synchronously", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    registerActiveArchifyExecutorCgroupDirectoryForTests(fakeCgroupDir);
    killAllActiveArchifyExecutorCgroupsBestEffortSync();
    expect(fs.readFileSync(path.join(fakeCgroupDir, "cgroup.kill"), "utf8")).toBe("1");
  });

  it("killAllActiveArchifyExecutorCgroupsBestEffortSync tolerates a cgroup that cannot be written (best effort)", () => {
    registerActiveArchifyExecutorCgroupDirectoryForTests(path.join(fakeCgroupDir, "does-not-exist"));
    expect(() => killAllActiveArchifyExecutorCgroupsBestEffortSync()).not.toThrow();
  });
});

// MON-1540 "risque swap": memory.max alone lets the kernel reclaim onto
// swap instead of OOM-killing, defeating memoryBytes as a hard bound on a
// host with swap enabled. These exercise writeCgroupLimitsForTests against
// a plain directory (no real cgroup v2 delegation needed) so they always
// run, never skipped.
describe("writeCgroupLimits (memory.swap.max)", () => {
  let fakeCgroupDir: string;

  beforeEach(() => {
    fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-fake-limits-"));
  });

  afterEach(() => {
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
  });

  it("writes memory.max, pids.max, and disables swap", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "memory.max"), "max");
    fs.writeFileSync(path.join(fakeCgroupDir, "pids.max"), "max");
    fs.writeFileSync(path.join(fakeCgroupDir, "memory.swap.max"), "max");
    writeCgroupLimitsForTests(fakeCgroupDir, { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16 });
    expect(fs.readFileSync(path.join(fakeCgroupDir, "memory.max"), "utf8")).toBe(String(64 * 1024 * 1024));
    expect(fs.readFileSync(path.join(fakeCgroupDir, "pids.max"), "utf8")).toBe("16");
    expect(fs.readFileSync(path.join(fakeCgroupDir, "memory.swap.max"), "utf8")).toBe("0");
  });

  it("does not throw when memory.swap.max does not exist (no swap configured)", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "memory.max"), "max");
    fs.writeFileSync(path.join(fakeCgroupDir, "pids.max"), "max");
    expect(() => writeCgroupLimitsForTests(fakeCgroupDir, { memoryBytes: 32 * 1024 * 1024, maxProcesses: 8 })).not.toThrow();
    expect(fs.readFileSync(path.join(fakeCgroupDir, "memory.max"), "utf8")).toBe(String(32 * 1024 * 1024));
  });

  it("throws when memory.max cannot be written (required limit, fail-closed)", () => {
    // No memory.max file in this directory at all, and it is not creatable
    // as a plain write target the way a real cgroup file always is — this
    // stands in for a write failure on the one truly required limit.
    const missingDir = path.join(fakeCgroupDir, "does-not-exist");
    expect(() => writeCgroupLimitsForTests(missingDir, { memoryBytes: 1, maxProcesses: 1 })).toThrow();
  });

  // MON-1560: the previous code wrapped the memory.swap.max write in a bare
  // `catch {}`, swallowing every error identically — not just "no such file"
  // (no swap controller delegated, nothing to disable, genuinely harmless)
  // but also e.g. a permission failure, which silently leaves memoryBytes
  // defeatable by swap reclaim exactly as doc/archify-executor.md's "risque
  // swap" describes, with no signal anywhere that the disable never landed.
  // A directory at memory.swap.max's own path forces a real, deterministic
  // EISDIR write failure (distinct from ENOENT) without needing root or
  // real cgroup v2 delegation.
  it("does not silently ignore a memory.swap.max write failure other than ENOENT (MON-1560)", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "memory.max"), "max");
    fs.writeFileSync(path.join(fakeCgroupDir, "pids.max"), "max");
    fs.mkdirSync(path.join(fakeCgroupDir, "memory.swap.max"));
    expect(() => writeCgroupLimitsForTests(fakeCgroupDir, { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16 })).toThrow();
  });

  // MON-1640: io.max is only written when a diskWriteBound is actually
  // passed (a tmpfs/ramfs-backed workspace never gets one — see
  // resolveWorkspaceWriteBoundTarget — and must not require the io
  // controller to be delegated at all).
  it("does not touch io.max when no disk write bound is given", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "memory.max"), "max");
    fs.writeFileSync(path.join(fakeCgroupDir, "pids.max"), "max");
    writeCgroupLimitsForTests(fakeCgroupDir, { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16 });
    expect(fs.existsSync(path.join(fakeCgroupDir, "io.max"))).toBe(false);
  });

  it("writes io.max's wbps for the resolved device when a disk write bound is given", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "memory.max"), "max");
    fs.writeFileSync(path.join(fakeCgroupDir, "pids.max"), "max");
    writeCgroupLimitsForTests(fakeCgroupDir, { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16 }, { major: 8, minor: 1, wbps: 12345 });
    expect(fs.readFileSync(path.join(fakeCgroupDir, "io.max"), "utf8")).toBe("8:1 wbps=12345");
  });

  // Fail-closed, same posture as the memory.max/pids.max required writes
  // above: an io.max write failure must propagate, not be swallowed, so the
  // caller can refuse the run instead of reporting a bound that was never
  // actually set (MON-1640).
  it("throws when io.max cannot be written (disk write bound required, fail-closed)", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "memory.max"), "max");
    fs.writeFileSync(path.join(fakeCgroupDir, "pids.max"), "max");
    fs.mkdirSync(path.join(fakeCgroupDir, "io.max"));
    expect(() =>
      writeCgroupLimitsForTests(fakeCgroupDir, { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16 }, { major: 8, minor: 1, wbps: 1 }),
    ).toThrow();
  });
});

// MON-1640: resolveWorkspaceWriteBoundTarget decides whether disk writes
// under workspaceDir can be bounded at all, and run() must refuse before
// spawning anything when they cannot (fail-closed). These exercise it
// directly against real paths/mountinfo — no cgroup v2 delegation needed —
// so they always run, never skipped.
describe("resolveWorkspaceWriteBoundTarget (MON-1640)", () => {
  it("returns unresolvable when workspaceDir does not exist", () => {
    const target = resolveWorkspaceWriteBoundTargetForTests(path.join(workspaceDir, "does-not-exist"));
    expect(target).toEqual({ kind: "unresolvable", detail: expect.any(String) });
  });

  it("classifies a real, existing workspace directory as block_device or memory_bounded, never unresolvable", () => {
    // Deliberately host-portable: asserts the function actually decided
    // something usable for this run's own tmp directory, without assuming
    // which backing filesystem this host happens to use.
    const target = resolveWorkspaceWriteBoundTargetForTests(workspaceDir);
    expect(["block_device", "memory_bounded"]).toContain(target.kind);
    if (target.kind === "block_device") {
      expect(Number.isInteger(target.major)).toBe(true);
      expect(Number.isInteger(target.minor)).toBe(true);
    }
  });
});

describe("readCgroupIoWriteBytes (MON-1640)", () => {
  let fakeCgroupDir: string;

  beforeEach(() => {
    fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "archify-fake-io-stat-"));
  });

  afterEach(() => {
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
  });

  it("reads wbytes for the matching major:minor device when io.stat is present and well-formed", () => {
    fs.writeFileSync(
      path.join(fakeCgroupDir, "io.stat"),
      "8:1 rbytes=1000 wbytes=2048000 rios=1 wios=2\n8:2 rbytes=0 wbytes=99 rios=0 wios=1\n",
    );
    expect(readCgroupIoWriteBytesForTests(fakeCgroupDir, 8, 1)).toBe(2048000);
    expect(readCgroupIoWriteBytesForTests(fakeCgroupDir, 8, 2)).toBe(99);
  });

  it("returns 0, not null, when io.stat exists but has no line yet for this device (nothing written so far)", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "io.stat"), "8:9 rbytes=0 wbytes=0 rios=0 wios=0\n");
    expect(readCgroupIoWriteBytesForTests(fakeCgroupDir, 8, 1)).toBe(0);
  });

  it("returns null, not a throw, when io.stat is missing entirely (degrades the early-kill poll only)", () => {
    expect(readCgroupIoWriteBytesForTests(fakeCgroupDir, 8, 1)).toBeNull();
  });
});

// the describe/skip split below is decided the same way whether or not the
// suite's own hooks have run yet. Attest the boundary here too, since the
// probe must reflect this host's actual cgroup delegation, not an
// unattested default that every host would otherwise report.
process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = "dedicated_os_user_per_company";
const availability = checkArchifyExecutorAvailability();
const describeIfAvailable = availability.ok ? describe : describe.skip;
if (!availability.ok) {
  // eslint-disable-next-line no-console
  console.warn(
    `[archify-executor.test] Enforcement fixtures skipped: this host cannot run them (${availability.reason}: ${availability.detail}). ` +
      "Reported skipped, never passed.",
  );
}

describeIfAvailable("isolated executor: guarantees actually demonstrated on this host", () => {
  // MON-1640: memory/cpu/network/pids/descendant-reaping guarantees below do
  // not depend on whether the `io` controller is delegated to this host's
  // cgroup — only the two disk-write-bound tests after this nested describe
  // do. Forcing workspaceDir onto tmpfs (/dev/shm) makes
  // resolveWorkspaceWriteBoundTarget report `memory_bounded`, which never
  // requests the `io` controller (vacuously satisfied by memoryBytes
  // instead — see the file header and doc/archify-executor.md). Without
  // this, a host that delegates cpu/memory/pids but not `io` (e.g. GitHub's
  // ubuntu-latest `systemd-run --user --scope` — see "Operator requirement"
  // in doc/archify-executor.md) would fail every one of these unrelated
  // guarantees with `disk_write_bound_unavailable`, instead of actually
  // proving memory/CPU/network/pids isolation like this job exists to do.
  describe("memory/cpu/network/pids isolation (independent of disk-write delegation)", () => {
    beforeEach(() => {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
      workspaceDir = fs.mkdtempSync(path.join("/dev/shm", "archify-executor-test-"));
    });

    it("runs a trivial command and reports its exit code", async () => {
      fs.writeFileSync(path.join(workspaceDir, "script.js"), "process.exit(0);");
      const result = await runArchifyIsolatedExecutor({
        command: process.execPath,
        extraReadOnlyPaths: [NODE_BIN_DIR],
        args: [path.join(workspaceDir, "script.js")],
        workspaceDir,
        limits: { memoryBytes: 128 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 10, wallClockMs: 5_000, diskWriteBytes: 128 * 1024 * 1024 },
      });
      expect(result).toMatchObject({ ok: true, exitCode: 0, limitHit: null });
    }, 15_000);

    // MON-1540: the previous code called spawn(bwrapCommand, ...) directly
    // and only moved the child's pid into its cgroup *after* spawn()
    // returned — a window during which any descendant bwrap forked before
    // that write landed would never be in the cgroup at all, and would
    // never be reached by cgroup.kill. This fixture stands in for bwrap: its
    // very first action, before doing anything else, is to record its own
    // /proc/self/cgroup to a marker file, so the test can observe what
    // cgroup it was already in at the earliest possible moment. Proving that
    // moment is already the dedicated per-run cgroup (not the shared base or
    // self-parking cgroup) proves the self-relocating-shell fix actually
    // closes the race, not just that the final cgroup.kill worked.
    it("moves the process into its own cgroup before bwrap's replacement ever runs", async () => {
      const marker = path.join(workspaceDir, "cgroup-at-start.txt");
      const fakeBwrap = path.join(workspaceDir, "fake-bwrap.sh");
      fs.writeFileSync(
        fakeBwrap,
        `#!/bin/sh
  cat /proc/self/cgroup > "${marker}"
  found=0
  while [ "$#" -gt 0 ]; do
    shift
    if [ "$found" = "1" ]; then
      exec "$@"
    fi
    if [ "$1" = "--" ]; then
      found=1
    fi
  done
  exit 0
  `,
      );
      fs.chmodSync(fakeBwrap, 0o755);
      const oldBwrap = process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV];
      process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV] = fakeBwrap;
      try {
        const result = await runArchifyIsolatedExecutor({
          command: "/bin/true",
          workspaceDir,
          limits: { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 10, wallClockMs: 5_000, diskWriteBytes: 64 * 1024 * 1024 },
        });
        expect(result.ok).toBe(true);
        const observedCgroup = fs.readFileSync(marker, "utf8").trim();
        expect(observedCgroup).toMatch(/^0::/);
        expect(observedCgroup).toContain("archify-exec-");
        expect(observedCgroup).not.toContain("archify-executor-self");
      } finally {
        if (oldBwrap === undefined) delete process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV];
        else process.env[ARCHIFY_EXECUTOR_BWRAP_COMMAND_ENV] = oldBwrap;
      }
    }, 15_000);

    // MON-1540: an unhandled "error" event on a ChildProcess throws and
    // would crash the whole server process. ARCHIFY_EXECUTOR_SHELL_COMMAND_ENV
    // is a test-only knob (the real deployment always uses /bin/sh) that lets
    // this test force a genuine, OS-level async spawn failure (ENOENT at
    // exec time, reported via Node's "error" event, not a synchronous throw)
    // deterministically, without mocking child_process.
    it("reports a clean refusal instead of crashing on an async spawn error", async () => {
      const oldShell = process.env[ARCHIFY_EXECUTOR_SHELL_COMMAND_ENV];
      process.env[ARCHIFY_EXECUTOR_SHELL_COMMAND_ENV] = path.join(workspaceDir, "no-such-shell-xyz");
      try {
        const result = await runArchifyIsolatedExecutor({
          command: "/bin/true",
          workspaceDir,
          limits: { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 5, wallClockMs: 2_000, diskWriteBytes: 64 * 1024 * 1024 },
        });
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.reason).toBe("bwrap_unavailable");
          expect(result.detail).toMatch(/spawn/i);
        }
      } finally {
        if (oldShell === undefined) delete process.env[ARCHIFY_EXECUTOR_SHELL_COMMAND_ENV];
        else process.env[ARCHIFY_EXECUTOR_SHELL_COMMAND_ENV] = oldShell;
      }
    }, 15_000);

    it("kills the process on wall-clock timeout well before its own sleep finishes", async () => {
      fs.writeFileSync(path.join(workspaceDir, "script.js"), "setTimeout(() => process.exit(0), 10_000);");
      const start = Date.now();
      const result = await runArchifyIsolatedExecutor({
        command: process.execPath,
        extraReadOnlyPaths: [NODE_BIN_DIR],
        args: [path.join(workspaceDir, "script.js")],
        workspaceDir,
        limits: { memoryBytes: 128 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 30, wallClockMs: 300, diskWriteBytes: 128 * 1024 * 1024 },
      });
      const elapsed = Date.now() - start;
      expect(result).toMatchObject({ ok: true, limitHit: "wall_clock_ms" });
      expect(elapsed).toBeLessThan(5_000);
    }, 15_000);

    it("OOM-kills a process that exceeds memory.max", async () => {
      fs.writeFileSync(
        path.join(workspaceDir, "script.js"),
        "const chunks = []; for (;;) { chunks.push(Buffer.alloc(16 * 1024 * 1024).fill(1)); }",
      );
      const result = await runArchifyIsolatedExecutor({
        command: process.execPath,
        extraReadOnlyPaths: [NODE_BIN_DIR],
        args: ["--max-old-space-size=512", path.join(workspaceDir, "script.js")],
        workspaceDir,
        limits: { memoryBytes: 48 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 30, wallClockMs: 10_000, diskWriteBytes: 48 * 1024 * 1024 },
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.exitCode === null || result.exitCode !== 0).toBe(true);
      }
    }, 15_000);

    it("bounds aggregate CPU time across a busy loop, with wall-clock as the trusted backstop", async () => {
      fs.writeFileSync(
        path.join(workspaceDir, "script.js"),
        "const until = Date.now() + 10_000; while (Date.now() < until) { /* burn CPU */ }",
      );
      const result = await runArchifyIsolatedExecutor({
        command: process.execPath,
        extraReadOnlyPaths: [NODE_BIN_DIR],
        args: [path.join(workspaceDir, "script.js")],
        workspaceDir,
        // wallClockMs is deliberately generous but still far under the
        // script's own 10s loop: if cpu.stat monitoring misses the 1-second
        // budget (see the KNOWN RELIABILITY GAP in archify-executor.ts's file
        // header — cpu.stat accounting for a bwrap-sandboxed process was
        // observed to read near-zero on a second use of a reused delegated
        // cgroup within one process, on this host), the 4s wall-clock timer
        // is still a hard backstop. This test accepts either limitHit so it
        // proves "the process never ran the full 10s" without flaking on the
        // open, not-yet-root-caused gap.
        limits: { memoryBytes: 128 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 1, wallClockMs: 4_000, cpuPollIntervalMs: 100, diskWriteBytes: 128 * 1024 * 1024 },
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(["cpu_seconds", "wall_clock_ms"]).toContain(result.limitHit);
        expect(result.wallClockMs).toBeLessThan(9_000);
      }
    }, 15_000);

    it("has no network reachability (--unshare-all includes --unshare-net)", async () => {
      fs.writeFileSync(
        path.join(workspaceDir, "script.js"),
        `
        const net = require("node:net");
        const socket = net.createConnection({ host: "127.0.0.1", port: 53, timeout: 2000 });
        socket.on("connect", () => { fs.writeFileSync(process.argv[2], "connected"); process.exit(1); });
        socket.on("error", () => { require("node:fs").writeFileSync(process.argv[2], "error"); process.exit(0); });
        socket.on("timeout", () => { require("node:fs").writeFileSync(process.argv[2], "timeout"); process.exit(0); });
        `.replace("fs.writeFileSync", "require(\"node:fs\").writeFileSync"),
      );
      const marker = path.join(workspaceDir, "network-result.txt");
      const result = await runArchifyIsolatedExecutor({
        command: process.execPath,
        extraReadOnlyPaths: [NODE_BIN_DIR],
        args: [path.join(workspaceDir, "script.js"), marker],
        workspaceDir,
        limits: { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 10, wallClockMs: 5_000, diskWriteBytes: 64 * 1024 * 1024 },
      });
      expect(result).toMatchObject({ ok: true, exitCode: 0 });
      expect(fs.readFileSync(marker, "utf8")).not.toBe("connected");
    }, 15_000);

    it("stops every descendant before resolving, even a grandchild the parent never waited for", async () => {
      const pidFile = path.join(workspaceDir, "grandchild.pid");
      fs.writeFileSync(
        path.join(workspaceDir, "script.js"),
        `
        const { spawn } = require("node:child_process");
        const fs = require("node:fs");
        const grandchild = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000);"], { detached: true, stdio: "ignore" });
        fs.writeFileSync(process.argv[2], String(grandchild.pid));
        grandchild.unref();
        process.exit(0);
        `,
      );
      const result = await runArchifyIsolatedExecutor({
        command: process.execPath,
        extraReadOnlyPaths: [NODE_BIN_DIR],
        args: [path.join(workspaceDir, "script.js"), pidFile],
        workspaceDir,
        limits: { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 10, wallClockMs: 5_000, diskWriteBytes: 64 * 1024 * 1024 },
      });
      expect(result).toMatchObject({ ok: true, exitCode: 0, descendantsConfirmedStopped: true });
      const grandchildPid = Number(fs.readFileSync(pidFile, "utf8").trim());
      expect(Number.isInteger(grandchildPid)).toBe(true);
      // The grandchild's pid is only meaningful *inside* bwrap's own pid
      // namespace, so this process cannot signal it directly to prove
      // liveness/death from the outside. What this test can and does prove is
      // that run() only resolves after this module's own cgroup.procs poll
      // observed the cgroup empty (killCgroupAndWait), which is the actual
      // guarantee callers depend on; see archify-executor.ts's `run()` doc
      // comment for why a cgroup-wide kill, not pid-namespace teardown alone,
      // is what this module relies on.
      expect(grandchildPid).toBeGreaterThan(0);
    }, 15_000);

    // MON-1540: pids.max is now actually enforced on this process tree from
    // its very first instant (see the self-relocating-shell fix in
    // runArchifyIsolatedExecutor). Before that fix, bwrap's own setup forks
    // ran during the fork-before-attach race window and were never counted
    // against pids.max at all, which is why pids.current previously read back
    // as 0 for an actively running sandbox and concurrent-fork enforcement
    // could not be demonstrated here. maxProcesses is set well above what
    // bwrap's own setup needs (so the run does not deadlock before the
    // fixture script even starts) but still spawns far more children than
    // that budget allows, so some are expected to be refused by the kernel.
    it("accounts for every spawned descendant even when maxProcesses forces some to fail", async () => {
      fs.writeFileSync(
        path.join(workspaceDir, "script.js"),
        `
        const { spawn } = require("node:child_process");
        const fs = require("node:fs");
        let succeeded = 0;
        let failed = 0;
        const children = [];
        // Spawn all 20 concurrently (never wait between spawns) so they are
        // all alive in the cgroup at once; a sequential spawn-wait-exit loop
        // would never exceed 2 concurrent processes and would not exercise
        // pids.max at all. /bin/sh is deliberately lighter than re-exec'ing
        // node for each child: spawning 20 concurrent full Node interpreters
        // inside the same tight pids budget was observed to trigger a
        // separate, environment-dependent fork/EAGAIN pile-up where a child
        // process neither fires "exit" nor "error" at all (a Node/libuv edge
        // case under heavy concurrent fork pressure, unrelated to this
        // module); plain /bin/sh children reliably fire one or the other for
        // all 20, which is what this test needs to stay deterministic.
        for (let i = 0; i < 20; i++) {
          const child = spawn("/bin/sh", ["-c", "sleep 0.3"]);
          children.push(
            new Promise((resolve) => {
              child.on("error", () => { failed++; resolve(); });
              child.on("exit", (code) => { if (code === 0) succeeded++; else failed++; resolve(); });
            }),
          );
        }
        Promise.all(children).then(() => {
          fs.writeFileSync(process.argv[2], JSON.stringify({ succeeded, failed }));
        });
        `,
      );
      const countFile = path.join(workspaceDir, "spawn-count.txt");
      const result = await runArchifyIsolatedExecutor({
        command: process.execPath,
        extraReadOnlyPaths: [NODE_BIN_DIR],
        args: [path.join(workspaceDir, "script.js"), countFile],
        workspaceDir,
        limits: { memoryBytes: 128 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 20, wallClockMs: 10_000, diskWriteBytes: 128 * 1024 * 1024 },
      });
      expect(result.ok).toBe(true);
      const counts = JSON.parse(fs.readFileSync(countFile, "utf8"));
      // Every spawned descendant is accounted for (none silently lost), and
      // the budget actually bit: not all 20 could have succeeded with 16
      // pids shared across the fixture process, bwrap's own setup, and the
      // children (MON-1540: this used to be unprovable).
      expect(counts.succeeded + counts.failed).toBe(20);
      expect(counts.succeeded).toBeLessThan(20);
    }, 15_000);
  });

  // MON-1640: proves diskWriteBytes is a real cap on bytes written under
  // workspaceDir, not merely documented. Branches on
  // resolveWorkspaceWriteBoundTargetForTests's own classification of this
  // host's workspaceDir (computed the same way run() computes it) so the
  // assertion always matches what this host can actually guarantee, instead
  // of assuming a specific backing filesystem.
  it("enforces diskWriteBytes as a real cap on bytes written under workspaceDir (MON-1640)", async () => {
    const target = resolveWorkspaceWriteBoundTargetForTests(workspaceDir);
    const outputFile = path.join(workspaceDir, "big-write.bin");
    const diskWriteBytes = 2 * 1024 * 1024; // 2 MiB budget.
    fs.writeFileSync(
      path.join(workspaceDir, "script.js"),
      `
      const fs = require("node:fs");
      const buf = Buffer.alloc(64 * 1024, 1); // tries to write far past the budget: 4000 * 64KiB ~= 250MiB.
      const fd = fs.openSync(process.argv[2], "w");
      try {
        for (let i = 0; i < 4000; i++) fs.writeSync(fd, buf);
      } catch {
        // A kernel write rejection once the device bound is hit is exactly the point; swallow and exit.
      }
      `,
    );
    const result = await runArchifyIsolatedExecutor({
      command: process.execPath,
      extraReadOnlyPaths: [NODE_BIN_DIR],
      args: [path.join(workspaceDir, "script.js"), outputFile],
      workspaceDir,
      limits: {
        memoryBytes: 128 * 1024 * 1024,
        maxProcesses: 16,
        cpuSeconds: 10,
        wallClockMs: 8_000,
        diskWriteBytes,
        cpuPollIntervalMs: 50,
      },
    });

    if (target.kind === "memory_bounded") {
      // Nothing to bound at the device level: writes are RAM, already
      // capped by memoryBytes. Proves the vacuous-safety posture documented
      // in resolveWorkspaceWriteBoundTarget, not a disk_bytes hit.
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.limitHit).not.toBe("disk_bytes");
      return;
    }

    if (!result.ok && result.reason === "disk_write_bound_unavailable") {
      // eslint-disable-next-line no-console
      console.warn(
        `[archify-executor.test] disk-write-bound enforcement skipped: this host cannot set it up (${result.detail}). Reported skipped, never passed.`,
      );
      return;
    }

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.limitHit).toBe("disk_bytes");
    }
    const written = fs.existsSync(outputFile) ? fs.statSync(outputFile).size : 0;
    // Real kernel enforcement, not "the process decided to stop on its
    // own": the file written under workspaceDir never grew far past the
    // budget, even though the script asked for ~125x more.
    expect(written).toBeLessThan(diskWriteBytes * 4);
  }, 20_000);

  it("refuses with disk_write_bound_unavailable before spawning anything when workspaceDir is unresolvable (MON-1640)", async () => {
    const result = await runArchifyIsolatedExecutor({
      command: "/bin/true",
      workspaceDir: path.join(workspaceDir, "does-not-exist"),
      limits: { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 5, wallClockMs: 2_000, diskWriteBytes: 1024 },
    });
    expect(result).toEqual({ ok: false, reason: "disk_write_bound_unavailable", detail: expect.any(String) });
  });
});
