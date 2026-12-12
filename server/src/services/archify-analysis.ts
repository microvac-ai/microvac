// Archify analysis orchestration (MON-1638): the single company-scoped
// entry point that wires together authorized trusted-root resolution,
// the snapshot, the isolated executor and persisted, company-scoped
// reporting (MON-1484/1483/1538/1640). No caller selects an arbitrary
// companyId or filesystem path here: the only input is companyId, which
// must be sourced from an authenticated, server-trusted binding exactly
// like resolveArchifyTrustedRoot already requires (see its doc comment).
//
// Fixes the CLI invocation archify-prepare.ts used: Archify 3.3.5's actual
// dispatcher is `archify code-analysis prepare <repo-root> --out <dir>`
// (see the upstream bin/archify.mjs and
// modules/code-analysis/bin/prepare.mjs dispatch, pinned at commit
// 9045d28304f325409b5170198633bb653fc203b9), not a bare `prepare`
// subcommand — that previous invocation was never demonstrated against the
// real CLI. `<repo-root>` is the sandbox-bound workspaceDir itself (bound
// 1:1 at the same path, see runArchifyIsolatedExecutorInCgroup's
// `--bind workspaceDir workspaceDir` + `--chdir workspaceDir`); `--out`
// writes under `<workspaceDir>/analysis/analysis`, as the CLI creates an
// `analysis` directory under the supplied `--out` directory.
//
// Never promises a report the CLI did not actually produce: a non-zero
// exit code, an unconfirmed-stopped sandbox, or a missing/malformed output
// file all refuse instead of persisting `ok: true`. Output files are read
// back *inside* withArchifySnapshot's callback, before the snapshot
// directory is removed (removal happens as soon as that callback's promise
// settles — see archify-snapshot.ts), by descriptor (O_NOFOLLOW,
// regular-file check, size-bounded) so a malicious or buggy analyzed
// process cannot substitute a symlink or an oversized file for the report
// this module reads back.
//
// Known limitation, not solved by this tranche: findings.json/overview.json
// content is Archify's own output and is stored opaque (jsonb) exactly as
// archify-report.ts already does; nothing here scans that content for
// secrets. The snapshot's own filename-based filter (archify-snapshot-worker.ts)
// keeps sensitive *source files* out of the directory Archify reads, but
// that is a different guarantee from scrubbing Archify's own findings text.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Db } from "@paperclipai/db";
import { archifyReportService, type ArchifyReport, type StoreArchifyReportInput } from "./archify-report.js";
import {
  checkArchifyExecutorAvailability,
  runArchifyIsolatedExecutor,
  type ArchifyExecutorLimits,
  type ArchifyExecutorRunResult,
} from "./archify-executor.js";
import { resolveArchifyTrustedRoot } from "./archify-trusted-root.js";
import { withArchifySnapshot } from "./archify-snapshot.js";

export const ARCHIFY_ANALYSIS_COMMAND_ENV = "PAPERCLIP_ARCHIFY_ANALYSIS_COMMAND";
export const ARCHIFY_ANALYSIS_OUTPUT_DIRNAME = "analysis";
const MAX_OUTPUT_FILE_BYTES = 8 * 1024 * 1024;

const DEFAULT_LIMITS: ArchifyExecutorLimits = {
  memoryBytes: 512 * 1024 * 1024,
  maxProcesses: 64,
  cpuSeconds: 60,
  wallClockMs: 60_000,
  diskWriteBytes: 512 * 1024 * 1024,
};

export type ArchifyAnalysisRefusalReason = string;

export type ArchifyAnalysisResult =
  | { ok: true; report: ArchifyReport }
  | { ok: false; reason: ArchifyAnalysisRefusalReason; detail: string };

function resolveCommand(override?: string): string {
  return override ?? process.env[ARCHIFY_ANALYSIS_COMMAND_ENV]?.trim() ?? "archify";
}

/** Attests the version from the exact binary this run will execute, never a constant or a separately-chosen command. */
export function resolveArchifyVersion(command: string): { ok: true; version: string } | { ok: false; detail: string } {
  try {
    const raw = execFileSync(command, ["--version"], { encoding: "utf8", timeout: 10_000 }).trim();
    if (!raw) return { ok: false, detail: `${command} --version produced no output` };
    return { ok: true, version: raw };
  } catch (error) {
    return { ok: false, detail: `Could not resolve Archify version from ${command} --version: ${(error as Error).message}` };
  }
}

