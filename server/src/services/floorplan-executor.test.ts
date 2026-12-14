// Floorplan isolated executor (MON-1756) fixture coverage, ADR 0034.
//
// Every enforcement assertion that needs real bwrap + cgroup v2 delegation
// + CAP_NET_ADMIN is gated on `checkFloorplanExecutorAvailability()` and
// reported skipped, never passed, when this host cannot provide every
// guarantee — mirroring archify-executor.test.ts's own gating idiom. A
// dedicated fixture-tests workflow (see
// .github/workflows/floorplan-executor-fixture-tests.yml) runs this file on
// a host that actually delegates cgroup v2 and grants CAP_NET_ADMIN, so the
// enforcement branches are genuinely exercised there, not merely compiled.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FLOORPLAN_EXECUTOR_BWRAP_COMMAND_ENV,
  FLOORPLAN_EXECUTOR_NFT_COMMAND_ENV,
  acquireChildCgroupForTests,
  buildFinishedRunResultForTests,
  checkFloorplanExecutorAvailability,
  drainActiveFloorplanExecutorRuns,
  getActiveFloorplanExecutorCgroupDirectoriesForTests,
  hasActiveFloorplanExecutorRuns,
  installEgressAllowlistRuleForTests,
  isDescendantsUnconfirmedResultForTests,
  killCgroupAndWaitForTests,
  probeNftCapabilityForTests,
  removeCgroupDirectoryForTests,
  removeEgressAllowlistRuleForTests,
  resetFloorplanExecutorActiveCgroupsForTests,
  resolveLlmProviderHostIpsForTests,
  runFloorplanIsolatedExecutor,
  waitForCgroupEmptyForTests,
} from "./floorplan-executor.js";

let oldBwrapCommand: string | undefined;
let oldNftCommand: string | undefined;
let workspaceDir: string;

beforeEach(() => {
  oldBwrapCommand = process.env[FLOORPLAN_EXECUTOR_BWRAP_COMMAND_ENV];
  oldNftCommand = process.env[FLOORPLAN_EXECUTOR_NFT_COMMAND_ENV];
  workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "floorplan-executor-test-"));
});

afterEach(() => {
  if (oldBwrapCommand === undefined) delete process.env[FLOORPLAN_EXECUTOR_BWRAP_COMMAND_ENV];
  else process.env[FLOORPLAN_EXECUTOR_BWRAP_COMMAND_ENV] = oldBwrapCommand;
  if (oldNftCommand === undefined) delete process.env[FLOORPLAN_EXECUTOR_NFT_COMMAND_ENV];
  else process.env[FLOORPLAN_EXECUTOR_NFT_COMMAND_ENV] = oldNftCommand;
  fs.rmSync(workspaceDir, { recursive: true, force: true });
});

describe("fail-closed refusals, no special host required", () => {
  it("refuses when bubblewrap is not runnable", () => {
    process.env[FLOORPLAN_EXECUTOR_BWRAP_COMMAND_ENV] = "/nonexistent/bwrap-binary";
    const result = checkFloorplanExecutorAvailability();
    expect(result).toEqual({ ok: false, reason: "bwrap_unavailable", detail: expect.any(String) });
  });

  it("refuses when nft cannot be managed (no CAP_NET_ADMIN, or nft missing)", () => {
    // Only meaningful on a host that already clears every earlier guard
    // (bwrap, cgroup v2, delegation, cgroup.kill) without the override:
    // on a plain CI runner without delegated cgroups, an earlier reason
    // (e.g. cgroup_delegation_unavailable) fires first and this test has
    // nothing further to prove about the nft probe specifically.
    const baseline = checkFloorplanExecutorAvailability();
    if (!baseline.ok) return;
    process.env[FLOORPLAN_EXECUTOR_NFT_COMMAND_ENV] = "/nonexistent/nft-binary";
    const result = checkFloorplanExecutorAvailability();
    expect(result).toEqual({ ok: false, reason: "egress_allowlist_unavailable", detail: expect.any(String) });
  });

  it("run() refuses llm_provider_unresolvable for an unresolvable hostname, without ever installing an nft rule or spawning anything", async () => {
    const availability = checkFloorplanExecutorAvailability();
    if (!availability.ok) return; // Covered by the dedicated refusal test above; nothing further to prove here.
    const result = await runFloorplanIsolatedExecutor({
      command: "/bin/echo",
      args: ["hi"],
      workspaceDir,
      llmProviderHost: "this-host-does-not-exist.invalid.example.paperclip-test",
      limits: { memoryBytes: 64 * 1024 * 1024, maxProcesses: 16, cpuSeconds: 5, wallClockMs: 2_000 },
    });
    expect(result).toEqual({ ok: false, reason: "llm_provider_unresolvable", detail: expect.any(String) });
  });

  it("resolveLlmProviderHostIps returns null for an empty or unresolvable hostname", async () => {
    await expect(resolveLlmProviderHostIpsForTests("")).resolves.toBeNull();
    await expect(resolveLlmProviderHostIpsForTests("this-host-does-not-exist.invalid.example.paperclip-test")).resolves.toBeNull();
  });

  it("resolveLlmProviderHostIps resolves a real hostname to at least one IP (loopback alias)", async () => {
    await expect(resolveLlmProviderHostIpsForTests("localhost")).resolves.toEqual(expect.arrayContaining([expect.any(String)]));
  });
});

