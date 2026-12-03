// Microvac core updates (ADR 0012): runs the CLI update in a process that
// survives the restart of the server that started it.
//
// Under systemd the server's own cgroup is killed on restart, so the CLI runs in
// a transient user unit (`systemd-run --user`). Elsewhere it is a detached
// process group. Either way it writes its output to `<run>.log` and its exit
// code to `<run>.exit`, which the next server reads to finish the run.

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Environment the CLI needs to find the instance, npm and the user service manager. */
const FORWARDED_ENV = [
  "PATH",
  "HOME",
  "USER",
  "LANG",
  "PAPERCLIP_HOME",
  "PAPERCLIP_INSTANCE_ID",
  "PAPERCLIP_CONFIG",
  "DATABASE_URL",
  "XDG_RUNTIME_DIR",
  "XDG_CONFIG_HOME",
  "DBUS_SESSION_BUS_ADDRESS",
  "MICROVAC_NPM_REGISTRY",
] as const;

export interface UpdateProcessHandle {
  /** systemd unit name, or null for a detached process. */
  unit: string | null;
  pid: number | null;
  logFile: string;
  exitFile: string;
}

export interface UpdateProcessOutcome {
  /** Null while the process runs. */
  exitCode: number | null;
  /** The process is gone without writing its exit code. */
  lost: boolean;
}

export interface UpdateProcessLauncher {
  start(input: { runId: string; args: string[]; env: NodeJS.ProcessEnv }): Promise<UpdateProcessHandle>;
  outcome(handle: UpdateProcessHandle): Promise<UpdateProcessOutcome>;
  logTail(handle: UpdateProcessHandle, lines: number): string[];
}

// Spinner frames and colours of the CLI's interactive output.
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
/** A spinner redraws its line: carriage return, or cursor to column 1 (`ESC[1G`, `ESC[G`). */
const LINE_REDRAW = /\r(?!\n)|\u001b\[1?G/g;
const SPINNER_ONLY = /^[\s◒◐◓◑│]*$/u;
/** The CLI banner: block and box-drawing characters only. */
const BANNER_ART = /^[\s█╗╔╝╚═║─]+$/u;

/** Last lines of the CLI output as a terminal would show them, without colours, spinner frames or banner. */
export function tailOfLog(text: string, lines: number): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const redraws = line.split(LINE_REDRAW);
      return redraws[redraws.length - 1]!.replace(ANSI, "").trimEnd();
    })
    .filter((line) => line && !SPINNER_ONLY.test(line) && !BANNER_ART.test(line))
    .slice(-lines);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readExitCode(exitFile: string): number | null {
  try {
    const value = Number.parseInt(fs.readFileSync(exitFile, "utf8").trim(), 10);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function createUpdateProcessLauncher(options: { runDir: string; useSystemd?: boolean }): UpdateProcessLauncher {
  const useSystemd = options.useSystemd ?? (process.platform === "linux" && Boolean(process.env.INVOCATION_ID));
  // `sh -c` writes the exit code once the CLI ends, whatever ended it.
  const wrapper = 'log="$1"; exit_file="$2"; shift 2; "$@" >>"$log" 2>&1; echo $? >"$exit_file"';

  return {
    async start({ runId, args, env }) {
      fs.mkdirSync(options.runDir, { recursive: true });
      const logFile = path.join(options.runDir, `${runId}.log`);
      const exitFile = path.join(options.runDir, `${runId}.exit`);
      fs.rmSync(exitFile, { force: true });
      const command = ["/bin/sh", "-c", wrapper, "microvac-update", logFile, exitFile, ...args];
      if (useSystemd) {
        const unit = `microvac-update-${runId}`;
        const setenv = FORWARDED_ENV.filter((name) => env[name] !== undefined).map((name) => `--setenv=${name}=${env[name]}`);
        // The updater, not the server or its database, goes first if memory runs out.
        await execFileAsync("systemd-run", ["--user", "--collect", "--quiet", `--unit=${unit}`, "--property=OOMScoreAdjust=500", ...setenv, ...command], {
          env,
          timeout: 30_000,
        });
        return { unit, pid: null, logFile, exitFile };
      }
      const forwarded = Object.fromEntries(FORWARDED_ENV.filter((name) => env[name] !== undefined).map((name) => [name, env[name]]));
      const child = spawn(command[0]!, command.slice(1), { detached: true, stdio: "ignore", env: forwarded });
      child.unref();
      return { unit: null, pid: child.pid ?? null, logFile, exitFile };
    },

    async outcome(handle) {
      const exitCode = readExitCode(handle.exitFile);
      if (exitCode !== null) return { exitCode, lost: false };
      if (handle.unit) {
        const active = await execFileAsync("systemctl", ["--user", "is-active", handle.unit], { timeout: 10_000 })
          .then(({ stdout }) => stdout.trim())
          .catch((error: { stdout?: string }) => String(error.stdout ?? "").trim());
        // The exit code is written just before the unit ends: read it once more.
        if (active === "active" || active === "activating") return { exitCode: null, lost: false };
        const late = readExitCode(handle.exitFile);
        return late !== null ? { exitCode: late, lost: false } : { exitCode: null, lost: true };
      }
      if (handle.pid !== null && isAlive(handle.pid)) return { exitCode: null, lost: false };
      const late = readExitCode(handle.exitFile);
      return late !== null ? { exitCode: late, lost: false } : { exitCode: null, lost: true };
    },

    logTail(handle, lines) {
      try {
        return tailOfLog(fs.readFileSync(handle.logFile, "utf8"), lines);
      } catch {
        return [];
      }
    },
  };
}
