// Descriptor-based traversal beneath a pinned directory (MON-1500).
//
// Linux-only primitive used by archify-trusted-root.ts. Every path component
// is resolved one name at a time relative to an already-open parent
// descriptor, with O_PATH | O_NOFOLLOW. An O_PATH open never runs the
// target's open(2) handler, never follows a final symlink and never blocks,
// so a device, FIFO or socket is classified from its inode (fstat) and
// refused before anything is ever opened for reading. Before a descriptor is
// trusted, its mount id (from /proc/self/fdinfo) and device must equal the
// root's, which refuses every mount crossing, including a same-device bind
// mount that st_dev alone cannot see, and its kernel-reported path must equal
// root + relative path, which refuses an entry whose ancestor was moved
// during the walk. Only regular files are then reopened read-only, through
// the descriptor's own /proc/self/fd magic link, so the bytes read come from
// the exact inode that was checked. See doc/archify-trusted-root.md.

import fs from "node:fs";
import path from "node:path";

/**
 * Linux O_PATH. Node does not export it. 0o10000000 is the generic value used
 * by every architecture listed below; any other platform or architecture is
 * refused rather than risking a different flag being passed to open(2).
 */
const O_PATH = 0o10000000;
const O_PATH_ARCHITECTURES = new Set(["x64", "ia32", "arm64", "arm", "ppc64", "s390x", "riscv64", "loong64"]);

export const ARCHIFY_WALK_DEFAULT_LIMITS = {
  maxDepth: 64,
  maxEntries: 100_000,
  maxFileBytes: 8 * 1024 * 1024,
} as const;

export interface ArchifyTrustedWalkOptions {
  /** Deepest entry allowed; a direct child of the root has depth 1. */
  maxDepth?: number;
  /** Entries visited, rejected ones included. */
  maxEntries?: number;
  /** Larger regular files are reported as rejected `file_too_large`. */
  maxFileBytes?: number;
  /** Report regular files with more than one link instead of rejecting them. */
  allowHardlinks?: boolean;
}

export type ArchifyTrustedWalkRejection =
  | "symlink"
  | "special_file"
  | "mount_crossing"
  | "hardlinked_file"
  | "file_too_large"
  | "path_changed_during_walk"
  | "invalid_name"
  | "entry_vanished";

export type ArchifyTrustedWalkRead =
  | { ok: true; data: Buffer }
  | { ok: false; reason: "entry_closed" | "file_too_large" | "path_changed_during_walk"; detail: string };

export type ArchifyTrustedWalkEntry =
  | { kind: "directory"; relativePath: string; mode: number }
  | {
      kind: "file";
      relativePath: string;
      size: number;
      mode: number;
      nlink: number;
      /** Valid only while the visitor runs; afterwards returns `entry_closed`. */
      read(): ArchifyTrustedWalkRead;
    }
  | { kind: "rejected"; relativePath: string; reason: ArchifyTrustedWalkRejection; detail: string };

/** Return "skip" from a directory entry to not descend into it. */
export type ArchifyTrustedWalkVisitor = (entry: ArchifyTrustedWalkEntry) => void | "skip";

/** A walk-local O_PATH handle on the root, re-opened from the pinned descriptor. */
export interface WalkRoot {
  fd: number;
  canonicalPath: string;
  dev: number;
  ino: number;
  mntId: number;
}

/** A required kernel primitive is missing; the caller must refuse, never fall back. */
export class FdPrimitiveUnavailableError extends Error {}

/** The walk must stop without a partial result. */
export class FdWalkAbortError extends Error {
  constructor(
    readonly reason: "limit_exceeded" | "directory_unreadable",
    detail: string,
  ) {
    super(detail);
  }
}

export function fdPrimitivesUnavailableReason(): string | null {
  if (process.platform !== "linux") {
    return `Descriptor-relative traversal needs Linux O_PATH and /proc/self/fdinfo; platform ${process.platform} is refused.`;
  }
  if (!O_PATH_ARCHITECTURES.has(process.arch)) {
    return `O_PATH has no verified value on architecture ${process.arch}; refusing.`;
  }
  if (typeof fs.constants.O_NOFOLLOW !== "number" || typeof fs.constants.O_DIRECTORY !== "number") {
    return "O_NOFOLLOW or O_DIRECTORY is unavailable; refusing.";
  }
  return null;
}