/** Resolves the exact commit analyzed from the trusted root itself (the snapshot excludes .git); null when the root is not a git checkout. */
export function resolveCommitSha(root: string): string | null {
  try {
    const raw = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", timeout: 10_000 }).trim();
    return /^[0-9a-f]{40}$/i.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Opens `name` under `dir` by descriptor, refusing a symlink, a non-regular file, or anything over the size bound, then parses it as JSON. */
function readBoundedJsonFile(dir: string, name: string): { ok: true; value: unknown } | { ok: false; detail: string } {
  const target = path.join(dir, name);
  let fd: number;
  try {
    fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch (error) {
    return { ok: false, detail: `Could not open ${name}: ${(error as Error).message}` };
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      return { ok: false, detail: `${name} is not a regular file` };
    }
    if (stat.size > MAX_OUTPUT_FILE_BYTES) {
      return { ok: false, detail: `${name} exceeds the ${MAX_OUTPUT_FILE_BYTES}-byte bound (${stat.size} bytes)` };
    }
    const buffer = Buffer.alloc(stat.size);
    let read = 0;
    while (read < stat.size) {
      const bytes = fs.readSync(fd, buffer, read, stat.size - read, read);
      if (bytes <= 0) break;
      read += bytes;
    }
    try {
      return { ok: true, value: JSON.parse(buffer.subarray(0, read).toString("utf8")) };
    } catch (error) {
      return { ok: false, detail: `${name} is not valid JSON: ${(error as Error).message}` };
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** The outcome of one sandbox run, already including anything read from the snapshot directory before it was removed. */
type AnalysisOutcome =
  | { ok: true; findings: { findings: unknown; overview: unknown } }
  | { ok: false; reason: string; detail: string };

export interface RunArchifyAnalysisOptions {
  /** companyId must come from the server-bound authenticated execution context — never from client/request input. */
  companyId: string;
  command?: string;
  limits?: Partial<ArchifyExecutorLimits>;
  /** Test-only injection points, mirroring archify-prepare.ts's pattern. */
  resolveTrustedRoot?: typeof resolveArchifyTrustedRoot;
  checkAvailability?: typeof checkArchifyExecutorAvailability;
  runExecutor?: typeof runArchifyIsolatedExecutor;
  resolveVersion?: typeof resolveArchifyVersion;
  resolveCommit?: typeof resolveCommitSha;
  snapshot?: typeof withArchifySnapshot;
}

/**
 * Runs one Archify analysis for `companyId` end to end and persists the
 * result (success or refusal) as a company-scoped report. Fail-closed at
 * every step: the first unavailable guarantee stops the whole call before
 * any snapshot/sandbox work starts, and a successful sandbox run whose
 * output cannot be verified refuses rather than ever persisting a
 * fabricated `ok: true` report.
 */
export async function runArchifyAnalysis(db: Db, options: RunArchifyAnalysisOptions): Promise<ArchifyAnalysisResult> {
  const resolveTrustedRoot = options.resolveTrustedRoot ?? resolveArchifyTrustedRoot;
  const rootResult = resolveTrustedRoot(options.companyId);
  if (!rootResult.ok) {
    return { ok: false, reason: rootResult.reason, detail: rootResult.detail };
  }

  const checkAvailability = options.checkAvailability ?? checkArchifyExecutorAvailability;
  const availability = checkAvailability();
  if (!availability.ok) {
    return { ok: false, reason: availability.reason, detail: availability.detail };
  }

  const command = resolveCommand(options.command);
  const resolveVersion = options.resolveVersion ?? resolveArchifyVersion;
  const versionResult = resolveVersion(command);
  if (!versionResult.ok) {
    return { ok: false, reason: "version_unresolvable", detail: versionResult.detail };
  }

  const resolveCommit = options.resolveCommit ?? resolveCommitSha;
  const commitSha = resolveCommit(rootResult.root);

  const runExecutor = options.runExecutor ?? runArchifyIsolatedExecutor;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const snapshot = options.snapshot ?? withArchifySnapshot;

  let outcome: AnalysisOutcome;
  try {
    outcome = await snapshot(options.companyId, async (directory): Promise<AnalysisOutcome> => {
      const outputDir = path.join(directory, ARCHIFY_ANALYSIS_OUTPUT_DIRNAME);
      const execResult: ArchifyExecutorRunResult = await runExecutor({
        command,
        args: ["code-analysis", "prepare", directory, "--out", outputDir],
        workspaceDir: directory,
        limits,
      });
      if (!execResult.ok) {
        return { ok: false, reason: execResult.reason, detail: execResult.detail };
      }
      if (execResult.exitCode !== 0) {
        return {
          ok: false,
          reason: "analysis_exit_nonzero",
          detail: `archify code-analysis prepare exited with code ${execResult.exitCode} (signal ${execResult.signal ?? "none"})`,
        };
      }
      const resultsDir = path.join(outputDir, "analysis");
      const findings = readBoundedJsonFile(resultsDir, "findings.json");
      if (!findings.ok) {
        return { ok: false, reason: "analysis_output_invalid", detail: findings.detail };
      }
      const overview = readBoundedJsonFile(resultsDir, "overview.json");
      if (!overview.ok) {
        return { ok: false, reason: "analysis_output_invalid", detail: overview.detail };
      }
      return { ok: true, findings: { findings: findings.value, overview: overview.value } };
    });
  } catch (error) {
    outcome = { ok: false, reason: "snapshot_failed", detail: (error as Error).message };
  }

  const persist = (input: Pick<StoreArchifyReportInput, "ok" | "refusalReason" | "findings">): Promise<ArchifyReport> =>
    archifyReportService(db).storeReport({
      companyId: options.companyId,
      repository: rootResult.root,
      commitSha,
      archifyVersion: versionResult.version,
      analyzedAt: new Date(),
      ...input,
    });

  if (!outcome.ok) {
    await persist({ ok: false, refusalReason: outcome.reason });
    return { ok: false, reason: outcome.reason, detail: outcome.detail };
  }

  const report = await persist({ ok: true, findings: outcome.findings });
  return { ok: true, report };
}