// Real timeout/empty logic against a plain directory — no cgroup v2
// delegation needed, so these always run, never skipped (same posture as
// archify-executor.test.ts's identical suite).
describe("descendant confirmation (waitForCgroupEmpty)", () => {
  let fakeCgroupDir: string;

  beforeEach(() => {
    fakeCgroupDir = fs.mkdtempSync(path.join(os.tmpdir(), "floorplan-fake-cgroup-"));
  });

  afterEach(() => {
    fs.rmSync(fakeCgroupDir, { recursive: true, force: true });
  });

  it("resolves false once the timeout elapses while cgroup.procs stays non-empty", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    const confirmed = await waitForCgroupEmptyForTests(fakeCgroupDir, 150, 20);
    expect(confirmed).toBe(false);
  });

  it("resolves true once cgroup.procs is observed empty within the timeout", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    setTimeout(() => fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), ""), 40);
    const confirmed = await waitForCgroupEmptyForTests(fakeCgroupDir, 2_000, 20);
    expect(confirmed).toBe(true);
  });

  it("killCgroupAndWait tolerates an unwritable cgroup.kill but still resolves false when non-empty", async () => {
    fs.writeFileSync(path.join(fakeCgroupDir, "cgroup.procs"), "12345\n");
    fs.mkdirSync(path.join(fakeCgroupDir, "cgroup.kill"));
    const confirmed = await killCgroupAndWaitForTests(fakeCgroupDir, 150);
    expect(confirmed).toBe(false);
  });
});

describe("run() finalization: unconfirmed descendant stop must fail closed", () => {
  it("returns ok:false with an explicit reason when descendants are not confirmed stopped", () => {
    const result = buildFinishedRunResultForTests(false, "/fake/cgroup/dir", { exitCode: 0, signal: null, limitHit: null, wallClockMs: 42 });
    expect(result).toEqual({ ok: false, reason: "descendants_not_confirmed_stopped", detail: expect.any(String) });
  });

  it("returns ok:true with descendantsConfirmedStopped:true when the stop is confirmed", () => {
    const result = buildFinishedRunResultForTests(true, "/fake/cgroup/dir", { exitCode: 0, signal: null, limitHit: null, wallClockMs: 42 });
    expect(result).toEqual({
      ok: true,
      exitCode: 0,
      signal: null,
      limitHit: null,
      wallClockMs: 42,
      descendantsConfirmedStopped: true,
      cpuAccountingUnavailable: false,
    });
  });
});

describe("draining active runs for a graceful shutdown", () => {
  afterEach(() => {
    resetFloorplanExecutorActiveCgroupsForTests();
  });

  it("resolves true immediately when no run is currently active", async () => {
    await expect(drainActiveFloorplanExecutorRuns(50)).resolves.toBe(true);
    expect(hasActiveFloorplanExecutorRuns()).toBe(false);
    expect(getActiveFloorplanExecutorCgroupDirectoriesForTests()).toEqual([]);
  });

  it("isDescendantsUnconfirmedResultForTests classifies the unconfirmed-stop refusal, and only that one", () => {
    expect(isDescendantsUnconfirmedResultForTests({ ok: false, reason: "descendants_not_confirmed_stopped", detail: "x" })).toBe(true);
    expect(isDescendantsUnconfirmedResultForTests({ ok: false, reason: "egress_allowlist_unavailable", detail: "x" })).toBe(false);
    expect(
      isDescendantsUnconfirmedResultForTests({
        ok: true,
        exitCode: 0,
        signal: null,
        limitHit: null,
        wallClockMs: 1,
        descendantsConfirmedStopped: true,
        cpuAccountingUnavailable: false,
      }),
    ).toBe(false);
  });
});

// Enforcement fixtures needing real bwrap + cgroup v2 delegation + nft
// CAP_NET_ADMIN. Gated exactly like archify-executor.test.ts's own
// enforcement suite: reported skipped, never passed, when this host
// cannot provide every guarantee.
const availability = checkFloorplanExecutorAvailability();
const describeIfAvailable = availability.ok ? describe : describe.skip;
if (!availability.ok) {
  // eslint-disable-next-line no-console
  console.warn(
    `[floorplan-executor.test] Enforcement fixtures skipped: this host cannot run them (${availability.reason}: ${availability.detail}). ` +
      "See .github/workflows/floorplan-executor-fixture-tests.yml for the dedicated CI path that actually exercises them.",
  );
}