function closeQuietly(fd: number): void {
  try {
    fs.closeSync(fd);
  } catch {
    // already closed
  }
}

/** Mount id of an O_PATH descriptor, after checking the kernel really applied O_PATH. */
function pathDescriptorMountId(fd: number): number {
  let info: string;
  try {
    info = fs.readFileSync(`/proc/self/fdinfo/${fd}`, "utf8");
  } catch (err) {
    throw new FdPrimitiveUnavailableError(`/proc/self/fdinfo is unreadable (${(err as Error).message}); refusing.`);
  }
  const flags = /^flags:\s*([0-7]+)$/m.exec(info);
  const mntId = /^mnt_id:\s*(\d+)$/m.exec(info);
  if (!flags || (Number.parseInt(flags[1], 8) & O_PATH) === 0) {
    throw new FdPrimitiveUnavailableError("The kernel did not apply O_PATH to a traversal descriptor; refusing.");
  }
  if (!mntId) {
    throw new FdPrimitiveUnavailableError("/proc/self/fdinfo reports no mnt_id (Linux 3.15+ required); refusing.");
  }
  return Number(mntId[1]);
}

/**
 * Re-open the pinned root as a walk-local O_PATH descriptor, so the walk never
 * depends on a descriptor number a configuration re-parse could close and the
 * kernel could reuse. Throws FdPrimitiveUnavailableError if a primitive is missing.
 */
export function openWalkRoot(pinnedFd: number, canonicalPath: string): WalkRoot {
  const unavailable = fdPrimitivesUnavailableReason();
  if (unavailable) throw new FdPrimitiveUnavailableError(unavailable);
  const fd = fs.openSync(`/proc/self/fd/${pinnedFd}`, O_PATH | fs.constants.O_DIRECTORY);
  try {
    const mntId = pathDescriptorMountId(fd);
    const stat = fs.fstatSync(fd);
    return { fd, canonicalPath, dev: stat.dev, ino: stat.ino, mntId };
  } catch (err) {
    closeQuietly(fd);
    throw err;
  }
}

export function closeWalkRoot(root: WalkRoot): void {
  closeQuietly(root.fd);
}

type Inspected =
  | { ok: true; fd: number; stat: fs.Stats }
  | { ok: false; reason: ArchifyTrustedWalkRejection; detail: string };

/**
 * Open one name beneath `parentFd` as O_PATH | O_NOFOLLOW and decide whether it
 * is a trustworthy directory or regular file of the root's own mount. On
 * success the caller owns `fd`; on refusal it is already closed.
 */
function inspectChild(root: WalkRoot, parentFd: number, relativePath: string, name: string): Inspected {
  let fd: number;
  try {
    fd = fs.openSync(`/proc/self/fd/${parentFd}/${name}`, O_PATH | fs.constants.O_NOFOLLOW);
  } catch (err) {
    return { ok: false, reason: "entry_vanished", detail: `${relativePath} could not be opened: ${(err as Error).message}.` };
  }
  try {
    const mntId = pathDescriptorMountId(fd);
    const stat = fs.fstatSync(fd);
    let refusal: Inspected | null = null;
    if (stat.isSymbolicLink()) {
      refusal = { ok: false, reason: "symlink", detail: `${relativePath} is a symlink; it is never followed.` };
    } else if (mntId !== root.mntId || stat.dev !== root.dev) {
      refusal = { ok: false, reason: "mount_crossing", detail: `${relativePath} is on another mount than the trusted root.` };
    } else if (!stat.isDirectory() && !stat.isFile()) {
      refusal = { ok: false, reason: "special_file", detail: `${relativePath} is neither a regular file nor a directory.` };
    } else {
      const expected = path.join(root.canonicalPath, relativePath);
      const actual = fs.readlinkSync(`/proc/self/fd/${fd}`);
      if (actual !== expected) {
        refusal = {
          ok: false,
          reason: "path_changed_during_walk",
          detail: `${relativePath} now resolves to ${actual}, not ${expected}.`,
        };
      }
    }
    if (refusal) {
      closeQuietly(fd);
      return refusal;
    }
    return { ok: true, fd, stat };
  } catch (err) {
    closeQuietly(fd);
    throw err;
  }
}

