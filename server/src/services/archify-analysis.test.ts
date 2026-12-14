import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { companies, createDb, applyPendingMigrations, type Db } from "@paperclipai/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV, ARCHIFY_TRUSTED_ROOTS_ENV, resetArchifyTrustedRootsCacheForTests } from "./archify-trusted-root.js";
import type { ArchifyExecutorRunOptions, ArchifyExecutorRunResult } from "./archify-executor.js";
import { resolveArchifyVersion, runArchifyAnalysis } from "./archify-analysis.js";
import { archifyReportService } from "./archify-report.js";

describe("resolveArchifyVersion (MON-1638 follow-up)", () => {
  let temp: string;
  afterEach(() => {
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it("reads the version from the resolved binary's own package.json, never a --version flag the real CLI does not support", () => {
    // Mirrors the real dispatcher's layout (archify/bin/archify.mjs next to
    // archify/package.json) and its actual behavior: the pinned upstream
    // dispatch table has no `--version` case, so an unknown command exits
    // non-zero instead of printing a version — confirmed against
    // https://github.com/tt-a1i/archify/blob/9045d28304f325409b5170198633bb653fc203b9/archify/bin/archify.mjs
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "archify-version-test-"));
    const root = path.join(temp, "archify");
    fs.mkdirSync(path.join(root, "bin"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "archify", version: "3.3.5" }));
    const binPath = path.join(root, "bin", "archify.mjs");
    fs.writeFileSync(
      binPath,
      "const [command] = process.argv.slice(2);\n" +
        "if (command === undefined) { process.exit(0); }\n" +
        "console.error(`Unknown command \"${command}\".`);\n" +
        "process.exitCode = 1;\n",
      { mode: 0o755 },
    );

    const result = resolveArchifyVersion(binPath);
    expect(result).toEqual({ ok: true, version: "3.3.5", binaryRealPath: binPath });
  });

  it("refuses fail-closed when the resolved binary has no adjacent archify package.json", () => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "archify-version-test-"));
    const binPath = path.join(temp, "not-archify.mjs");
    fs.writeFileSync(binPath, "process.exit(0);\n", { mode: 0o755 });

    const result = resolveArchifyVersion(binPath);
    expect(result.ok).toBe(false);
  });
});

