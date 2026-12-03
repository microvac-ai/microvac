import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MicrovacConfigChange, MicrovacStartupStatus } from "@paperclipai/shared";
import { conflict, HttpError } from "../../errors.js";
import { writePrivateJsonFile } from "./json-file.js";
import type { ConfigJournal } from "./journal.js";
import { StartupConfigFile } from "./startup-file.js";
import {
  guardActive,
  readGuardState,
  STARTUP_GUARD_FILENAME,
  updateGuardState,
  type RestartMode,
  type StartupGuardState,
} from "./startup-guard.js";

/**
 * Server side of the startup safety net (ADR 0014, slice 5): writes
 * `config.json`, starts the supervisor process (`startup-guard.ts`) that
 * restarts the server and restores the previous file when nobody keeps the
 * change, records a human's answer, and journals a restore once the server
 * is back.
 */

export const STARTUP_GUARD_LOG_FILENAME = "microvac-startup-guard.log";

/** Actor of the journal entries a restore adds. */
export const SAFETY_NET_ACTOR = { type: "system", id: "startup-safety-net" } as const;

export interface RestartEnvironment {
  env: NodeJS.ProcessEnv;
  /** Contents of `/proc/self/cgroup`, or null off Linux. */
  cgroup: string | null;
  systemdRunAvailable: boolean;
}

/** The systemd unit a cgroup line names (`…/microvac.service`), if any. */
export function systemdUnitOf(cgroup: string | null): string | null {
  if (!cgroup) return null;
  for (const line of cgroup.split("\n")) {
    const match = /\/([^/]+\.service)\s*$/.exec(line.trim());
    if (match) return match[1]!;
  }
  return null;
}

/**
 * How this server restarts: `MICROVAC_RESTART_MODE` when set; `systemd` under
 * a systemd service (with `systemd-run` to escape its cgroup); `signal` under
 * launchd, whose job comes back by itself; `respawn` otherwise.
 */
export function detectRestartMode(environment: RestartEnvironment): { mode: RestartMode; unit: string | null } {
  const forced = environment.env.MICROVAC_RESTART_MODE?.trim();
  const unit = systemdUnitOf(environment.cgroup);
  if (forced === "systemd" || forced === "signal" || forced === "respawn") {
    if (forced === "systemd" && !unit) throw new Error("MICROVAC_RESTART_MODE=systemd but the server runs in no systemd service");
    return { mode: forced, unit: forced === "systemd" ? unit : null };
  }
  if (environment.env.INVOCATION_ID && unit && environment.systemdRunAvailable) return { mode: "systemd", unit };
  if (environment.env.XPC_SERVICE_NAME && environment.env.XPC_SERVICE_NAME !== "0") return { mode: "signal", unit: null };
  return { mode: "respawn", unit: null };
}

const WILDCARD_HOSTS = new Set(["", "0.0.0.0", "::", "[::]"]);

/** Where the server answers its health check under `file` (the PORT variable wins, as in `config.ts`). */
export function healthUrlFor(file: Record<string, unknown>, env: NodeJS.ProcessEnv): string {
  const server = (file.server && typeof file.server === "object" ? file.server : {}) as { host?: unknown; port?: unknown };
  const port = Number(env.PORT) || (typeof server.port === "number" ? server.port : 0) || 3100;
  const configured = typeof server.host === "string" ? server.host.trim() : "";
  const host = WILDCARD_HOSTS.has(configured) || configured === "localhost" ? "127.0.0.1" : configured;
  return `http://${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${port}/api/health`;
}

function systemdRunAvailable(): boolean {
  const dirs = (process.env.PATH ?? "").split(path.delimiter);
  return dirs.some((dir) => dir && existsSync(path.join(dir, "systemd-run")));
}

export function currentRestartEnvironment(): RestartEnvironment {
  let cgroup: string | null = null;
  try {
    cgroup = readFileSync("/proc/self/cgroup", "utf8");
  } catch {
    cgroup = null;
  }
  return { env: process.env, cgroup, systemdRunAvailable: systemdRunAvailable() };
}

/** The supervisor script next to this module: compiled `.js`, or `.ts` when the server runs from source. */
function guardScript(): string {
  const js = fileURLToPath(new URL("./startup-guard.js", import.meta.url));
  return existsSync(js) ? js : fileURLToPath(new URL("./startup-guard.ts", import.meta.url));
}

/** Starts the supervisor so that it outlives this server. */
export async function launchGuard(state: StartupGuardState, stateFile: string, logFile: string): Promise<void> {
  const args = [...process.execArgv, guardScript(), stateFile, logFile];
  if (state.mode === "systemd") {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        "systemd-run",
        [
          "--user",
          "--collect",
          "--quiet",
          `--unit=microvac-startup-guard-${state.id.slice(0, 8)}`,
          `--working-directory=${process.cwd()}`,
          process.execPath,
          ...args,
        ],
        { stdio: "ignore", env: process.env },
      );
      child.once("error", reject);
      child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`systemd-run exited with code ${code}`))));
    });
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: process.cwd(), env: process.env, detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export interface StartupRestarterOptions {
  file: StartupConfigFile;
  /** Directory of `microvac.yml`, where the guard's state and log live. */
  directory: string;
  windowMinutes: () => Promise<number>;
  /**
   * Writes the hot-restart intent so the restart hands agent runs over (best
   * effort); resolves with what undoes it when the supervisor cannot start.
   */
  prepareRestart?: () => Promise<(() => Promise<void>) | void>;
  launch?: (state: StartupGuardState, stateFile: string, logFile: string) => Promise<void>;
  environment?: () => RestartEnvironment;
  now?: () => Date;
}

