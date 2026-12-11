import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { walkArchifyTrustedRoot } from "./archify-trusted-root.js";

const MAX_FILES = 10_000;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;

function allowedSegment(segment: string): boolean {
  return segment !== "" && segment !== "." && segment !== ".." && !segment.startsWith(".") &&
    segment.toLowerCase() !== "node_modules" &&
    !/(?:private|secret|credential|password|token|key|id_rsa|id_ed25519)/i.test(segment);
}

function allowedPath(relativePath: string): boolean {
  return !/^[a-z]:/i.test(relativePath) && !relativePath.includes("\\") &&
    !/[\x00-\x1f\x7f-\x9f]/.test(relativePath) && /\.tsx?$/.test(relativePath) &&
    relativePath.split("/").every(allowedSegment);
}

/** companyId must come from the server-bound authenticated execution context. */
export async function withArchifySnapshot<T>(companyId: string, use: (directory: string) => T | Promise<T>): Promise<T> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "archify-snapshot-"));
  let files = 0;
  let bytes = 0;
  try {
    const result = walkArchifyTrustedRoot(companyId, (entry) => {
      if (entry.kind === "directory") {
        return entry.relativePath.split("/").every(allowedSegment) ? undefined : "skip";
      }
      if (entry.kind === "rejected") {
        if (entry.reason === "symlink" || entry.reason === "special_file" || entry.reason === "hardlinked_file") return;
        throw new Error(`snapshot_entry_rejected: ${entry.reason}`);
      }
      if (!allowedPath(entry.relativePath)) return;
      if (++files > MAX_FILES) throw new Error("snapshot_file_limit_exceeded");
      const read = entry.read();
      if (!read.ok) throw new Error(`snapshot_read_failed: ${read.reason}`);
      if (/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(read.data.toString("utf8"))) {
        throw new Error("snapshot_sensitive_content");
      }
      bytes += read.data.length;
      if (bytes > MAX_BYTES) throw new Error("snapshot_byte_limit_exceeded");
      const target = path.join(directory, entry.relativePath);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, read.data, { flag: "wx", mode: 0o600 });
    }, { maxFileBytes: MAX_FILE_BYTES });
    if (!result.ok) throw new Error(`snapshot_walk_failed: ${result.reason}`);
    return await use(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
