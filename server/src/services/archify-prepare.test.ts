import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV, ARCHIFY_TRUSTED_ROOTS_ENV, resetArchifyTrustedRootsCacheForTests } from "./archify-trusted-root.js";
import type { ArchifyExecutorRunOptions, ArchifyExecutorRunResult } from "./archify-executor.js";
import {
  ARCHIFY_PREPARE_COMMAND_ENV,
  ARCHIFY_PREPARE_CPU_SECONDS_ENV,
  ARCHIFY_PREPARE_DISK_WRITE_BYTES_ENV,
  ARCHIFY_PREPARE_MAX_PROCESSES_ENV,
  ARCHIFY_PREPARE_MEMORY_BYTES_ENV,
  ARCHIFY_PREPARE_WALL_CLOCK_MS_ENV,
  runArchifyPrepare,
} from "./archify-prepare.js";

const company = "33333333-3333-3333-3333-333333333333";
let temp: string;
const envKeys = [
  ARCHIFY_TRUSTED_ROOTS_ENV,
  ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV,
  ARCHIFY_PREPARE_COMMAND_ENV,
  ARCHIFY_PREPARE_MEMORY_BYTES_ENV,
  ARCHIFY_PREPARE_MAX_PROCESSES_ENV,
  ARCHIFY_PREPARE_CPU_SECONDS_ENV,
  ARCHIFY_PREPARE_WALL_CLOCK_MS_ENV,
  ARCHIFY_PREPARE_DISK_WRITE_BYTES_ENV,
] as const;
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  for (const key of envKeys) savedEnv.set(key, process.env[key]);
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "archify-prepare-test-"));
  const root = path.join(temp, "root");
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "main.ts"), "export const value = 1;");
  process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify({ [company]: root });
  process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = "dedicated_os_user_per_company";
  resetArchifyTrustedRootsCacheForTests();
});

afterEach(() => {
  for (const key of envKeys) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  resetArchifyTrustedRootsCacheForTests();
  fs.rmSync(temp, { recursive: true, force: true });
});

it("refuses fail-closed without creating a snapshot when isolation is unavailable", async () => {
  const checkAvailability = vi.fn(() => ({
    ok: false as const,
    reason: "bwrap_unavailable" as const,
    detail: "fixture: bwrap not runnable",
  }));
  const runExecutor = vi.fn();

  const result = await runArchifyPrepare({ companyId: company, checkAvailability, runExecutor });

  expect(result).toEqual({ ok: false, reason: "bwrap_unavailable", detail: "fixture: bwrap not runnable" });
  expect(runExecutor).not.toHaveBeenCalled();
  // No snapshot directory leftover: withArchifySnapshot's trusted-root
  // resolution never ran, so no directory under the snapshot base was ever
  // created for this call.
});

it("snapshots the trusted root and runs archify prepare under the isolated executor", async () => {
  const checkAvailability = vi.fn(() => ({ ok: true as const }));
  const resolveBinaryRealPath = vi.fn((command: string) => `/resolved${command}`);
  let capturedWorkspaceDir = "";
  const runExecutor = vi.fn(async (opts) => {
    capturedWorkspaceDir = opts.workspaceDir;
    expect(fs.readFileSync(path.join(opts.workspaceDir, "src/main.ts"), "utf8")).toBe("export const value = 1;");
    return {
      ok: true,
      exitCode: 0,
      signal: null,
      limitHit: null,
      wallClockMs: 42,
      descendantsConfirmedStopped: true,
      cpuAccountingUnavailable: false,
      diskAccountingUnavailable: false,
    } satisfies ArchifyExecutorRunResult;
  });

  const result = await runArchifyPrepare({
    companyId: company,
    args: ["--format", "json"],
    checkAvailability,
    resolveBinaryRealPath,
    runExecutor,
  });

  expect(result.ok).toBe(true);
  expect(resolveBinaryRealPath).toHaveBeenCalledWith("archify");
  expect(runExecutor).toHaveBeenCalledTimes(1);
  const call = runExecutor.mock.calls[0][0];
  expect(call.command).toBe("/resolvedarchify");
  expect(call.args).toEqual(["prepare", "--format", "json"]);
  expect(call.workspaceDir).toBe(capturedWorkspaceDir);
  expect(call.limits).toEqual({
    memoryBytes: 512 * 1024 * 1024,
    maxProcesses: 64,
    cpuSeconds: 60,
    wallClockMs: 60_000,
    diskWriteBytes: 512 * 1024 * 1024,
  });
  // The snapshot is cleaned up once the executor call resolves.
  expect(fs.existsSync(capturedWorkspaceDir)).toBe(false);
});