/** Open the exact inode behind an O_PATH descriptor for reading. */
function reopenForRead(pathFd: number, expected: fs.Stats, directory: boolean): number | null {
  const flags = directory
    ? fs.constants.O_RDONLY | fs.constants.O_DIRECTORY
    : fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOCTTY;
  const fd = fs.openSync(`/proc/self/fd/${pathFd}`, flags);
  const stat = fs.fstatSync(fd);
  if (stat.dev !== expected.dev || stat.ino !== expected.ino) {
    closeQuietly(fd);
    return null;
  }
  return fd;
}

function readBounded(pathFd: number, expected: fs.Stats, maxBytes: number, relativePath: string): ArchifyTrustedWalkRead {
  const fd = reopenForRead(pathFd, expected, false);
  if (fd === null) {
    return { ok: false, reason: "path_changed_during_walk", detail: `${relativePath} changed identity before it was read.` };
  }
  try {
    // Sized from fstat; grows (capped one byte past the limit) if the file grew since.
    let data = Buffer.alloc(Math.min(expected.size + 1, maxBytes + 1));
    let length = 0;
    for (;;) {
      if (length === data.length) {
        if (data.length > maxBytes) {
          return { ok: false, reason: "file_too_large", detail: `${relativePath} grew past ${maxBytes} bytes while being read.` };
        }
        const grown = Buffer.alloc(Math.min(data.length * 2, maxBytes + 1));
        data.copy(grown, 0, 0, length);
        data = grown;
      }
      const n = fs.readSync(fd, data, length, data.length - length, length);
      if (n === 0) break;
      length += n;
    }
    if (length > maxBytes) {
      return { ok: false, reason: "file_too_large", detail: `${relativePath} grew past ${maxBytes} bytes while being read.` };
    }
    return { ok: true, data: data.subarray(0, length) };
  } finally {
    closeQuietly(fd);
  }
}

/** Entry names, as raw bytes, sorted for a deterministic walk. */
function listNames(dirFd: number, relativePath: string): Buffer[] {
  try {
    return fs.readdirSync(`/proc/self/fd/${dirFd}`, { encoding: "buffer" }).sort(Buffer.compare);
  } catch (err) {
    throw new FdWalkAbortError(
      "directory_unreadable",
      `${relativePath || "the trusted root"} could not be listed: ${(err as Error).message}.`,
    );
  }
}

/** UTF-8 name that round-trips exactly, or null. */
function decodeName(raw: Buffer): string | null {
  const name = raw.toString("utf8");
  if (!Buffer.from(name, "utf8").equals(raw)) return null;
  if (name === "" || name === "." || name === ".." || name.includes("/") || name.includes("\0")) return null;
  return name;
}

/**
 * Depth-first walk beneath `root`, synchronously. Every descriptor it opens is
 * closed before it returns or throws, including when the visitor throws.
 * Throws FdWalkAbortError on a limit or an unreadable directory, and
 * FdPrimitiveUnavailableError if the kernel stops honouring O_PATH.
 */