/** What `write` hands back: record the journal entries once they exist. */
export interface StartupWrite {
  record(changes: MicrovacConfigChange[]): Promise<void>;
}

export class StartupRestarter {
  readonly stateFile: string;
  readonly logFile: string;

  constructor(private readonly options: StartupRestarterOptions) {
    this.stateFile = path.join(options.directory, STARTUP_GUARD_FILENAME);
    this.logFile = path.join(options.directory, STARTUP_GUARD_LOG_FILENAME);
  }

  get file(): StartupConfigFile {
    return this.options.file;
  }

  state(): Promise<StartupGuardState | null> {
    return readGuardState(this.stateFile);
  }

  async status(): Promise<MicrovacStartupStatus> {
    const state = await this.state();
    if (!state) return { change: null };
    return {
      change: {
        id: state.id,
        phase: state.phase,
        keys: state.keys,
        changeNumbers: state.changeNumbers,
        requestedAt: state.requestedAt,
        deadline: state.deadline,
        windowMinutes: state.windowMinutes,
        message: state.message,
      },
    };
  }

  /** 409 while the previous change is still restarting or waiting for an answer. */
  async assertIdle(): Promise<void> {
    if (guardActive(await this.state())) {
      throw conflict("The previous config.json change is still restarting or waiting to be kept", {
        code: "startup_change_pending",
      });
    }
  }

  /**
   * Writes `next` to `config.json` (the previous file kept as a backup) and
   * starts the supervised restart. On a failure to start the supervisor the
   * previous file is put back and the write fails.
   */
  async write(next: Record<string, unknown>, keys: string[]): Promise<StartupWrite> {
    await this.assertIdle();
    const environment = (this.options.environment ?? currentRestartEnvironment)();
    const { mode, unit } = detectRestartMode(environment);
    const previous = await this.options.file.read();
    const state: StartupGuardState = {
      version: 1,
      id: randomUUID(),
      configPath: this.options.file.filename,
      backupPath: this.options.file.backupFilename,
      windowMinutes: await this.options.windowMinutes(),
      mode,
      unit,
      serverPid: process.pid,
      command: mode === "respawn" ? { argv: [process.execPath, ...process.execArgv, ...process.argv.slice(1)], cwd: process.cwd() } : null,
      healthUrls: { next: healthUrlFor(next, environment.env), previous: healthUrlFor(previous, environment.env) },
      requestedAt: (this.options.now?.() ?? new Date()).toISOString(),
      phase: "restarting",
      deadline: null,
      message: null,
      decision: null,
      keys,
      changeNumbers: [],
      changes: [],
      reported: false,
    };
    await this.options.file.replace(next);
    let undoPrepare: (() => Promise<void>) | void = undefined;
    try {
      await writePrivateJsonFile(this.stateFile, state);
      undoPrepare = await this.options.prepareRestart?.().catch(() => undefined);
      await (this.options.launch ?? launchGuard)(state, this.stateFile, this.logFile);
    } catch (error) {
      await this.options.file.restore();
      if (undoPrepare) await undoPrepare().catch(() => undefined);
      await updateGuardState(this.stateFile, state.id, () => ({
        phase: "failed",
        message: `The restart could not start: ${error instanceof Error ? error.message : String(error)}`,
      })).catch(() => undefined);
      throw new HttpError(500, "config.json was not changed: the supervised restart could not start", {
        code: "startup_restart_unavailable",
      });
    }
    return {
      record: async (changes) => {
        await updateGuardState(this.stateFile, state.id, () => ({
          changeNumbers: changes.map((change) => change.number),
          changes: changes.map((change) => ({ number: change.number, key: change.key, before: change.before, after: change.after })),
        }));
      },
    };
  }

  /** A human's answer during the confirmation window. */
  async decide(value: "keep" | "restore", by: string): Promise<MicrovacStartupStatus> {
    const state = await this.state();
    if (!state || (state.phase !== "waiting" && state.phase !== "restarting")) {
      throw conflict("No config.json change is waiting for an answer", { code: "startup_change_not_waiting" });
    }
    await updateGuardState(this.stateFile, state.id, () => ({
      decision: { value, by, at: (this.options.now?.() ?? new Date()).toISOString() },
    }));
    return this.status();
  }

  /**
   * At server start, and then until the safety net settles: tells the
   * supervisor this server's pid, and journals a restore it made (one undo
   * entry per change, actor the safety net). Resolves with true once there
   * is nothing left to do.
   */
  async reconcile(journal: ConfigJournal | null): Promise<boolean> {
    const state = await this.state();
    if (!state || state.reported) return true;
    if (guardActive(state)) {
      if (state.serverPid !== process.pid) {
        await updateGuardState(this.stateFile, state.id, () => ({ serverPid: process.pid }));
      }
      return false;
    }
    if (!journal) return false;
    if (state.phase === "restored") {
      await journal.append(
        state.changes.map((change) => ({
          key: change.key,
          scope: "startup" as const,
          before: change.after,
          after: change.before,
          actor: { ...SAFETY_NET_ACTOR },
          origin: "direct" as const,
          confirmationId: null,
          undoOf: change.number,
          undoable: true,
        })),
      );
    }
    await updateGuardState(this.stateFile, state.id, () => ({ reported: true }));
    return true;
  }
}

let active: StartupRestarter | null = null;

export function activeStartupRestarter(): StartupRestarter | null {
  return active;
}

export function mountStartupRestarter(restarter: StartupRestarter): () => void {
  active = restarter;
  return () => {
    if (active === restarter) active = null;
  };
}
