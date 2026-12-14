// Unit tests for cgroup-sandbox.ts (MON-1761): the cgroup v2 sandboxing
// primitives shared by every Microvac isolated executor, extracted out of
// archify-executor.ts so a future floorplan-executor.ts (ADR 0034) can reuse
// them without duplicating ~1200 lines or breaking network ownership (see
// rules/module-boundaries.mdc).
//
// Real cgroup v2 delegation (CPU/memory/pids enforcement, process isolation)
// is exercised by archify-executor.test.ts's host-gated
// `describeIfAvailable` suite; it is not duplicated here. These tests target
// what can be proven against a plain directory or a real child process,
// without requiring this host to actually delegate cgroup v2 controllers.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireChildCgroup,
  killCgroupAndWait,
  minimalEnv,
  resetCgroupSandboxSelfRelocationForTests,
  spawnAttachedToCgroup,
  waitForCgroupEmpty,
} from "./cgroup-sandbox.js";

let fakeCgroupDir: string;

beforeEach(() => {
  fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "cgroup-sandbox-test-"));
});

afterEach(() => {
  fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
});

// Mirrors archify-executor.test.ts's "descendant confirmation" suite
// (MON-1539/MON-1540/MON-1546): the boolean these resolve with must be real
// and propagate correctly, never a silently-discarded "assume success".
describe("waiting for / confirming a cgroup's descendants have stopped", () => {
  it("resolves false once the timeout elapses while cgroup.procs stays non-empty", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    const start = Date.now();
    const confirmed = await waitForCgroupEmpty(fakeCgroupDir, 150, 20);
    expect(confirmed).toBe(false);
    expect(Date.now() - start).toBeGreaterThanOrEqual(150);
  });

  it("resolves true once cgroup.procs is observed empty within the timeout", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    setTimeout(() => fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), ""), 40);
    const confirmed = await waitForCgroupEmpty(fakeCgroupDir, 2_000, 20);
    expect(confirmed).toBe(true);
  });

  it("resolves true once the cgroup directory is gone (ENOENT), never on another read failure", async () => {
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
    const confirmed = await waitForCgroupEmpty(fakeCgroupDir, 150, 20);
    expect(confirmed).toBe(true);
  });

  it("does not treat a cgroup.procs read failure other than ENOENT as confirmed empty", async () => {
    fs.mkdirSync(path.join(fakeCgroupDir, "cgroup.procs"));
    const start = Date.now();
    const confirmed = await waitForCgroupEmpty(fakeCgroupDir, 150, 20);
    expect(confirmed).toBe(false);
    expect(Date.now() - start).toBeGreaterThanOrEqual(150);
  });

  it("tolerates an unwritable cgroup.kill but still resolves false when cgroup.procs stays non-empty", async () => {
    fs.mkdirSync(path.join(fakeCgroupDir, "cgroup.kill"));
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    const start = Date.now();
    const confirmed = await killCgroupAndWait(fakeCgroupDir, 150);
    expect(confirmed).toBe(false);
    expect(Date.now() - start).toBeGreaterThanOrEqual(150);
  });

  it("confirms true once the kernel honors cgroup.kill (simulated here by cgroup.procs already being empty)", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "");
    const confirmed = await killCgroupAndWait(fakeCgroupDir, 2_000);
    expect(confirmed).toBe(true);
  });
});

