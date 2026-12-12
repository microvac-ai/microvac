// Snapshot helper for Archify (MON-1482), remediated for F2/F3/F6 of the
// independent security review MON-1504 (see doc/archify-trusted-root.md,
// "Snapshot helper" and MON-1506). The walker and content filter live in
// archify-snapshot-worker.ts and now run off this thread's event loop (F3);
// lifecycle (startup/shutdown/crash purge, resilient cleanup, concurrency
// limits) lives in archify-snapshot-store.ts.

import { Worker } from "node:worker_threads";
import { logger } from "../middleware/logger.js";
import { hasActiveArchifyExecutorRuns } from "./archify-executor.js";
import {
  acquireArchifySnapshotSlot,
  cleanupArchifySnapshotDirectory,
  createArchifySnapshotDirectory,
  resolveArchifySnapshotBaseDir,
  trackArchifySnapshotDirectory,
  untrackArchifySnapshotDirectory,
} from "./archify-snapshot-store.js";
import type { ArchifySnapshotWorkerResult } from "./archify-snapshot-worker.js";

export {
  ARCHIFY_SNAPSHOT_BASE_DIR_ENV,
  ARCHIFY_SNAPSHOT_MAX_CONCURRENT_GLOBAL_ENV,
  ARCHIFY_SNAPSHOT_MAX_CONCURRENT_PER_COMPANY_ENV,
  ArchifySnapshotConcurrencyLimitError,
  ArchifySnapshotProcessIsolationError,
  purgeOrphanArchifySnapshotsAtStartup,
} from "./archify-snapshot-store.js";

const MAX_FILES = 10_000;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;

export const ARCHIFY_SNAPSHOT_WALK_TIMEOUT_MS_ENV = "PAPERCLIP_ARCHIFY_SNAPSHOT_WALK_TIMEOUT_MS";
export const ARCHIFY_SNAPSHOT_CALLBACK_TIMEOUT_MS_ENV = "PAPERCLIP_ARCHIFY_SNAPSHOT_CALLBACK_TIMEOUT_MS";

function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

/** Bounds the walk itself (F3): a hung or runaway worker is terminated rather than held forever. */
function walkTimeoutMs(): number {
  return positiveIntEnv(ARCHIFY_SNAPSHOT_WALK_TIMEOUT_MS_ENV, 30_000);
}

/** Bounds how long a caller may hold a snapshot copy open (F3). */
function callbackTimeoutMs(): number {
  return positiveIntEnv(ARCHIFY_SNAPSHOT_CALLBACK_TIMEOUT_MS_ENV, 2 * 60_000);
}

function spawnArchifySnapshotWalk(input: { companyId: string; directory: string }): Promise<void> {
  // Mirrors services/connectors/onepassword/client.ts: a real worker module
  // file in production, re-imported through tsx when this process is itself
  // running from .ts sources, so the worker never needs a separate build
  // step or compiled artifact of its own.
  const runningFromSource = import.meta.url.endsWith(".ts");
  const workerUrl = new URL(runningFromSource ? "./archify-snapshot-worker.ts" : "./archify-snapshot-worker.js", import.meta.url);
  const workerData = {
    companyId: input.companyId,
    directory: input.directory,
    maxFiles: MAX_FILES,
    maxBytes: MAX_BYTES,
    maxFileBytes: MAX_FILE_BYTES,
  };
  const worker = runningFromSource
    ? new Worker(
        `import(${JSON.stringify(import.meta.resolve("tsx/esm/api"))}).then(({tsImport}) => tsImport(${JSON.stringify(workerUrl.href)}, ${JSON.stringify(import.meta.url)}));`,
        { eval: true, workerData, execArgv: [], stdout: true, stderr: true },
      )
    : new Worker(workerUrl, { workerData, execArgv: [], stdout: true, stderr: true });
  worker.stdout?.resume();
  worker.stderr?.resume();
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().then(
        () => {
          if (error) reject(error);
          else resolve();
        },
        (terminationError: unknown) => reject(error ?? terminationError),
      );
    };
    const timer = setTimeout(() => finish(new Error("snapshot_walk_timed_out")), walkTimeoutMs());
    timer.unref?.();
    worker.once("message", (message: ArchifySnapshotWorkerResult) => {
      finish(message.ok ? undefined : new Error(message.error));
    });
    worker.once("error", finish);
    worker.once("exit", (code: number) => {
      if (code !== 0) finish(new Error(`snapshot_walk_worker_exited_${code}`));
    });
  });
}

function runArchifySnapshotCallback<T>(callback: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("snapshot_callback_timed_out")), callbackTimeoutMs());
    timer.unref?.();
    callback.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
  });
}

/** companyId must come from the server-bound authenticated execution context. */
export async function withArchifySnapshot<T>(companyId: string, use: (directory: string) => T | Promise<T>): Promise<T> {
  // F3: refused before any directory is created or any walk runs, never
  // silently queued.
  const slot = acquireArchifySnapshotSlot(companyId);
  let callbackOwnsSlot = false;
  try {
    const baseDir = resolveArchifySnapshotBaseDir();
    const directory = createArchifySnapshotDirectory(baseDir);
    // F2: tracked from the moment it exists, so the exit hook can remove it
    // even if the process terminates abruptly while `use` is still running.
    trackArchifySnapshotDirectory(directory);
    let cleanedUp = false;
    const cleanup = (): void => {
      if (cleanedUp) return;
      if (hasActiveArchifyExecutorRuns()) {
        // MON-1582: at least one archify-executor run, anywhere, is still
        // in flight with its cgroup not yet confirmed empty. This module
        // has no record of which snapshot directory (if any) that run's
        // workspace is, so it cannot prove this one is unrelated — and
        // deleting it on an unproven assumption is exactly the race this
        // ticket exists to close. Defer: leave the directory tracked (the
        // exit hook's best-effort kill, a later drainArchifySnapshotsGracefully,
        // or the next startup's orphan purge settle it instead) rather
        // than remove it now.
        return;
      }
      cleanedUp = true;
      untrackArchifySnapshotDirectory(directory);
      cleanupArchifySnapshotDirectory(directory, (err) => {
        // F6: a cleanup failure is logged, never thrown — it must not mask
        // the result or error this function is already returning. The
        // startup purge is the backstop for whatever is left behind.
        logger.error({ err, directory }, "[archify-snapshot] failed to remove directory after use");
      });
    };
    try {
      await spawnArchifySnapshotWalk({ companyId, directory });
      const callback = Promise.resolve().then(() => use(directory));
      callbackOwnsSlot = true;
      void callback.then(
        () => { cleanup(); slot.release(); },
        () => { cleanup(); slot.release(); },
      );
      return await runArchifySnapshotCallback(callback);
    } finally {
      if (!callbackOwnsSlot) cleanup();
    }
  } finally {
    if (!callbackOwnsSlot) slot.release();
  }
}
