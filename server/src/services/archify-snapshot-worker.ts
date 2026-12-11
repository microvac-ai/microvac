// Runs the synchronous Archify trusted-root walk off the main thread's event
// loop (MON-1506 / F3). The independent review (MON-1504) proved a 5,000
// file walk blocks the event loop for ~800ms with zero timer ticks; this
// module's body is the exact filtering/copy logic archify-snapshot.ts used
// to run inline, now executed inside a worker_thread instead, so request
// handling and timers on the main thread keep running while a walk is in
// progress. Spawned by archify-snapshot.ts the same way
// services/connectors/onepassword/client.ts spawns its worker: as a real
// module file in production, or re-imported through tsx in dev, so this file
// never needs its own build step.
//
// Intentionally duplicates (rather than imports) allowedSegment/allowedPath
// from archify-snapshot.ts: a worker only receives serializable
// `workerData`, not the host module's closures, and this filtering logic is
// small enough that re-stating it here is clearer than wiring a shared
// import path both files must agree matches by content.

import fs from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { walkArchifyTrustedRoot } from "./archify-trusted-root.js";

interface ArchifySnapshotWorkerInput {
  companyId: string;
  directory: string;
  maxFiles: number;
  maxBytes: number;
  maxFileBytes: number;
}

export type ArchifySnapshotWorkerResult = { ok: true } | { ok: false; error: string };

function allowedSegment(segment: string): boolean {
  return (
    segment !== "" &&
    segment !== "." &&
    segment !== ".." &&
    !segment.startsWith(".") &&
    segment.toLowerCase() !== "node_modules" &&
    !/(?:private|secret|credential|password|token|key|id_rsa|id_ed25519)/i.test(segment)
  );
}

function allowedPath(relativePath: string): boolean {
  return (
    !/^[a-z]:/i.test(relativePath) &&
    !relativePath.includes("\\") &&
    !/[\x00-\x1f\x7f-\x9f]/.test(relativePath) &&
    /\.tsx?$/.test(relativePath) &&
    relativePath.split("/").every(allowedSegment)
  );
}

export function runArchifySnapshotWalk(input: ArchifySnapshotWorkerInput): ArchifySnapshotWorkerResult {
  let files = 0;
  let bytes = 0;
  try {
    const result = walkArchifyTrustedRoot(
      input.companyId,
      (entry) => {
        if (entry.kind === "directory") {
          return entry.relativePath.split("/").every(allowedSegment) ? undefined : "skip";
        }
        if (entry.kind === "rejected") {
          if (entry.reason === "symlink" || entry.reason === "special_file" || entry.reason === "hardlinked_file") return;
          throw new Error(`snapshot_entry_rejected: ${entry.reason}`);
        }
        if (!allowedPath(entry.relativePath)) return;
        if (++files > input.maxFiles) throw new Error("snapshot_file_limit_exceeded");
        const read = entry.read();
        if (!read.ok) throw new Error(`snapshot_read_failed: ${read.reason}`);
        const content = read.data.toString("utf8");
        if (/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/.test(content) ||
            /\bgh[pousr]_[A-Za-z0-9]{36,}\b/.test(content) ||
            /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/.test(content) ||
            /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/.test(content) ||
            /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/.test(content)) {
          throw new Error("snapshot_sensitive_content");
        }
        bytes += read.data.length;
        if (bytes > input.maxBytes) throw new Error("snapshot_byte_limit_exceeded");
        const target = path.join(input.directory, entry.relativePath);
        fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        fs.writeFileSync(target, read.data, { flag: "wx", mode: 0o600 });
      },
      { maxFileBytes: input.maxFileBytes },
    );
    if (!result.ok) return { ok: false, error: `snapshot_walk_failed: ${result.reason}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// Only act as a worker entry point when actually run inside a worker thread
// (parentPort is null on the main thread), so this file stays importable
// from tests without spawning anything.
if (parentPort) {
  parentPort.postMessage(runArchifySnapshotWalk(workerData as ArchifySnapshotWorkerInput));
}
