// @ts-check
/**
 * The `bw` command line (Bitwarden Password Manager CLI). Every call runs
 * `bw` with its own app-data directory and without a TTY. Calls go one at a
 * time through a single queue: one `bw` process per Microvac instance.
 * Secrets go through the environment or stdin, never the command line.
 */
import { execFile } from "node:child_process";

/** Longest message kept from `bw` output in an error. */
const MAX_ERROR_TEXT = 200;

/**
 * @typedef {{ env?: Record<string, string>, stdin?: string, session?: string | null }} BwRunOptions
 * @typedef {{ run(args: string[], options?: BwRunOptions): Promise<string>, json(args: string[], options?: BwRunOptions): Promise<any> }} BwClient
 */

export class BwCommandError extends Error {
  /**
   * @param {string} message first line of the `bw` output, cut short
   * @param {number | null} exitCode
   */
  constructor(message, exitCode) {
    super(message);
    this.name = "BwCommandError";
    this.exitCode = exitCode;
  }
}

/**
 * The first line of `bw`'s error output, cut short; it never holds a value.
 * @param {string} stdout
 * @param {string} stderr
 */
function errorText(stdout, stderr) {
  const text = `${stderr || ""}\n${stdout || ""}`.split("\n").map((line) => line.trim()).find(Boolean) ?? "bw failed";
  return text.length > MAX_ERROR_TEXT ? `${text.slice(0, MAX_ERROR_TEXT)}…` : text;
}

let queue = Promise.resolve();

/**
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
function serial(task) {
  const next = queue.then(task, task);
  queue = next.then(() => undefined, () => undefined);
  return next;
}

/**
 * @param {{ binary: () => Promise<string>, appDataDir: string, timeoutMs?: number }} options
 * @returns {BwClient}
 */
export function createBwClient({ binary, appDataDir, timeoutMs = 60_000 }) {
  /** @type {BwClient["run"]} */
  const run = (args, options = {}) => serial(async () => {
    const file = await binary();
    const env = {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? appDataDir,
      BITWARDENCLI_APPDATA_DIR: appDataDir,
      BW_NOINTERACTION: "true",
      ...(options.session ? { BW_SESSION: options.session } : {}),
      ...options.env,
    };
    return new Promise((resolve, reject) => {
      const child = execFile(file, [...args, "--nointeraction"], { env, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) {
          reject(new BwCommandError(errorText(String(stdout), String(stderr)), typeof error.code === "number" ? error.code : null));
          return;
        }
        resolve(String(stdout));
      });
      child.stdin?.end(options.stdin ?? "");
    });
  });
  return {
    run,
    async json(args, options) {
      const out = await run(args, options);
      try {
        return JSON.parse(out);
      } catch {
        throw new BwCommandError("bw returned output that is not JSON", null);
      }
    },
  };
}
