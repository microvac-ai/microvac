import {
  checkArchifyExecutorAvailability,
  runArchifyIsolatedExecutor,
  type ArchifyExecutorLimits,
  type ArchifyExecutorRunResult,
} from "./archify-executor.js";
import { withArchifySnapshot } from "./archify-snapshot.js";

/**
 * Wires `archify prepare` (v3.3.5 CLI) to the isolated executor on the
 * trusted-root snapshot (MON-1483, tranche 2/3 of MON-1449): no network, hard
 * CPU/memory/pids/wall-clock limits, and fail-closed — if the isolation
 * guarantees from `checkArchifyExecutorAvailability` cannot be set up on this
 * runtime (platform, missing bwrap, missing cgroup v2 delegation, missing
 * attestation), the analysis refuses to run with an explicit reason instead
 * of ever falling back to an unconfined `prepare`.
 *
 * Checked up front, before any snapshot directory is even created: an
 * unavailable runtime must never pay the cost of (or leak timing about) a
 * snapshot walk it is going to refuse anyway.
 */

export const ARCHIFY_PREPARE_COMMAND_ENV = "PAPERCLIP_ARCHIFY_PREPARE_COMMAND";
export const ARCHIFY_PREPARE_MEMORY_BYTES_ENV = "PAPERCLIP_ARCHIFY_PREPARE_MEMORY_BYTES";
export const ARCHIFY_PREPARE_MAX_PROCESSES_ENV = "PAPERCLIP_ARCHIFY_PREPARE_MAX_PROCESSES";
export const ARCHIFY_PREPARE_CPU_SECONDS_ENV = "PAPERCLIP_ARCHIFY_PREPARE_CPU_SECONDS";
export const ARCHIFY_PREPARE_WALL_CLOCK_MS_ENV = "PAPERCLIP_ARCHIFY_PREPARE_WALL_CLOCK_MS";
/** MON-1640: bytes `prepare` may write under the snapshot over its wall-clock window; see ArchifyExecutorLimits.diskWriteBytes. */
export const ARCHIFY_PREPARE_DISK_WRITE_BYTES_ENV = "PAPERCLIP_ARCHIFY_PREPARE_DISK_WRITE_BYTES";

const DEFAULT_LIMITS: ArchifyExecutorLimits = {
  memoryBytes: 512 * 1024 * 1024,
  maxProcesses: 64,
  cpuSeconds: 60,
  wallClockMs: 60_000,
  diskWriteBytes: 512 * 1024 * 1024,
};

function readEnvNumber(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function resolveDefaultLimits(): ArchifyExecutorLimits {
  return {
    memoryBytes: readEnvNumber(ARCHIFY_PREPARE_MEMORY_BYTES_ENV, DEFAULT_LIMITS.memoryBytes),
    maxProcesses: readEnvNumber(ARCHIFY_PREPARE_MAX_PROCESSES_ENV, DEFAULT_LIMITS.maxProcesses),
    cpuSeconds: readEnvNumber(ARCHIFY_PREPARE_CPU_SECONDS_ENV, DEFAULT_LIMITS.cpuSeconds),
    wallClockMs: readEnvNumber(ARCHIFY_PREPARE_WALL_CLOCK_MS_ENV, DEFAULT_LIMITS.wallClockMs),
    diskWriteBytes: readEnvNumber(ARCHIFY_PREPARE_DISK_WRITE_BYTES_ENV, DEFAULT_LIMITS.diskWriteBytes),
  };
}

function resolveCommand(override?: string): string {
  return override ?? process.env[ARCHIFY_PREPARE_COMMAND_ENV]?.trim() ?? "archify";
}

export interface ArchifyPrepareOptions {
  /** companyId must come from the server-bound authenticated execution context. */
  companyId: string;
  /** Overrides the resolved `archify` binary; defaults to PAPERCLIP_ARCHIFY_PREPARE_COMMAND or "archify". */
  command?: string;
  /** Extra CLI args appended after the fixed "prepare" subcommand. */
  args?: string[];
  /** Partial overrides merged onto the env-configured defaults. */
  limits?: Partial<ArchifyExecutorLimits>;
  extraReadOnlyPaths?: string[];
  /**
   * Test-only injection points, mirroring the pattern already used by
   * `drainArchifySnapshotsGracefully`'s `drainActiveRuns` override: lets a
   * unit test exercise the refusal and success branches without a real
   * bwrap/cgroup v2 runtime.
   */
  checkAvailability?: typeof checkArchifyExecutorAvailability;
  runExecutor?: typeof runArchifyIsolatedExecutor;
}

export type ArchifyPrepareResult = ArchifyExecutorRunResult;

/**
 * Runs `archify prepare` under the isolated executor against a trusted-root
 * snapshot for `companyId`. Fail-closed: refuses before creating any snapshot
 * directory if isolation is unavailable, and never runs `prepare` unconfined.
 */
export async function runArchifyPrepare(options: ArchifyPrepareOptions): Promise<ArchifyPrepareResult> {
  const checkAvailability = options.checkAvailability ?? checkArchifyExecutorAvailability;
  const availability = checkAvailability();
  if (!availability.ok) return availability;

  const runExecutor = options.runExecutor ?? runArchifyIsolatedExecutor;
  const limits = { ...resolveDefaultLimits(), ...options.limits };

  return withArchifySnapshot(options.companyId, (directory) =>
    runExecutor({
      command: resolveCommand(options.command),
      args: ["prepare", ...(options.args ?? [])],
      workspaceDir: directory,
      limits,
      extraReadOnlyPaths: options.extraReadOnlyPaths,
    }),
  );
}
