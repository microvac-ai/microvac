import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseHermesOutput } from "@paperclipai/hermes-paperclip-adapter/server";
import { appendExcerpt } from "./run-log.js";

/**
 * Output of a run whose process a hot restart adopted (MON-1175).
 *
 * The adopted process keeps running, but its stdout/stderr pipes belonged to the
 * previous server. The company-os run-slot wrapper (`tools/paperclip-run-slot.py`)
 * then spools its output to `<spoolDir>/<runId>.{stdout,stderr}.log` and, on
 * exit, writes the atomic sentinel `<spoolDir>/<runId>.exit.json`
 * (`{ runId, exitCode, finishedAt }`). This module reads those files back.
 */
export interface RecoveredAdoptedRunOutcome {
  exitCode: number;
  finishedAt: Date;
  stdout: string;
  stderr: string;
}

export const ADOPTED_RUN_REPLY_TRUNCATION_NOTE = "[...tronqué...]\n";

/** Same default as the wrapper's `_spool_dir()`: PAPERCLIP_RUN_SPOOL_DIR, else
 * `<PAPERCLIP_RUN_SLOT_LOCK_DIR or ~/.paperclip/run-slots>/orphaned-output`. */
export function resolveRunSpoolDir(env: Record<string, string | undefined> = process.env): string {
  if (env.PAPERCLIP_RUN_SPOOL_DIR !== undefined) return env.PAPERCLIP_RUN_SPOOL_DIR;
  const lockDir = env.PAPERCLIP_RUN_SLOT_LOCK_DIR
    ?? path.join(env.HOME ?? os.homedir(), ".paperclip", "run-slots");
  return path.join(lockDir, "orphaned-output");
}

/** The env the adapter gave the wrapper, as far as the server can rebuild it:
 * the server env overlaid with the agent's plain `adapterConfig.env` values.
 * Secret references are skipped; a spool path is never a secret. */
export function adoptedRunChildEnv(
  serverEnv: Record<string, string | undefined>,
  adapterConfig: unknown,
): Record<string, string | undefined> {
  const configEnv = typeof adapterConfig === "object" && adapterConfig !== null
    ? (adapterConfig as { env?: unknown }).env : undefined;
  if (typeof configEnv !== "object" || configEnv === null || Array.isArray(configEnv)) return serverEnv;
  const env = { ...serverEnv };
  for (const [key, binding] of Object.entries(configEnv)) {
    if (typeof binding === "string") env[key] = binding;
    else if (typeof binding === "object" && binding !== null && (binding as { type?: unknown }).type === "plain"
      && typeof (binding as { value?: unknown }).value === "string") env[key] = (binding as { value: string }).value;
  }
  return env;
}

async function readSpoolFile(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "" : null;
  }
}

/** The wrapper's exit sentinel and spooled output, or null when the sentinel is
 * missing, unreadable, malformed, or written for another run. */
export async function readRecoveredAdoptedRunOutcome(
  runId: string,
  spoolDir: string = resolveRunSpoolDir(),
): Promise<RecoveredAdoptedRunOutcome | null> {
  if (!runId || path.basename(runId) !== runId) return null;
  let sentinel: unknown;
  try {
    sentinel = JSON.parse(await readFile(path.join(spoolDir, `${runId}.exit.json`), "utf8"));
  } catch {
    return null;
  }
  if (typeof sentinel !== "object" || sentinel === null || Array.isArray(sentinel)) return null;
  const { runId: sentinelRunId, exitCode, finishedAt } = sentinel as Record<string, unknown>;
  // Never trust a sentinel that names another run.
  if (sentinelRunId !== runId) return null;
  if (typeof exitCode !== "number" || !Number.isFinite(exitCode)) return null;
  const finishedAtDate = typeof finishedAt === "string" ? new Date(finishedAt) : null;
  if (!finishedAtDate || Number.isNaN(finishedAtDate.getTime())) return null;
  const stdout = await readSpoolFile(path.join(spoolDir, `${runId}.stdout.log`));
  const stderr = await readSpoolFile(path.join(spoolDir, `${runId}.stderr.log`));
  if (stdout === null || stderr === null) return null;
  return { exitCode, finishedAt: finishedAtDate, stdout, stderr };
}

/**
 * The agent reply to post as the run's issue comment, or null when the spooled
 * stdout holds none. Uses the Hermes adapter's own parser, so `[tool] `,
 * `[hermes] ` and `session_id:` lines stay in the run log but never reach the
 * comment. An oversized reply keeps its end, capped like a run's output excerpt.
 */
export function extractAdoptedRunReply(stdout: string): string | null {
  const reply = parseHermesOutput(stdout, "").response?.trim();
  if (!reply) return null;
  const bounded = appendExcerpt("", reply);
  return bounded === reply ? reply : `${ADOPTED_RUN_REPLY_TRUNCATION_NOTE}${bounded}`;
}

/**
 * The Hermes `session_id:` the spooled stdout carries, or null when absent.
 * Reused so a recovered adopted run's `resultJson.session_id` matches the
 * shape a normal (non-adopted) `hermes_local` completion persists, and a
 * later turn on the same issue can resume the right conversation session.
 */
export function extractAdoptedRunSessionId(stdout: string): string | null {
  return parseHermesOutput(stdout, "").sessionId?.trim() || null;
}