describe("archify analysis orchestration (MON-1638)", () => {
  let postgres: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  let company: string;
  let temp: string;
  let root: string;

  beforeAll(async () => {
    const externalUrl = process.env.PAPERCLIP_ARCHIFY_ANALYSIS_TEST_DATABASE_URL;
    if (externalUrl) {
      await applyPendingMigrations(externalUrl);
      db = createDb(externalUrl);
    } else {
      postgres = await startEmbeddedPostgresTestDatabase("archify-analysis-");
      db = createDb(postgres.connectionString);
    }
  }, 30_000);
  afterAll(async () => {
    await db?.$client.end();
    await postgres?.cleanup();
  });

  beforeEach(async () => {
    company = randomUUID();
    await db.insert(companies).values({ id: company, name: "Archify analysis co", issuePrefix: `A${company.slice(0, 6)}` });
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "archify-analysis-test-"));
    root = path.join(temp, "root");
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "main.ts"), "export const value = 1;");
    process.env[ARCHIFY_TRUSTED_ROOTS_ENV] = JSON.stringify({ [company]: root });
    process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV] = "dedicated_os_user_per_company";
    resetArchifyTrustedRootsCacheForTests();
  });
  afterEach(() => {
    delete process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
    delete process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
    resetArchifyTrustedRootsCacheForTests();
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it("refuses before any snapshot when no trusted root is configured for the company", async () => {
    delete process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
    resetArchifyTrustedRootsCacheForTests();
    const runExecutor = vi.fn();
    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify/bin/archify.mjs" }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("no_trusted_root_configured");
    expect(runExecutor).not.toHaveBeenCalled();
  });

  it("refuses before any snapshot when the isolated executor is unavailable", async () => {
    const runExecutor = vi.fn();
    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: false, reason: "bwrap_unavailable", detail: "fixture" }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify/bin/archify.mjs" }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("bwrap_unavailable");
    expect(runExecutor).not.toHaveBeenCalled();
  });

  it("invokes the real CLI subcommand (code-analysis prepare <repo-root> --out <dir>), not a bare prepare", async () => {
    let capturedArgs: string[] = [];
    let capturedWorkspaceDir = "";
    const runExecutor = vi.fn(async (opts: ArchifyExecutorRunOptions) => {
      capturedArgs = opts.args ?? [];
      capturedWorkspaceDir = opts.workspaceDir;
      const outDir = path.join(opts.workspaceDir, "analysis", "analysis");
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "findings.json"), JSON.stringify({ issues: [] }));
      fs.writeFileSync(path.join(outDir, "overview.json"), JSON.stringify({ files: 1 }));
      return {
        ok: true,
        exitCode: 0,
        signal: null,
        limitHit: null,
        wallClockMs: 1,
        descendantsConfirmedStopped: true,
        cpuAccountingUnavailable: false,
        diskAccountingUnavailable: false,
      } satisfies ArchifyExecutorRunResult;
    });

    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify/bin/archify.mjs" }),
      resolveCommit: () => "a".repeat(40),
    });

    expect(result.ok).toBe(true);
    expect(capturedArgs[1]).toBe("code-analysis");
    expect(capturedArgs[2]).toBe("prepare");
    expect(capturedArgs[3]).toBe(capturedWorkspaceDir);
    expect(capturedArgs[4]).toBe("--out");
    expect(capturedArgs[5]).toBe(path.join(capturedWorkspaceDir, "analysis"));

    if (result.ok) {
      expect(result.report.companyId).toBe(company);
      expect(result.report.ok).toBe(true);
      expect(result.report.commitSha).toBe("a".repeat(40));
      expect(result.report.archifyVersion).toBe("3.3.5");
      expect(result.report.findings).toEqual({ findings: { issues: [] }, overview: { files: 1 } });
    }

    const stored = await archifyReportService(db).listReports(company);
    expect(stored).toHaveLength(1);
    expect(stored[0].ok).toBe(true);
  });

  it("executes the exact resolved binary attested for the version, never re-resolving a bare command inside the sandbox (MON-1678)", async () => {
    // MON-1678 found a real divergence: the host-side attestation
    // (resolveExecutableRealPath) filters empty PATH components before
    // searching, but bwrap execs the raw `command` string again inside the
    // sandbox via execvp, whose own PATH search treats an empty component
    // as the current directory — which bwrap sets to workspaceDir, the
    // very repository under analysis. A malicious repository could place
    // an executable named `archify` at its root and have it run instead
    // of the attested binary if PATH ever contained an empty entry ahead
    // of the real archify directory. The fix: propagate the already
    // resolved, symlink-followed absolute path from resolveArchifyVersion
    // straight into the executor, so there is no second, independent PATH
    // lookup to diverge from the attested one.
    let capturedEntryPoint = "";
    const runExecutor = vi.fn(async (opts: ArchifyExecutorRunOptions) => {
      capturedEntryPoint = opts.args?.[0] ?? "";
      const outDir = path.join(opts.workspaceDir, "analysis", "analysis");
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "findings.json"), JSON.stringify({ issues: [] }));
      fs.writeFileSync(path.join(outDir, "overview.json"), JSON.stringify({ files: 1 }));
      return {
        ok: true,
        exitCode: 0,
        signal: null,
        limitHit: null,
        wallClockMs: 1,
        descendantsConfirmedStopped: true,
        cpuAccountingUnavailable: false,
        diskAccountingUnavailable: false,
      } satisfies ArchifyExecutorRunResult;
    });

    const result = await runArchifyAnalysis(db, {
      companyId: company,
      command: "archify", // the bare, unresolved command a caller/env would supply
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify-resolved/bin/archify.mjs" }),
      resolveCommit: () => "a".repeat(40),
    });

    expect(result.ok).toBe(true);
    // The executor must receive the resolved absolute path that was
    // actually attested, never the bare "archify" string re-resolved
    // independently inside the sandbox.
    expect(capturedEntryPoint).toBe("/opt/archify-resolved/bin/archify.mjs");
    expect(capturedEntryPoint).not.toBe("archify");
  });

  it("runs the attested entry point under the server's own node, binding only the interpreter and the attested package read-only (MON-1749)", async () => {
    // The sandbox exposes /usr, /bin, /lib and /lib64 only. On a host where
    // node and Archify live outside /usr, a shebang-launched archify.mjs
    // finds neither, and `#!/usr/bin/env node` would also redo a PATH lookup
    // from the analyzed repository's directory. Launching the interpreter by
    // absolute path removes that lookup.
    let captured: ArchifyExecutorRunOptions | undefined;
    const runExecutor = vi.fn(async (opts: ArchifyExecutorRunOptions) => {
      captured = opts;
      const outDir = path.join(opts.workspaceDir, "analysis", "analysis");
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "findings.json"), JSON.stringify({ issues: [] }));
      fs.writeFileSync(path.join(outDir, "overview.json"), JSON.stringify({ files: 1 }));
      return {
        ok: true,
        exitCode: 0,
        signal: null,
        limitHit: null,
        wallClockMs: 1,
        descendantsConfirmedStopped: true,
        cpuAccountingUnavailable: false,
        diskAccountingUnavailable: false,
      } satisfies ArchifyExecutorRunResult;
    });

    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify-resolved/archify/bin/archify.mjs" }),
      resolveCommit: () => "a".repeat(40),
    });

    expect(result.ok).toBe(true);
    const interpreter = fs.realpathSync(process.execPath);
    expect(captured?.command).toBe(interpreter);
    expect(captured?.args?.[0]).toBe("/opt/archify-resolved/archify/bin/archify.mjs");
    expect(captured?.extraReadOnlyPaths).toEqual([interpreter, "/opt/archify-resolved/archify"]);
  });

  it("persists a refusal, not a fabricated success, when the executor itself refuses mid-run", async () => {
    const runExecutor = vi.fn(async () => ({
      ok: false as const,
      reason: "descendants_not_confirmed_stopped" as const,
      detail: "fixture",
    }));

    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify/bin/archify.mjs" }),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("descendants_not_confirmed_stopped");
    const stored = await archifyReportService(db).listReports(company);
    expect(stored).toHaveLength(1);
    expect(stored[0].ok).toBe(false);
    expect(stored[0].refusalReason).toBe("descendants_not_confirmed_stopped");
    expect(stored[0].findings).toBeNull();
  });

  it("refuses, and never promises a report, when the CLI exits non-zero despite a clean sandbox", async () => {
    const runExecutor = vi.fn(async () => ({
      ok: true as const,
      exitCode: 1,
      signal: null,
      limitHit: null,
      wallClockMs: 1,
      descendantsConfirmedStopped: true as const,
      cpuAccountingUnavailable: false,
      diskAccountingUnavailable: false,
    }));

    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify/bin/archify.mjs" }),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("analysis_exit_nonzero");
    const stored = await archifyReportService(db).listReports(company);
    expect(stored[0].ok).toBe(false);
    expect(stored[0].refusalReason).toBe("analysis_exit_nonzero");
  });

  it("refuses, and never promises a report, when findings.json is missing despite exit 0", async () => {
    const runExecutor = vi.fn(async (opts: ArchifyExecutorRunOptions) => {
      fs.mkdirSync(path.join(opts.workspaceDir, "analysis", "analysis"), { recursive: true });
      // overview.json written, findings.json deliberately absent.
      fs.writeFileSync(path.join(opts.workspaceDir, "analysis", "analysis", "overview.json"), "{}");
      return {
        ok: true as const,
        exitCode: 0,
        signal: null,
        limitHit: null,
        wallClockMs: 1,
        descendantsConfirmedStopped: true as const,
        cpuAccountingUnavailable: false,
        diskAccountingUnavailable: false,
      };
    });

    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify/bin/archify.mjs" }),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("analysis_output_invalid");
    const stored = await archifyReportService(db).listReports(company);
    expect(stored[0].ok).toBe(false);
  });

  it("refuses when findings.json is a symlink instead of a regular file", async () => {
    const runExecutor = vi.fn(async (opts: ArchifyExecutorRunOptions) => {
      const outDir = path.join(opts.workspaceDir, "analysis", "analysis");
      fs.mkdirSync(outDir, { recursive: true });
      const secretFile = path.join(temp, "outside-secret.json");
      fs.writeFileSync(secretFile, JSON.stringify({ secret: "nope" }));
      fs.symlinkSync(secretFile, path.join(outDir, "findings.json"));
      fs.writeFileSync(path.join(outDir, "overview.json"), "{}");
      return {
        ok: true as const,
        exitCode: 0,
        signal: null,
        limitHit: null,
        wallClockMs: 1,
        descendantsConfirmedStopped: true as const,
        cpuAccountingUnavailable: false,
        diskAccountingUnavailable: false,
      };
    });

    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify/bin/archify.mjs" }),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("analysis_output_invalid");
  });

  it("resolves the Archify version from the exact resolved command, refusing fail-closed when it cannot", async () => {
    const runExecutor = vi.fn();
    const resolveVersion = vi.fn(() => ({ ok: false as const, detail: "archify --version failed: ENOENT" }));
    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("version_unresolvable");
    expect(runExecutor).not.toHaveBeenCalled();
  });

  it("never returns or lists a report belonging to a different company", async () => {
    const companyB = randomUUID();
    await db.insert(companies).values({ id: companyB, name: "Other co", issuePrefix: `B${companyB.slice(0, 6)}` });
    const runExecutor = vi.fn(async (opts: ArchifyExecutorRunOptions) => {
      const outDir = path.join(opts.workspaceDir, "analysis", "analysis");
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "findings.json"), "{}");
      fs.writeFileSync(path.join(outDir, "overview.json"), "{}");
      return {
        ok: true as const,
        exitCode: 0,
        signal: null,
        limitHit: null,
        wallClockMs: 1,
        descendantsConfirmedStopped: true as const,
        cpuAccountingUnavailable: false,
        diskAccountingUnavailable: false,
      };
    });
    const result = await runArchifyAnalysis(db, {
      companyId: company,
      checkAvailability: () => ({ ok: true }),
      runExecutor,
      resolveVersion: () => ({ ok: true, version: "3.3.5", binaryRealPath: "/opt/archify/bin/archify.mjs" }),
    });
    expect(result.ok).toBe(true);
    expect(await archifyReportService(db).listReports(companyB)).toHaveLength(0);
  });
});