// acquireChildCgroup's real resource delegation (subtree_control actually
// enabling controllers the kernel delegates) needs real cgroup v2 — covered
// by archify-executor.test.ts's host-gated suite. What is unit-testable
// without that: the acquisition is fail-closed (never throws, returns null)
// when the base directory cannot actually delegate, and the self-parking +
// naming contract archify-executor.ts and a future floorplan-executor.ts
// both rely on.
describe("acquiring a child cgroup", () => {
  afterEach(() => {
    resetCgroupSandboxSelfRelocationForTests();
  });

  it("fails closed (returns null, never throws) when the base dir has no cgroup.controllers to delegate from", () => {
    const result = acquireChildCgroup(fakeCgroupDir, ["memory", "pids"], {
      namePrefix: "test-exec-",
      selfParkingDirName: "test-self",
    });
    expect(result).toBeNull();
  });

  it("fails closed when a requested controller is not listed in the base dir's own cgroup.controllers", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.controllers"), "memory\n");
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.subtree_control"), "");
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "");
    const result = acquireChildCgroup(fakeCgroupDir, ["memory", "pids"], {
      namePrefix: "test-exec-",
      selfParkingDirName: "test-self",
    });
    expect(result).toBeNull();
  });

  // A real cgroup v2 kernel auto-populates a freshly created child
  // directory's own cgroup.controllers from what its parent delegated via
  // subtree_control — this plain-directory fixture cannot simulate that
  // kernel behavior, so the success path (controllers actually enabled) is
  // left to archify-executor.test.ts's host-gated
  // `describeIfAvailable("isolated executor: guarantees actually
  // demonstrated on this host")` suite, which runs against real cgroup v2
  // delegation. What this fixture CAN prove without a real kernel: the
  // uniquely named directory it creates is cleaned up again when the
  // post-creation controller check fails.
  it("removes the child directory it created when the post-creation controller check fails", () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.controllers"), "memory pids\n");
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.subtree_control"), "");
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "");
    const before = fs.readdirSync(fakeCgroupDir);
    acquireChildCgroup(fakeCgroupDir, ["memory", "pids"], { namePrefix: "test-exec-", selfParkingDirName: "test-self" });
    const after = fs.readdirSync(fakeCgroupDir);
    expect(after.filter((name) => name.startsWith("test-exec-"))).toEqual([]);
    expect(after.length).toBe(before.length);
  });
});

// MON-1540: a caller spawning a sandboxed command and only moving its pid
// into the cgroup *after* spawn() returns leaves a window during which any
// descendant forked before that write lands would never be in the cgroup at
// all. spawnAttachedToCgroup closes this by making the child's very first
// action, before anything else, write its own pid to cgroup.procs; exec then
// replaces the process image in place (same pid), never forking first.
describe("fork-before-attach (spawnAttachedToCgroup)", () => {
  it("writes its own pid to cgroup.procs before exec'ing into the real command", async () => {
    const marker = path.join(fakeCgroupDir, "observed-cgroup-procs.txt");
    const cgroupProcsPath = path.join(fakeCgroupDir, "cgroup.procs");
    // Stand-in command: once exec'd, copies whatever was written to
    // cgroup.procs into `marker`, proving the write already landed by the
    // time this command's own image is running (not a descendant forked
    // later).
    const result = await new Promise<{ pid: number | undefined; markerContents: string }>((resolve, reject) => {
      const child = spawnAttachedToCgroup(cgroupProcsPath, "/bin/sh", ["-c", `cat "${cgroupProcsPath}" > "${marker}"`], {
        env: minimalEnv(["PATH"]),
      });
      child.on("error", reject);
      child.on("exit", () => {
        resolve({ pid: child.pid, markerContents: fs.readFileSync(marker, "utf8").trim() });
      });
    });
    expect(result.markerContents).toBe(String(result.pid));
  });

  it("spawns via the default /bin/sh when no shellCommand override is given", async () => {
    const marker = path.join(fakeCgroupDir, "default-shell-marker.txt");
    const cgroupProcsPath = path.join(fakeCgroupDir, "cgroup.procs");
    await new Promise<void>((resolve, reject) => {
      const child = spawnAttachedToCgroup(cgroupProcsPath, "/bin/sh", ["-c", `echo ok > "${marker}"`], { env: minimalEnv(["PATH"]) });
      child.on("error", reject);
      child.on("exit", () => resolve());
    });
    expect(fs.readFileSync(marker, "utf8").trim()).toBe("ok");
  });
});

describe("minimalEnv", () => {
  it("forwards only the allow-listed keys, never anything else from this process's own env", () => {
    const oldMarker = process.env.CGROUP_SANDBOX_TEST_MARKER;
    process.env.CGROUP_SANDBOX_TEST_MARKER = "leaked";
    try {
      const env = minimalEnv(["PATH"]);
      expect(env.CGROUP_SANDBOX_TEST_MARKER).toBeUndefined();
      expect(env.PATH).toBe(process.env.PATH);
    } finally {
      if (oldMarker === undefined) delete process.env.CGROUP_SANDBOX_TEST_MARKER;
      else process.env.CGROUP_SANDBOX_TEST_MARKER = oldMarker;
    }
  });

  it("applies a default only when the env did not already set that key", () => {
    const env = minimalEnv(["PATH"], { HOME: "/tmp" });
    expect(env.HOME).toBe("/tmp");
  });
});
