// @ts-check
/**
 * Provider quota reading for task routing (MON-1368). The command comes from
 * the plugin config (`microvac.yml`, `quotaCommand`), e.g.
 * `["hermes", "usage", "--provider", "{provider}", "--json"]`; it prints a
 * usage document `{ windows: [{ used_percent }] }`. Run without a shell, one
 * call per provider, answers cached. A failure leaves the provider unknown.
 */
import { execFile } from "node:child_process";

const PROVIDER = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const TIMEOUT_MS = 30_000;

/**
 * The fullest window's used percent of a usage document, or undefined.
 * @param {string} output
 * @returns {number | undefined}
 */
export function usedPercent(output) {
  let document;
  try {
    document = JSON.parse(output);
  } catch {
    return undefined;
  }
  const windows = document && Array.isArray(document.windows) ? document.windows : [];
  const used = windows
    .map((/** @type {{ used_percent?: unknown }} */ window) => window?.used_percent)
    .filter((/** @type {unknown} */ value) => typeof value === "number" && Number.isFinite(value));
  return used.length > 0 ? Math.max(...used) : undefined;
}

/** @param {string} file @param {string[]} args @returns {Promise<string>} */
function runCommand(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

/**
 * @param {{
 *   command: string[],
 *   ttlMs?: number,
 *   run?: (file: string, args: string[]) => Promise<string>,
 *   now?: () => number,
 * }} options
 * @returns {(providers: string[]) => Promise<Record<string, number>>}
 */
export function createUsageReader({ command, ttlMs = 5 * 60_000, run = runCommand, now = Date.now }) {
  /** @type {Map<string, { at: number, value: Promise<number | undefined> }>} */
  const cache = new Map();
  /** @param {string} provider */
  const readOne = (provider) => {
    const cached = cache.get(provider);
    if (cached && now() - cached.at < ttlMs) return cached.value;
    const [file, ...args] = command.map((part) => part.replaceAll("{provider}", provider));
    const value = run(/** @type {string} */ (file), args).then(usedPercent, () => undefined);
    cache.set(provider, { at: now(), value });
    return value;
  };
  return async (providers) => {
    if (command.length === 0) return {};
    const wanted = [...new Set(providers)].filter((provider) => PROVIDER.test(provider));
    const values = await Promise.all(wanted.map(readOne));
    /** @type {Record<string, number>} */
    const usage = {};
    wanted.forEach((provider, index) => {
      const value = values[index];
      if (typeof value === "number") usage[provider] = value;
    });
    return usage;
  };
}