export function walkBeneath(
  root: WalkRoot,
  visit: ArchifyTrustedWalkVisitor,
  options: ArchifyTrustedWalkOptions = {},
): number {
  const maxDepth = options.maxDepth ?? ARCHIFY_WALK_DEFAULT_LIMITS.maxDepth;
  const maxEntries = options.maxEntries ?? ARCHIFY_WALK_DEFAULT_LIMITS.maxEntries;
  const maxFileBytes = options.maxFileBytes ?? ARCHIFY_WALK_DEFAULT_LIMITS.maxFileBytes;
  let visited = 0;

  const walkDirectory = (dirFd: number, dirRelative: string, depth: number): void => {
    for (const raw of listNames(dirFd, dirRelative)) {
      visited += 1;
      if (visited > maxEntries) throw new FdWalkAbortError("limit_exceeded", `More than maxEntries=${maxEntries} entries.`);
      if (depth + 1 > maxDepth) {
        throw new FdWalkAbortError("limit_exceeded", `${dirRelative} has entries deeper than maxDepth=${maxDepth}.`);
      }
      const name = decodeName(raw);
      const relativePath = dirRelative ? `${dirRelative}/${name ?? raw.toString("utf8")}` : (name ?? raw.toString("utf8"));
      if (name === null) {
        visit({ kind: "rejected", relativePath, reason: "invalid_name", detail: `${relativePath} is not a valid UTF-8 name.` });
        continue;
      }

      const inspected = inspectChild(root, dirFd, relativePath, name);
      if (!inspected.ok) {
        visit({ kind: "rejected", relativePath, reason: inspected.reason, detail: inspected.detail });
        continue;
      }
      const { fd, stat } = inspected;
      try {
        if (stat.isDirectory()) {
          if (visit({ kind: "directory", relativePath, mode: stat.mode }) !== "skip") {
            walkDirectory(fd, relativePath, depth + 1);
          }
        } else if (stat.nlink > 1 && !options.allowHardlinks) {
          visit({
            kind: "rejected",
            relativePath,
            reason: "hardlinked_file",
            detail: `${relativePath} has ${stat.nlink} links; another name may live outside the trusted root.`,
          });
        } else if (stat.size > maxFileBytes) {
          visit({
            kind: "rejected",
            relativePath,
            reason: "file_too_large",
            detail: `${relativePath} is ${stat.size} bytes, above maxFileBytes=${maxFileBytes}.`,
          });
        } else {
          let open = true;
          try {
            visit({
              kind: "file",
              relativePath,
              size: stat.size,
              mode: stat.mode,
              nlink: stat.nlink,
              read: () =>
                open
                  ? readBounded(fd, stat, maxFileBytes, relativePath)
                  : { ok: false, reason: "entry_closed", detail: `${relativePath} can only be read during its visit.` },
            });
          } finally {
            open = false;
          }
        }
      } finally {
        closeQuietly(fd);
      }
    }
  };

  walkDirectory(root.fd, "", 0);
  return visited;
}

export type OpenBeneathResult =
  | { ok: true; fd: number; path: string }
  | { ok: false; reason: ArchifyTrustedWalkRejection | "not_a_directory" | "not_regular_file"; detail: string };

/**
 * Open `segments` beneath `root` one component at a time with the same checks
 * as the walk, then re-open the final inode read-only. Hardlinks are not
 * refused here (single-file reads keep their documented behaviour). The caller
 * owns the returned descriptor.
 */
export function openBeneath(root: WalkRoot, segments: string[], options: { allowDirectory?: boolean } = {}): OpenBeneathResult {
  let parentFd = root.fd;
  let relativePath = "";
  try {
    for (let i = 0; i < segments.length; i += 1) {
      relativePath = relativePath ? `${relativePath}/${segments[i]}` : segments[i];
      const inspected = inspectChild(root, parentFd, relativePath, segments[i]);
      if (parentFd !== root.fd) closeQuietly(parentFd);
      parentFd = root.fd;
      if (!inspected.ok) return inspected;
      parentFd = inspected.fd;
      const isLast = i === segments.length - 1;
      if (!isLast && !inspected.stat.isDirectory()) {
        return { ok: false, reason: "not_a_directory", detail: `${relativePath} is not a directory.` };
      }
      if (!isLast) continue;
      if (inspected.stat.isDirectory() && !options.allowDirectory) {
        return { ok: false, reason: "not_regular_file", detail: `${relativePath} is a directory.` };
      }
      const fd = reopenForRead(inspected.fd, inspected.stat, inspected.stat.isDirectory());
      if (fd === null) {
        return { ok: false, reason: "path_changed_during_walk", detail: `${relativePath} changed identity before it was opened.` };
      }
      return { ok: true, fd, path: path.join(root.canonicalPath, relativePath) };
    }
    return { ok: false, reason: "invalid_name", detail: "Empty relative path." };
  } finally {
    if (parentFd !== root.fd) closeQuietly(parentFd);
  }
}