it("resolves the command and limits from env vars, overridable by explicit options", async () => {
  process.env[ARCHIFY_PREPARE_COMMAND_ENV] = "/opt/archify/bin/archify";
  process.env[ARCHIFY_PREPARE_MEMORY_BYTES_ENV] = "123456";
  process.env[ARCHIFY_PREPARE_MAX_PROCESSES_ENV] = "8";
  process.env[ARCHIFY_PREPARE_CPU_SECONDS_ENV] = "10";
  process.env[ARCHIFY_PREPARE_WALL_CLOCK_MS_ENV] = "5000";
  const checkAvailability = vi.fn(() => ({ ok: true as const }));
  const resolveBinaryRealPath = vi.fn((command: string) => command);
  const runExecutor = vi.fn(async (_opts: ArchifyExecutorRunOptions) => ({
    ok: true,
    exitCode: 0,
    signal: null,
    limitHit: null,
    wallClockMs: 1,
    descendantsConfirmedStopped: true,
    cpuAccountingUnavailable: false,
    diskAccountingUnavailable: false,
  } satisfies ArchifyExecutorRunResult));

  await runArchifyPrepare({
    companyId: company,
    checkAvailability,
    resolveBinaryRealPath,
    runExecutor,
    limits: { cpuSeconds: 99 },
  });

  expect(resolveBinaryRealPath).toHaveBeenCalledWith("/opt/archify/bin/archify");
  const call = runExecutor.mock.calls[0][0];
  expect(call.command).toBe("/opt/archify/bin/archify");
  expect(call.limits).toEqual({ memoryBytes: 123456, maxProcesses: 8, cpuSeconds: 99, wallClockMs: 5000, diskWriteBytes: 512 * 1024 * 1024 });
});

it("propagates a refusal that surfaces mid-run (e.g. unconfirmed descendants) without masking it", async () => {
  const checkAvailability = vi.fn(() => ({ ok: true as const }));
  const resolveBinaryRealPath = vi.fn(() => "/opt/archify/bin/archify");
  const runExecutor = vi.fn(async () => ({
    ok: false as const,
    reason: "descendants_not_confirmed_stopped" as const,
    detail: "fixture",
  }));

  const result = await runArchifyPrepare({ companyId: company, checkAvailability, resolveBinaryRealPath, runExecutor });

  expect(result).toEqual({ ok: false, reason: "descendants_not_confirmed_stopped", detail: "fixture" });
});

it("refuses fail-closed, without creating a snapshot, when the configured command cannot be resolved (MON-1687)", async () => {
  const checkAvailability = vi.fn(() => ({ ok: true as const }));
  const runExecutor = vi.fn();

  const result = await runArchifyPrepare({
    companyId: company,
    command: "/does/not/exist/archify",
    checkAvailability,
    runExecutor,
  });

  expect(result.ok).toBe(false);
  expect(result).toMatchObject({ ok: false, reason: "binary_unresolvable" });
  expect(runExecutor).not.toHaveBeenCalled();
});

it("resolves the binary via realpath instead of handing the bare command to the executor (MON-1687)", async () => {
  const checkAvailability = vi.fn(() => ({ ok: true as const }));
  const binDir = path.join(temp, "bin");
  fs.mkdirSync(binDir, { recursive: true });
  const realBinary = path.join(binDir, "archify-real");
  fs.writeFileSync(realBinary, "#!/bin/sh\necho ok\n", { mode: 0o755 });
  const symlinkedCommand = path.join(binDir, "archify");
  fs.symlinkSync(realBinary, symlinkedCommand);
  const runExecutor = vi.fn(async (_opts: ArchifyExecutorRunOptions) => ({
    ok: true,
    exitCode: 0,
    signal: null,
    limitHit: null,
    wallClockMs: 1,
    descendantsConfirmedStopped: true,
    cpuAccountingUnavailable: false,
    diskAccountingUnavailable: false,
  } satisfies ArchifyExecutorRunResult));

  await runArchifyPrepare({
    companyId: company,
    command: symlinkedCommand,
    checkAvailability,
    runExecutor,
  });

  const call = runExecutor.mock.calls[0][0];
  expect(call.command).toBe(fs.realpathSync(realBinary));
  expect(call.command).not.toBe(symlinkedCommand);
});