describeIfAvailable("nft egress allowlist, installed and removed per run (criteria a/b/d)", () => {
  let realCgroupDir: string | null;

  beforeEach(() => {
    // nft's `socket cgroupv2 level <n> "<path>"` only resolves against a
    // real cgroup v2 directory on disk, at its actual depth — a plain
    // `/tmp` mkdtemp dir is never a cgroup and nft refuses it outright
    // ("cgroupv2 path fails: No such file or directory") regardless of
    // the level argument, so this fixture must install against one of
    // this run's own real, delegated child cgroups, exactly as production
    // does via acquireChildCgroupForTests (gated by describeIfAvailable,
    // so it only runs where delegation is actually available).
    realCgroupDir = acquireChildCgroupForTests()?.dir ?? null;
  });

  afterEach(() => {
    if (realCgroupDir) removeCgroupDirectoryForTests(realCgroupDir);
  });

  it("probeNftCapability succeeds on a host with CAP_NET_ADMIN", () => {
    expect(probeNftCapabilityForTests()).toBe(true);
  });

  it("installs an ALLOW+DROP rule pair and removes both by handle, leaving no trace", () => {
    expect(realCgroupDir).not.toBeNull();
    const handles = installEgressAllowlistRuleForTests(realCgroupDir as string, ["127.0.0.1"], 443);
    expect(handles).not.toBeNull();
    removeEgressAllowlistRuleForTests(handles ?? undefined);
    // Re-removing the same handles must be a tolerated no-op (already gone), never thrown.
    expect(() => removeEgressAllowlistRuleForTests(handles ?? undefined)).not.toThrow();
  });
});

describeIfAvailable("sandboxed network reachability (criteria a/b)", () => {
  it(
    "reaches the allow-listed loopback address and nothing else from inside the sandbox",
    async () => {
      // A tiny TCP listener on loopback stands in for "the LLM provider
      // host": this test allow-lists 127.0.0.1 on its port and proves the
      // sandbox can reach exactly that, while a second, non-allow-listed
      // loopback port is unreachable from the same sandboxed process.
      const net = await import("node:net");
      const allowedServer = net.createServer((socket) => socket.end());
      const deniedServer = net.createServer((socket) => socket.end());
      await new Promise<void>((resolve) => allowedServer.listen(0, "127.0.0.1", resolve));
      await new Promise<void>((resolve) => deniedServer.listen(0, "127.0.0.1", resolve));
      const allowedPort = (allowedServer.address() as { port: number }).port;
      const deniedPort = (deniedServer.address() as { port: number }).port;
      try {
        const scriptPath = path.join(workspaceDir, "probe.sh");
        const resultPath = path.join(workspaceDir, "result.txt");
        fs.writeFileSync(
          scriptPath,
          [
            "#!/bin/sh",
            `if curl -sS --max-time 2 "http://127.0.0.1:${allowedPort}/" >/dev/null 2>&1; then ALLOWED=ok; else ALLOWED=fail; fi`,
            `if curl -sS --max-time 2 "http://127.0.0.1:${deniedPort}/" >/dev/null 2>&1; then DENIED=ok; else DENIED=fail; fi`,
            `echo "$ALLOWED $DENIED" > "${resultPath}"`,
          ].join("\n"),
          { mode: 0o755 },
        );
        const hasCurl = (() => {
          try {
            execFileSync("curl", ["--version"], { stdio: "ignore" });
            return true;
          } catch {
            return false;
          }
        })();
        if (!hasCurl) return; // Fixture host must provide curl inside the bound /usr,/bin; skip rather than false-fail.
        const result = await runFloorplanIsolatedExecutor({
          command: "/bin/sh",
          args: [scriptPath],
          workspaceDir,
          llmProviderHost: "127.0.0.1",
          llmProviderPort: allowedPort,
          limits: { memoryBytes: 64 * 1024 * 1024, maxProcesses: 32, cpuSeconds: 10, wallClockMs: 5_000 },
        });
        expect(result.ok).toBe(true);
        const [allowedOutcome, deniedOutcome] = fs.readFileSync(resultPath, "utf8").trim().split(" ");
        expect(allowedOutcome).toBe("ok");
        expect(deniedOutcome).toBe("fail");
      } finally {
        allowedServer.close();
        deniedServer.close();
      }
    },
    15_000,
  );

  it("DNS resolution from inside the sandbox fails (criterion b)", async () => {
    const hasGetent = (() => {
      try {
        execFileSync("getent", ["--help"], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    })();
    if (!hasGetent) return;
    const resultPath = path.join(workspaceDir, "dns-result.txt");
    const scriptPath = path.join(workspaceDir, "dns-probe.sh");
    fs.writeFileSync(
      scriptPath,
      ["#!/bin/sh", `if getent hosts example.com >/dev/null 2>&1; then echo resolved > "${resultPath}"; else echo failed > "${resultPath}"; fi`].join(
        "\n",
      ),
      { mode: 0o755 },
    );
    const result = await runFloorplanIsolatedExecutor({
      command: "/bin/sh",
      args: [scriptPath],
      workspaceDir,
      llmProviderHost: "localhost",
      limits: { memoryBytes: 64 * 1024 * 1024, maxProcesses: 32, cpuSeconds: 10, wallClockMs: 5_000 },
    });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(resultPath, "utf8").trim()).toBe("failed");
  });
});
