import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { ensurePostgresDatabase, getPostgresDataDirectory } from "./client.js";
import { createEmbeddedPostgresLogBuffer, formatEmbeddedPostgresError } from "./embedded-postgres-error.js";
import { prepareEmbeddedPostgresNativeRuntime, resolveEmbeddedPostgresBinaryRoot } from "./embedded-postgres-native.js";
import { resolveDatabaseTarget } from "./runtime-config.js";

type EmbeddedPostgresInstance = {
  initialise(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
};

type EmbeddedPostgresCtor = new (opts: {
  databaseDir: string;
  user: string;
  password: string;
  port: number;
  persistent: boolean;
  initdbFlags?: string[];
  onLog?: (message: unknown) => void;
  onError?: (message: unknown) => void;
}) => EmbeddedPostgresInstance;

export type MigrationConnection = {
  connectionString: string;
  source: string;
  stop: () => Promise<void>;
};

function readRunningPostmasterPid(postmasterPidFile: string): number | null {
  if (!existsSync(postmasterPidFile)) return null;
  try {
    const pid = Number(readFileSync(postmasterPidFile, "utf8").split("\n")[0]?.trim());
    if (!Number.isInteger(pid) || pid <= 0) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

function readPidFilePort(postmasterPidFile: string): number | null {
  if (!existsSync(postmasterPidFile)) return null;
  try {
    const lines = readFileSync(postmasterPidFile, "utf8").split("\n");
    const port = Number(lines[3]?.trim());
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

/** Sidecar recording which install's binaries started the Postgres cluster
 * currently persisted at `dataDir`. Embedded Postgres runs `persistent: true`
 * and survives a Microvac update on its own, but installation pruning only
 * keeps the current and two previous payloads; without this marker, a
 * long-lived process can outlive the payload that provides its binaries
 * (e.g. `plpgsql`), which then fails the moment it is needed. */
function binaryRootMarkerFile(dataDir: string): string {
  return path.resolve(dataDir, ".embedded-postgres-binary-root");
}

/** Reads the binary-root marker for `dataDir`, if any. Installation pruning
 * reads this (via `@paperclipai/db/migration-runtime`) to avoid deleting the
 * payload a running embedded Postgres still depends on. */
export function readEmbeddedPostgresBinaryRootMarker(dataDir: string): string | null {
  const file = binaryRootMarkerFile(dataDir);
  if (!existsSync(file)) return null;
  try {
    const value = readFileSync(file, "utf8").trim();
    return value || null;
  } catch {
    return null;
  }
}

function writeRecordedBinaryRoot(dataDir: string, binaryRoot: string | null): void {
  const file = binaryRootMarkerFile(dataDir);
  if (!binaryRoot) {
    rmSync(file, { force: true });
    return;
  }
  writeFileSync(file, binaryRoot, "utf8");
}

/** A recorded binary root is stale when it no longer matches the binaries
 * this process would use to start a fresh cluster, or when that recorded
 * path has since been removed from disk (installation pruning). When the
 * current binary root cannot be determined (unsupported platform), never
 * report staleness: there is nothing reliable to compare against. */
function isRecordedBinaryRootStale(recorded: string | null, current: string | null): boolean {
  if (!current) return false;
  if (!recorded) return false;
  if (recorded !== current) return true;
  return !existsSync(recorded);
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Cleanly stops an embedded Postgres process that this run determined is
 * orphaned (started from binaries that are no longer on disk): SIGINT first
 * (fast shutdown, matching the manual incident response), escalating to
 * SIGTERM then SIGKILL if it does not exit in time. Always clears the stale
 * `postmaster.pid` so the next start does not mistake it for still running. */
async function stopOrphanedEmbeddedPostgres(pid: number, postmasterPidFile: string): Promise<void> {
  const signals: Array<{ signal: NodeJS.Signals; waitMs: number }> = [
    { signal: "SIGINT", waitMs: 10_000 },
    { signal: "SIGTERM", waitMs: 5_000 },
    { signal: "SIGKILL", waitMs: 2_000 },
  ];
  for (const { signal, waitMs } of signals) {
    if (!isProcessAlive(pid)) break;
    try {
      process.kill(pid, signal);
    } catch {
      break;
    }
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline && isProcessAlive(pid)) {
      await delay(100);
    }
  }
  rmSync(postmasterPidFile, { force: true });
}

async function isPortInUse(port: number): Promise<boolean> {
  return await new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once("error", (error: NodeJS.ErrnoException) => {
      resolve(error.code === "EADDRINUSE");
    });
    server.listen(port, "127.0.0.1", () => {
      server.close();
      resolve(false);
    });
  });
}

async function findAvailablePort(startPort: number): Promise<number> {
  const maxLookahead = 20;
  let port = startPort;
  for (let i = 0; i < maxLookahead; i += 1, port += 1) {
    if (!(await isPortInUse(port))) return port;
  }
  throw new Error(
    `Embedded PostgreSQL could not find a free port from ${startPort} to ${startPort + maxLookahead - 1}`,
  );
}

async function loadEmbeddedPostgresCtor(): Promise<EmbeddedPostgresCtor> {
  try {
    const mod = await import("embedded-postgres");
    return mod.default as EmbeddedPostgresCtor;
  } catch {
    throw new Error(
      "Embedded PostgreSQL support requires dependency `embedded-postgres`. Reinstall dependencies and try again.",
    );
  }
}

async function ensureEmbeddedPostgresConnection(
  dataDir: string,
  preferredPort: number,
): Promise<MigrationConnection> {
  const EmbeddedPostgres = await loadEmbeddedPostgresCtor();
  await prepareEmbeddedPostgresNativeRuntime();
  const currentBinaryRoot = resolveEmbeddedPostgresBinaryRoot();
  const selectedPort = await findAvailablePort(preferredPort);
  const postmasterPidFile = path.resolve(dataDir, "postmaster.pid");
  const pgVersionFile = path.resolve(dataDir, "PG_VERSION");
  let runningPid = readRunningPostmasterPid(postmasterPidFile);
  const runningPort = readPidFilePort(postmasterPidFile);
  const preferredAdminConnectionString = `postgres://paperclip:***@127.0.0.1:${preferredPort}/postgres`;
  const logBuffer = createEmbeddedPostgresLogBuffer();

  if (runningPid) {
    const recordedBinaryRoot = readEmbeddedPostgresBinaryRootMarker(dataDir);
    if (isRecordedBinaryRootStale(recordedBinaryRoot, currentBinaryRoot)) {
      process.emitWarning(
        `Embedded PostgreSQL at ${dataDir} (pid=${runningPid}) was started from binaries that are no ` +
        `longer on disk (recorded at ${recordedBinaryRoot ?? "unknown"}). Stopping it cleanly and ` +
        `restarting on the current installation's binaries.`,
      );
      await stopOrphanedEmbeddedPostgres(runningPid, postmasterPidFile);
      writeRecordedBinaryRoot(dataDir, null);
      runningPid = null;
    }
  }

  if (!runningPid && existsSync(pgVersionFile)) {
    try {
      const actualDataDir = await getPostgresDataDirectory(preferredAdminConnectionString);
      const matchesDataDir =
        typeof actualDataDir === "string" &&
        path.resolve(actualDataDir) === path.resolve(dataDir);
      if (!matchesDataDir) {
        throw new Error("reachable postgres does not use the expected embedded data directory");
      }
      await ensurePostgresDatabase(preferredAdminConnectionString, "paperclip");
      process.emitWarning(
        `Adopting an existing PostgreSQL instance on port ${preferredPort} for embedded data dir ${dataDir} because postmaster.pid is missing.`,
      );
      return {
        connectionString: `postgres://paperclip:paperclip@127.0.0.1:${preferredPort}/paperclip`,
        source: `embedded-postgres@${preferredPort}`,
        stop: async () => {},
      };
    } catch {
      // Fall through and attempt to start the configured embedded cluster.
    }
  }

  if (runningPid) {
    const port = runningPort ?? preferredPort;
    const adminConnectionString = `postgres://paperclip:paperclip@127.0.0.1:${port}/postgres`;
    await ensurePostgresDatabase(adminConnectionString, "paperclip");
    return {
      connectionString: `postgres://paperclip:paperclip@127.0.0.1:${port}/paperclip`,
      source: `embedded-postgres@${port}`,
      stop: async () => {},
    };
  }

  const instance = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "paperclip",
    password: "paperclip",
    port: selectedPort,
    persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C", "--lc-messages=C"],
    onLog: logBuffer.append,
    onError: logBuffer.append,
  });

  if (!existsSync(path.resolve(dataDir, "PG_VERSION"))) {
    try {
      await instance.initialise();
    } catch (error) {
      throw formatEmbeddedPostgresError(error, {
        fallbackMessage:
          `Failed to initialize embedded PostgreSQL cluster in ${dataDir} on port ${selectedPort}`,
        recentLogs: logBuffer.getRecentLogs(),
      });
    }
  }
  if (existsSync(postmasterPidFile)) {
    rmSync(postmasterPidFile, { force: true });
  }
  try {
    await instance.start();
  } catch (error) {
    throw formatEmbeddedPostgresError(error, {
      fallbackMessage: `Failed to start embedded PostgreSQL on port ${selectedPort}`,
      recentLogs: logBuffer.getRecentLogs(),
    });
  }
  writeRecordedBinaryRoot(dataDir, currentBinaryRoot);

  const adminConnectionString = `postgres://paperclip:paperclip@127.0.0.1:${selectedPort}/postgres`;
  await ensurePostgresDatabase(adminConnectionString, "paperclip");

  return {
    connectionString: `postgres://paperclip:paperclip@127.0.0.1:${selectedPort}/paperclip`,
    source: `embedded-postgres@${selectedPort}`,
    stop: async () => {
      await instance.stop();
    },
  };
}

export async function resolveMigrationConnection(): Promise<MigrationConnection> {
  const target = resolveDatabaseTarget();
  if (target.mode === "postgres") {
    return {
      connectionString: target.connectionString,
      source: target.source,
      stop: async () => {},
    };
  }

  return ensureEmbeddedPostgresConnection(target.dataDir, target.port);
}
