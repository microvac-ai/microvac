import { spawn, execFile } from "node:child_process";
import { appendFileSync, openSync } from "node:fs";
import { chmod, copyFile, readFile, rename, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

/**
 * The startup safety net's supervisor (ADR 0014, slice 5): a process the
 * server starts after it writes `config.json`, which outlives the server it
 * restarts. It imports only Node built-ins so it runs from the source tree
 * (tsx) and from the published package alike.
 *
 * Steps: restart the server; wait for it to answer its health check; then
 * wait for a human to keep the new file until the confirmation window ends.
 * Without an answer, on a "restore" answer, or when the server does not come
 * back healthy, the previous file is put back and the server restarted.
 */

export const STARTUP_GUARD_FILENAME = "microvac-startup-guard.json";

/**
 * How the server is restarted:
 * - `systemd`: `systemctl --user restart <unit>` (the guard runs in a
 *   transient unit of its own, so the restart does not kill it);
 * - `signal`: SIGTERM, a supervisor (launchd, a container runtime) starts
 *   the server again;
 * - `respawn`: SIGTERM, then the guard starts the same command line again.
 */
export type RestartMode = "systemd" | "signal" | "respawn";

export type StartupGuardPhase = "restarting" | "waiting" | "kept" | "restoring" | "restored" | "done" | "failed";

export interface StartupGuardState {
  version: 1;
  id: string;
  configPath: string;
  backupPath: string;
  /** 0: no confirmation window (a server that does not come back is still restored). */
  windowMinutes: number;
  mode: RestartMode;
  /** systemd unit of the server, for the `systemd` mode. */
  unit: string | null;
  /** Pid of the running server; the server rewrites it when it starts. */
  serverPid: number;
  /** Command line of the server, for the `respawn` mode. */
  command: { argv: string[]; cwd: string } | null;
  /** Health URL of the server under the new file, and under the previous one. */
  healthUrls: { next: string; previous: string };
  requestedAt: string;
  phase: StartupGuardPhase;
  deadline: string | null;
  message: string | null;
  /** A human's answer during the window. */
  decision: { value: "keep" | "restore"; by: string; at: string } | null;
  keys: string[];
  /** Journal entries of the change, recorded by the server once the guard started. */
  changeNumbers: number[];
  changes: { number: number; key: string; before: unknown; after: unknown }[];
  /** Set once the server journaled a restore. */
  reported: boolean;
}

export async function readGuardState(filename: string): Promise<StartupGuardState | null> {
  try {
    return JSON.parse(await readFile(filename, "utf8")) as StartupGuardState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Re-reads the file, applies `patch` when it is still the same change, writes it atomically. */
export async function updateGuardState(
  filename: string,
  id: string,
  patch: (state: StartupGuardState) => Partial<StartupGuardState>,
): Promise<StartupGuardState | null> {
  const current = await readGuardState(filename);
  if (!current || current.id !== id) return null;
  const next = { ...current, ...patch(current) };
  const temporary = `${filename}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, filename);
  return next;
}

/** Phases during which the guard is still at work. */
export function guardActive(state: StartupGuardState | null): boolean {
  return state !== null && (state.phase === "restarting" || state.phase === "waiting" || state.phase === "restoring");
}

export interface GuardDeps {
  now(): number;
  sleep(ms: number): Promise<void>;
  /** True when the URL answers `{ status: "ok" }`. */
  healthy(url: string): Promise<boolean>;
  alive(pid: number): boolean;
  kill(pid: number): void;
  /** `systemctl --user restart <unit>`. */
  restartUnit(unit: string): Promise<void>;
  /** Starts the command detached; resolves with its pid. */
  respawn(command: { argv: string[]; cwd: string }): number;
  restoreFile(state: StartupGuardState): Promise<void>;
  log(message: string): void;
}

export interface GuardTimings {
  startDelayMs: number;
  stopTimeoutMs: number;
  healthTimeoutMs: number;
  pollMs: number;
}

export const DEFAULT_GUARD_TIMINGS: GuardTimings = {
  startDelayMs: 1500,
  // The server drains or hands off its runs before it exits; never SIGKILL
  // it: its embedded PostgreSQL would be left behind.
  stopTimeoutMs: 10 * 60 * 1000,
  healthTimeoutMs: 3 * 60 * 1000,
  pollMs: 2000,
};

async function waitFor(deps: GuardDeps, timeoutMs: number, pollMs: number, check: () => Promise<boolean> | boolean) {
  const deadline = deps.now() + timeoutMs;
  while (true) {
    if (await check()) return true;
    if (deps.now() >= deadline) return false;
    await deps.sleep(pollMs);
  }
}

/** Restarts the server; false when the old one does not stop. */
async function restartServer(
  state: StartupGuardState,
  deps: GuardDeps,
  timings: GuardTimings,
  onRespawn: (pid: number) => Promise<unknown>,
): Promise<boolean> {
  if (state.mode === "systemd" && state.unit) {
    await deps.restartUnit(state.unit);
    return true;
  }
  const pid = state.serverPid;
  if (deps.alive(pid)) deps.kill(pid);
  const stopped = await waitFor(deps, timings.stopTimeoutMs, timings.pollMs, () => !deps.alive(pid));
  if (!stopped) return false;
  if (state.mode === "respawn" && state.command) {
    const child = deps.respawn(state.command);
    deps.log(`started the server again (pid ${child})`);
    if (child > 0) await onRespawn(child);
  }
  return true;
}

/** Runs the safety net for the change in `filename`; resolves with its last phase. */
export async function runStartupGuard(
  filename: string,
  deps: GuardDeps,
  timings: GuardTimings = DEFAULT_GUARD_TIMINGS,
): Promise<StartupGuardPhase | null> {
  const initial = await readGuardState(filename);
  if (!initial || initial.phase !== "restarting") return initial?.phase ?? null;
  const id = initial.id;
  const set = (patch: Partial<StartupGuardState>) => updateGuardState(filename, id, () => patch);
  const read = async () => (await readGuardState(filename)) ?? initial;
  const respawned = (pid: number) => set({ serverPid: pid });

  const restore = async (reason: string): Promise<StartupGuardPhase> => {
    deps.log(`restoring the previous config.json: ${reason}`);
    await set({ phase: "restoring", message: reason, deadline: null });
    await deps.restoreFile(await read());
    if (!(await restartServer(await read(), deps, timings, respawned))) {
      await set({ phase: "failed", message: `${reason}; the server did not stop to load the previous file` });
      return "failed";
    }
    const back = await waitFor(deps, timings.healthTimeoutMs, timings.pollMs, () => deps.healthy(initial.healthUrls.previous));
    const phase: StartupGuardPhase = back ? "restored" : "failed";
    await set({ phase, message: back ? reason : `${reason}; the server did not come back with the previous file either` });
    return phase;
  };

  await deps.sleep(timings.startDelayMs);
  deps.log(`restarting the server (${initial.mode}) for ${initial.keys.join(", ")}`);
  if (!(await restartServer(initial, deps, timings, respawned))) {
    // The old server still runs on the previous file: put it back so both agree.
    await deps.restoreFile(initial);
    await set({ phase: "failed", message: "The server did not stop; the previous config.json is back in place" });
    return "failed";
  }
  const up = await waitFor(deps, timings.healthTimeoutMs, timings.pollMs, () => deps.healthy(initial.healthUrls.next));
  if (!up) return restore("The server did not come back healthy with the new config.json");
  if (initial.windowMinutes <= 0) {
    await set({ phase: "done", message: null });
    return "done";
  }
  const deadline = deps.now() + initial.windowMinutes * 60_000;
  await set({ phase: "waiting", deadline: new Date(deadline).toISOString() });
  deps.log(`waiting ${initial.windowMinutes} minutes for a human to keep the change`);
  while (true) {
    const state = await read();
    if (state.decision?.value === "keep") {
      await set({ phase: "kept", deadline: null, message: null });
      return "kept";
    }
    if (state.decision?.value === "restore") return restore("An instance admin asked to restore the previous config.json");
    if (deps.now() >= deadline) {
      return restore(`Nobody kept the change within ${initial.windowMinutes} minutes`);
    }
    await deps.sleep(timings.pollMs);
  }
}

function processDeps(logFile: string | null): GuardDeps {
  const log = (message: string) => {
    const line = `${new Date().toISOString()} microvac startup safety net: ${message}\n`;
    if (logFile) {
      try {
        appendFileSync(logFile, line);
        return;
      } catch {
        // fall through to stderr
      }
    }
    process.stderr.write(line);
  };
  return {
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    healthy: async (url) => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
        if (!response.ok) return false;
        const body = (await response.json()) as { status?: unknown };
        return body.status === "ok";
      } catch {
        return false;
      }
    },
    alive: (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
      }
    },
    kill: (pid) => {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // already gone
      }
    },
    restartUnit: (unit) =>
      new Promise((resolve, reject) => {
        execFile("systemctl", ["--user", "restart", unit], (error) => (error ? reject(error) : resolve()));
      }),
    respawn: (command) => {
      const out = logFile ? openSync(logFile, "a") : "ignore";
      const [file, ...args] = command.argv;
      const child = spawn(file!, args, { cwd: command.cwd, env: process.env, detached: true, stdio: ["ignore", out, out] });
      child.unref();
      return child.pid ?? -1;
    },
    restoreFile: async (state) => {
      const temporary = `${state.configPath}.${process.pid}.restore.tmp`;
      await copyFile(state.backupPath, temporary);
      await rename(temporary, state.configPath);
    },
    log,
  };
}

/** `node startup-guard.js <state file> [log file]` */
async function main(): Promise<void> {
  const [filename, logFile] = process.argv.slice(2);
  if (!filename) {
    process.stderr.write("usage: startup-guard <state file> [log file]\n");
    process.exit(2);
  }
  const deps = processDeps(logFile ?? null);
  try {
    const phase = await runStartupGuard(filename, deps);
    deps.log(`finished: ${phase ?? "nothing to do"}`);
  } catch (error) {
    deps.log(`failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
