import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { lastLine } from "./installer.js";

/**
 * Checks that a plugin installed next to `microvac.yml` starts, in a
 * separate Node process, before the kernel is asked to run it. Node keeps an
 * imported ES module for the life of the process, so the kernel cannot load
 * a second version of a package next to the first: a version change is
 * proven here, and the server runs the new code from its next start.
 *
 * The child imports the package as the kernel's loader would (from the
 * config directory), applies it to a bare Cordis context with the entry's
 * config, and waits for it to settle. A plugin that waits for a service only
 * the server provides stays pending: that passes, as the import and the config
 * were accepted.
 */

export type PluginProbe = (name: string, config: Record<string, unknown>) => Promise<void>;

export class PluginStartError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginStartError";
  }
}

const PROBE_FILE = ".microvac-probe.mjs";
const PROBE_TIMEOUT_MS = 60_000;
/** How long the child waits for the plugin to settle. */
const SETTLE_MS = 10_000;

const PROBE_SOURCE = `// Written by Microvac: checks that a plugin starts (server/src/microvac/install/probe.ts).
const [name, cordisUrl, settleMs] = process.argv.slice(2);
const { Context } = await import(cordisUrl);
const exports = await import(name);
let plugin = exports.default ?? exports;
if (plugin && plugin.__esModule && plugin.default) plugin = plugin.default;
const config = JSON.parse(process.env.MICROVAC_PROBE_CONFIG || "{}");
const fiber = new Context().plugin(plugin, config);
await Promise.race([fiber.await(), new Promise((resolve) => setTimeout(resolve, Number(settleMs)))]);
process.exit(0);
`;

/** Probe running `node .microvac-probe.mjs` in `dir`, with the server's Cordis. */
export function nodePluginProbe(dir: string): PluginProbe {
  const cordisUrl = import.meta.resolve("@deepseek-ai/cordis");
  return async (name, config) => {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, PROBE_FILE), PROBE_SOURCE);
    await new Promise<void>((resolve, reject) => {
      execFile(
        process.execPath,
        [PROBE_FILE, name, cordisUrl, String(SETTLE_MS)],
        // The config may hold secrets: passed in the environment, never on the command line.
        { cwd: dir, timeout: PROBE_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, MICROVAC_PROBE_CONFIG: JSON.stringify(config) } },
        (error, _stdout, stderr) => {
          if (!error) return resolve();
          const reason = error.killed ? `did not settle within ${PROBE_TIMEOUT_MS / 1000}s` : errorLine(String(stderr), error);
          reject(new PluginStartError(`${name} does not start: ${reason}`));
        },
      );
    });
  };
}

/** The thrown error's line of a Node crash report, rather than its last stack frame. */
function errorLine(stderr: string, error: unknown): string {
  const line = stderr.split("\n").map((text) => text.trim()).find((text) => /^[A-Za-z]*Error\b|^\[?ERR_/.test(text));
  return line ?? lastLine(Object.assign(error as object, { stderr }));
}
