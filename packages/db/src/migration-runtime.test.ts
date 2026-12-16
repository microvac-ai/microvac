import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ensurePostgresDatabase = vi.fn(async () => "exists" as const);
const getPostgresDataDirectory = vi.fn(async () => null as string | null);

vi.mock("./client.js", () => ({
  ensurePostgresDatabase: (...args: unknown[]) => ensurePostgresDatabase(...(args as [])),
  getPostgresDataDirectory: (...args: unknown[]) => getPostgresDataDirectory(...(args as [])),
}));

const embeddedPostgresInstances: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];

vi.mock("embedded-postgres", () => ({
  default: class FakeEmbeddedPostgres {
    start = vi.fn(async () => {});
    stop = vi.fn(async () => {});
    initialise = vi.fn(async () => {});
    constructor() {
      embeddedPostgresInstances.push(this);
    }
  },
}));

// `migration-runtime.ts` is imported after the mocks above are registered, per
// vitest's hoisting of `vi.mock`.
const { resolveMigrationConnection } = await import("./migration-runtime.js");
const { resolveEmbeddedPostgresBinaryRoot } = await import("./embedded-postgres-native.js");

function binaryRootMarkerPath(dataDir: string): string {
  return path.resolve(dataDir, ".embedded-postgres-binary-root");
}

function writePostmasterPidFile(dataDir: string, pid: number, port: number): void {
  writeFileSync(path.resolve(dataDir, "postmaster.pid"), `${pid}\n${dataDir}\n0\n${port}\n`);
}

describe("resolveMigrationConnection (embedded PostgreSQL orphan recovery)", () => {
  let dataDir: string;
  let configDir: string;
  let longRunningProcess: ChildProcess;
  const previousEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "microvac-embedded-pg-data-"));
    configDir = mkdtempSync(path.join(tmpdir(), "microvac-embedded-pg-config-"));
    writeFileSync(path.resolve(dataDir, "PG_VERSION"), "16\n");

    previousEnv.DATABASE_URL = process.env.DATABASE_URL;
    previousEnv.PAPERCLIP_CONFIG = process.env.PAPERCLIP_CONFIG;
    delete process.env.DATABASE_URL;

    const configPath = path.resolve(configDir, "config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        database: {
          mode: "embedded-postgres",
          embeddedPostgresDataDir: dataDir,
          embeddedPostgresPort: 54399,
        },
      }),
    );
    process.env.PAPERCLIP_CONFIG = configPath;

    // A real, long-lived process whose pid we can validly signal, standing in
    // for an embedded PostgreSQL postmaster the test does not actually start.
    longRunningProcess = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });

    embeddedPostgresInstances.length = 0;
    ensurePostgresDatabase.mockClear();
    getPostgresDataDirectory.mockClear();
  });

  afterEach(() => {
    if (!longRunningProcess.killed) longRunningProcess.kill("SIGKILL");
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(configDir, { recursive: true, force: true });
    if (previousEnv.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousEnv.DATABASE_URL;
    if (previousEnv.PAPERCLIP_CONFIG === undefined) delete process.env.PAPERCLIP_CONFIG;
    else process.env.PAPERCLIP_CONFIG = previousEnv.PAPERCLIP_CONFIG;
  });

  it("stops an orphaned postmaster whose recorded binaries are gone and starts fresh", async () => {
    const pid = longRunningProcess.pid!;
    writePostmasterPidFile(dataDir, pid, 54399);
    writeFileSync(binaryRootMarkerPath(dataDir), "/nonexistent/pruned-install/@embedded-postgres/linux-x64");

    const connection = await resolveMigrationConnection();

    expect(() => process.kill(pid, 0)).toThrow();
    expect(embeddedPostgresInstances).toHaveLength(1);
    expect(embeddedPostgresInstances[0]!.start).toHaveBeenCalledTimes(1);
    expect(existsSync(binaryRootMarkerPath(dataDir))).toBe(true);
    const recordedRoot = readFileSync(binaryRootMarkerPath(dataDir), "utf8").trim();
    expect(recordedRoot).not.toBe("/nonexistent/pruned-install/@embedded-postgres/linux-x64");
    expect(recordedRoot).toBe(resolveEmbeddedPostgresBinaryRoot());

    await connection.stop();
    expect(embeddedPostgresInstances[0]!.stop).toHaveBeenCalledTimes(1);
  });

  it("reuses a running postmaster whose recorded binaries still match this install", async () => {
    const pid = longRunningProcess.pid!;
    writePostmasterPidFile(dataDir, pid, 54399);
    const currentRoot = resolveEmbeddedPostgresBinaryRoot();
    if (currentRoot) writeFileSync(binaryRootMarkerPath(dataDir), currentRoot);

    await resolveMigrationConnection();

    // The postmaster was left running untouched, and no fresh instance was created.
    expect(() => process.kill(pid, 0)).not.toThrow();
    expect(embeddedPostgresInstances).toHaveLength(0);
    expect(ensurePostgresDatabase).toHaveBeenCalled();
  });
});
