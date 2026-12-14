// Archify trust mechanism (MON-1485, hardened in MON-1487, MON-1492).
//
// Core provides the mechanism; the deployment supplies the policy, following
// the same split as doc/harness-availability.md. This module resolves, for a
// given company, the single filesystem root Archify is allowed to open
// read-only. No route and no service function in this module ever writes
// the mapping: it is sourced exclusively from deployment environment
// configuration, loaded at process start, so no agent action (including a
// projectWorkspaces.cwd edit) can select or change a company's trusted root.
//
// MON-1487: the original call-time check compared `realpath(configuredPath)`
// as a *string* against the canonical path recorded at load time. That
// catches a swapped symlink, but not "rename the original directory away,
// then move a different directory to the exact same path" — the path string
// is unchanged, so realpath returns the same string even though the
// underlying directory (inode) is now someone else's. The fix: as soon as a
// root is trusted (at config parse time, not lazily on first use — so a
// substitution before first resolution is also caught), open it with
// O_DIRECTORY and keep that file descriptor for the process's lifetime. A
// kernel-held fd keeps its original inode alive and un-reusable for as long
// as it stays open, even past unlink/rename of every path that used to name
// it — that pinning, not merely recording dev/ino numbers, is what survives
// inode-number reuse after deletion (a bare numeric comparison against a
// stale snapshot would not). Every call re-stats the *held fd* and compares
// its (dev, ino) against a fresh `stat` of the configured path: if they
// differ, some other directory sits at that path now, regardless of what the
// path string resolves to.
//
// See doc/archify-trusted-root.md for the full contract.

// MON-1497: every protection above operates at the *path* level (symlinks,
// renames, TOCTOU, special files). None of it defeats a same-UID same-host
// process reading this server's already-open directory handle directly
// through /proc/<server-pid>/fd/<rootFd>/<name> — that bypasses filename
// resolution and the directory's own 0700 mode entirely, because 0700 only
// restricts *other* UIDs from opening the path by name; it says nothing
// about a process sharing this server's UID reaching an fd this process
// already holds open via procfs. A synthetic fixture confirms this: a child
// process of the same UID reads a 0700 directory's file through its
// parent's open fd with exit 0. This module cannot manufacture real process
// isolation (distinct UIDs, containers, VMs) from inside a single Node
// process — that is a deployment/process-topology decision outside its
// control, exactly like doc/harness-availability.md's mechanism/policy
// split. So it fails closed instead: no root is pinned or resolved for any
// company until the deployment explicitly attests, via
// PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY, that a real boundary is in
// place. Absent that attestation, every call refuses with
// "process_isolation_not_attested" rather than silently trusting 0700 to do
// work it cannot do.

import fs from "node:fs";
import path from "node:path";
import { logger } from "../middleware/logger.js";
import {
  closeWalkRoot,
  FdPrimitiveUnavailableError,
  FdWalkAbortError,
  openBeneath,
  openWalkRoot,
  walkBeneath,
  type ArchifyTrustedWalkOptions,
  type ArchifyTrustedWalkVisitor,
  type OpenBeneathResult,
  type WalkRoot,
} from "./archify-fd-walk.js";

export {
  ARCHIFY_WALK_DEFAULT_LIMITS,
  type ArchifyTrustedWalkEntry,
  type ArchifyTrustedWalkOptions,
  type ArchifyTrustedWalkRead,
  type ArchifyTrustedWalkRejection,
  type ArchifyTrustedWalkVisitor,
} from "./archify-fd-walk.js";

export const ARCHIFY_TRUSTED_ROOTS_ENV = "PAPERCLIP_ARCHIFY_TRUSTED_ROOTS";
export const ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV = "PAPERCLIP_ARCHIFY_TRUSTED_ROOT_BASE_DIR";
export const ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV = "PAPERCLIP_ARCHIFY_PROCESS_ISOLATION_BOUNDARY";

/**
 * Boundaries this module accepts as attestation that distinct companies'
 * processes cannot reach each other's open file descriptors via procfs
 * (which requires, at minimum, that they never share a UID with this
 * server process or with each other). This module cannot verify any of
 * these from inside itself — it only refuses to proceed without one being
 * declared, exactly like PAPERCLIP_ARCHIFY_TRUSTED_ROOTS itself is a
 * deployment-owned, Core-enforced policy value.
 *
 * `single_operator_trusted_companies` is the one value that attests no
 * inter-company boundary at all: the operator declares that every company on
 * the instance shares one trust level, so a company reading another's
 * repository through Archify is accepted. Every other protection in this
 * module still applies, and parsing records a warning saying so.
 */
export const ARCHIFY_SINGLE_OPERATOR_BOUNDARY = "single_operator_trusted_companies";
export const ARCHIFY_PROCESS_ISOLATION_BOUNDARIES = [
  "dedicated_os_user_per_company",
  "dedicated_container_per_company",
  "dedicated_vm_per_company",
  ARCHIFY_SINGLE_OPERATOR_BOUNDARY,
] as const;
export type ArchifyProcessIsolationBoundary = (typeof ARCHIFY_PROCESS_ISOLATION_BOUNDARIES)[number];

export type ArchifyTrustedRootRejectionReason =
  | "no_trusted_root_configured"
  | "root_missing"
  | "root_not_directory"
  | "root_substituted"
  | "path_escapes_root"
  | "invalid_relative_path"
  | "platform_unsupported"
  | "target_missing"
  | "target_not_regular_file"
  | "process_isolation_not_attested"
  | "mount_crossing"
  | "limit_exceeded"
  | "directory_unreadable";

export type ArchifyTrustedRootResult =
  | { ok: true; companyId: string; root: string }
  | { ok: false; reason: ArchifyTrustedRootRejectionReason; detail: string };

export type ArchifyTrustedFileOpenResult =
  | { ok: true; fd: number; path: string }
  | { ok: false; reason: ArchifyTrustedRootRejectionReason; detail: string };

interface ResolvedEntry {
  companyId: string;
  configuredPath: string;
  canonicalPath: string;
  /** Kept open for the process's lifetime; see the file header. */
  rootFd: number;
  rootDev: number;
  rootIno: number;
}

interface ParsedConfig {
  entries: Map<string, ResolvedEntry>;
  warnings: string[];
  /** null when the deployment has not attested a real inter-process boundary (fail-closed). */
  processIsolationBoundary: ArchifyProcessIsolationBoundary | null;
}

let cachedConfig: ParsedConfig | null = null;
let cachedRawEnv: string | undefined;
let cachedBaseDirRawEnv: string | undefined;
let cachedBoundaryRawEnv: string | undefined;

function closeAllEntries(config: ParsedConfig | null): void {
  if (!config) return;
  for (const entry of config.entries.values()) {
    try {
      fs.closeSync(entry.rootFd);
    } catch {
      // Already closed or invalid; nothing more we can/should do.
    }
  }
}

/** Test-only: force the next resolution to re-parse the environment. */
export function resetArchifyTrustedRootsCacheForTests(): void {
  closeAllEntries(cachedConfig);
  cachedConfig = null;
  cachedRawEnv = undefined;
  cachedBaseDirRawEnv = undefined;
  cachedBoundaryRawEnv = undefined;
}

/**
 * MON-1497: refuse to proceed at all unless the deployment explicitly
 * attests a real inter-process isolation boundary. This module has no way
 * to verify any of these from inside a single Node process; it only
 * refuses the unattested default rather than assuming 0700 is enough.
 */
function resolveProcessIsolationBoundary(warnings: string[]): ArchifyProcessIsolationBoundary | null {
  const raw = process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  const expected = ARCHIFY_PROCESS_ISOLATION_BOUNDARIES.join(", ");
  if (!raw || !raw.trim()) {
    warnings.push(
      `${ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV} is not set; refusing every company's trusted root. A ` +
        `directory's 0700 mode does not separate processes sharing this server's UID — any such process can ` +
        `read an already-open directory handle through /proc/<server-pid>/fd/<fd>, bypassing every path-level ` +
        `protection in this module. Set it to one of: ${expected}, only once that boundary genuinely exists.`,
    );
    return null;
  }
  const trimmed = raw.trim();
  if (!(ARCHIFY_PROCESS_ISOLATION_BOUNDARIES as readonly string[]).includes(trimmed)) {
    warnings.push(
      `${ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV} has an unrecognized value ${JSON.stringify(trimmed)}; refusing ` +
        `every company's trusted root. Expected one of: ${expected}.`,
    );
    return null;
  }
  if (trimmed === ARCHIFY_SINGLE_OPERATOR_BOUNDARY) {
    const warning =
      `${ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV}=${ARCHIFY_SINGLE_OPERATOR_BOUNDARY}: companies on this instance are ` +
      `NOT isolated from each other. Any process sharing this server's UID can read every configured trusted root. ` +
      `Only valid when one operator owns every company and trusts them equally.`;
    warnings.push(warning);
    logger.warn(warning);
  }
  return trimmed as ArchifyProcessIsolationBoundary;
}

/** Snapshot/caller visibility: the attested boundary, or null if fail-closed. */
export function getArchifyProcessIsolationBoundary(): ArchifyProcessIsolationBoundary | null {
  return getConfig().processIsolationBoundary;
}

function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function resolveAllowedBaseDir(warnings: string[]): string | null {
  const raw = process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV];
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (!path.isAbsolute(trimmed)) {
    warnings.push(`${ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV} must be an absolute path; ignoring configured value.`);
    return null;
  }
  try {
    const canonical = fs.realpathSync(trimmed);
    if (!fs.statSync(canonical).isDirectory()) {
      warnings.push(`${ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV} does not point at a directory; ignoring.`);
      return null;
    }
    return canonical;
  } catch {
    warnings.push(`${ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV} could not be resolved on disk; ignoring.`);
    return null;
  }
}

/** True if `candidate` is `base` itself or a descendant of it, both already canonical. */
function isWithin(base: string, candidate: string): boolean {
  if (candidate === base) return true;
  const relative = path.relative(base, candidate);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * A world-writable directory without the sticky bit (the `/tmp` convention,
 * mode 1777) lets any other local user unlink or rename entries they do not
 * own — exactly the capability MON-1487's attack needs to swap a directory
 * out from under an already-resolved path. Provisioning must avoid this on
 * the trusted root itself and on its immediate parent (the directory whose
 * write permission actually governs whether the root's *name* can be
 * replaced).
 */
function isUnsafeWorldWritable(stat: fs.Stats): boolean {
  const worldWritable = (stat.mode & 0o002) !== 0;
  const sticky = (stat.mode & 0o1000) !== 0;
  return worldWritable && !sticky;
}

/**
 * Open and pin the trusted root directory as early as the config is judged
 * trustworthy (parse time), not lazily on first resolution — so a
 * substitution attempted before any caller ever resolves this company's root
 * is caught too. Returns null (after recording a warning) if the platform or
 * filesystem does not let us hold a stable handle: this mechanism is
 * fail-closed, never a silent fallback to path-only comparison.
 */
function pinRootDirectory(
  companyId: string,
  canonicalPath: string,
  warnings: string[],
): { fd: number; dev: number; ino: number } | null {
  if (typeof fs.constants.O_DIRECTORY !== "number") {
    warnings.push(
      `Ignoring path for company ${companyId}: this platform has no O_DIRECTORY, so a stable directory handle ` +
        `cannot be pinned; refusing rather than falling back to unguarded path comparisons.`,
    );
    return null;
  }

  let fd: number;
  try {
    fd = fs.openSync(canonicalPath, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  } catch (err) {
    warnings.push(
      `Ignoring path for company ${companyId}: could not open ${canonicalPath} as a stable directory handle ` +
        `(${(err as Error).message}).`,
    );
    return null;
  }

  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isDirectory()) {
      warnings.push(`Ignoring path for company ${companyId}: handle for ${canonicalPath} is not a directory once opened.`);
      fs.closeSync(fd);
      return null;
    }
    return { fd, dev: stat.dev, ino: stat.ino };
  } catch (err) {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore
    }
    warnings.push(
      `Ignoring path for company ${companyId}: could not stat the pinned handle for ${canonicalPath} (${(err as Error).message}).`,
    );
    return null;
  }
}

function parseConfig(): ParsedConfig {
  const warnings: string[] = [];
  const entries = new Map<string, ResolvedEntry>();

  // MON-1497: resolved and enforced before anything else is even read. No
  // directory is opened/pinned for any company — closing, not just
  // path-guarding, the procfs-fd attack — unless this is attested.
  const processIsolationBoundary = resolveProcessIsolationBoundary(warnings);
  if (!processIsolationBoundary) {
    return { entries, warnings, processIsolationBoundary: null };
  }

  const raw = process.env[ARCHIFY_TRUSTED_ROOTS_ENV];

  if (!raw || !raw.trim()) {
    return { entries, warnings, processIsolationBoundary };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warnings.push(`${ARCHIFY_TRUSTED_ROOTS_ENV} is not valid JSON; no trusted roots configured.`);
    return { entries, warnings, processIsolationBoundary };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    warnings.push(`${ARCHIFY_TRUSTED_ROOTS_ENV} must be a JSON object mapping companyId to an absolute path.`);
    return { entries, warnings, processIsolationBoundary };
  }

  const allowedBaseDir = resolveAllowedBaseDir(warnings);
  const seenCanonicalPaths = new Map<string, string>(); // canonicalPath -> companyId

  for (const [companyId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!isUuidLike(companyId)) {
      warnings.push(`Ignoring non-UUID company key "${companyId}" in ${ARCHIFY_TRUSTED_ROOTS_ENV}.`);
      continue;
    }
    if (typeof value !== "string" || !value.trim()) {
      warnings.push(`Ignoring empty path for company ${companyId} in ${ARCHIFY_TRUSTED_ROOTS_ENV}.`);
      continue;
    }
    const configuredPath = value.trim();
    if (!path.isAbsolute(configuredPath)) {
      warnings.push(`Ignoring non-absolute path for company ${companyId} in ${ARCHIFY_TRUSTED_ROOTS_ENV}.`);
      continue;
    }

    let canonicalPath: string;
    try {
      canonicalPath = fs.realpathSync(configuredPath);
    } catch {
      warnings.push(`Ignoring unreadable path for company ${companyId}: ${configuredPath}.`);
      continue;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(canonicalPath);
    } catch {
      warnings.push(`Ignoring unreadable path for company ${companyId}: ${configuredPath}.`);
      continue;
    }
    if (!stat.isDirectory()) {
      warnings.push(`Ignoring non-directory path for company ${companyId}: ${configuredPath}.`);
      continue;
    }

    let parentStat: fs.Stats;
    try {
      parentStat = fs.statSync(path.dirname(canonicalPath));
    } catch {
      warnings.push(`Ignoring path for company ${companyId}: could not stat the parent of ${configuredPath} to verify safe provisioning.`);
      continue;
    }
    if (isUnsafeWorldWritable(parentStat)) {
      warnings.push(
        `Ignoring path for company ${companyId}: the parent directory of ${configuredPath} is world-writable ` +
          `without a sticky bit, so another local user can rename/replace the directory at that path; provision ` +
          `it like /tmp (mode 1777) or under an owner-restricted directory instead.`,
      );
      continue;
    }
    if (isUnsafeWorldWritable(stat)) {
      warnings.push(
        `Ignoring path for company ${companyId}: ${configuredPath} itself is world-writable without a sticky ` +
          `bit, so another local user can replace files inside the trusted root.`,
      );
      continue;
    }

    if (allowedBaseDir && !isWithin(allowedBaseDir, canonicalPath)) {
      warnings.push(
        `Ignoring path for company ${companyId} outside ${ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV}: ${configuredPath}.`,
      );
      continue;
    }

    const existingOwner = seenCanonicalPaths.get(canonicalPath);
    if (existingOwner && existingOwner !== companyId) {
      warnings.push(
        `Ignoring path for company ${companyId}: canonical path already assigned to company ${existingOwner} (${canonicalPath}).`,
      );
      continue;
    }

    // Reject overlap between distinct companies' roots (one nested inside another).
    let overlaps = false;
    for (const other of entries.values()) {
      if (other.companyId === companyId) continue;
      if (isWithin(other.canonicalPath, canonicalPath) || isWithin(canonicalPath, other.canonicalPath)) {
        warnings.push(
          `Ignoring path for company ${companyId}: overlaps company ${other.companyId}'s trusted root.`,
        );
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    const pinned = pinRootDirectory(companyId, canonicalPath, warnings);
    if (!pinned) continue;

    seenCanonicalPaths.set(canonicalPath, companyId);
    entries.set(companyId, {
      companyId,
      configuredPath,
      canonicalPath,
      rootFd: pinned.fd,
      rootDev: pinned.dev,
      rootIno: pinned.ino,
    });
  }

  return { entries, warnings, processIsolationBoundary };
}

function getConfig(): ParsedConfig {
  const rawEnv = process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  const rawBaseDirEnv = process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV];
  const rawBoundaryEnv = process.env[ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV];
  if (
    cachedConfig &&
    rawEnv === cachedRawEnv &&
    rawBaseDirEnv === cachedBaseDirRawEnv &&
    rawBoundaryEnv === cachedBoundaryRawEnv
  ) {
    return cachedConfig;
  }
  const next = parseConfig();
  closeAllEntries(cachedConfig);
  cachedConfig = next;
  cachedRawEnv = rawEnv;
  cachedBaseDirRawEnv = rawBaseDirEnv;
  cachedBoundaryRawEnv = rawBoundaryEnv;
  return cachedConfig;
}

/**
 * Resolve the single trusted, read-only repository root configured for
 * `companyId`. The caller MUST source `companyId` from an authenticated,
 * server-trusted binding (the issue/project/company row the current actor is
 * already scoped to) — never from agent-writable fields such as
 * projectWorkspaces.cwd or request-body content. This function does not
 * perform company-access authorization itself; it only answers "what is the
 * platform-trusted root for this company id", refusing anything it cannot
 * re-verify on disk at call time.
 */
export function resolveArchifyTrustedRoot(companyId: string): ArchifyTrustedRootResult {
  const { entries, processIsolationBoundary } = getConfig();
  if (!processIsolationBoundary) {
    return {
      ok: false,
      reason: "process_isolation_not_attested",
      detail:
        `Refusing company ${companyId}'s trusted root: no real inter-process isolation boundary is attested via ` +
        `${ARCHIFY_PROCESS_ISOLATION_BOUNDARY_ENV}. A 0700 directory does not separate processes sharing this ` +
        `server's UID (a same-UID process can read an already-open handle via /proc/<server-pid>/fd/<fd>), so this ` +
        `module never pins or opens any root until that boundary is explicitly declared.`,
    };
  }
  const entry = entries.get(companyId);
  if (!entry) {
    return {
      ok: false,
      reason: "no_trusted_root_configured",
      detail: `No trusted Archify root is configured for company ${companyId}.`,
    };
  }

  // Re-verify on every call (never trust the cached canonical path alone) to
  // catch a root deleted, swapped for a symlink, or re-pointed after load.
  let freshCanonical: string;
  try {
    freshCanonical = fs.realpathSync(entry.configuredPath);
  } catch {
    return {
      ok: false,
      reason: "root_missing",
      detail: `Configured root for company ${companyId} no longer resolves on disk.`,
    };
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(freshCanonical);
  } catch {
    return {
      ok: false,
      reason: "root_missing",
      detail: `Configured root for company ${companyId} no longer resolves on disk.`,
    };
  }
  if (!stat.isDirectory()) {
    return {
      ok: false,
      reason: "root_not_directory",
      detail: `Configured root for company ${companyId} is no longer a directory.`,
    };
  }

  // Authoritative identity check: compare the fresh path's (dev, ino) against
  // the *still-open* handle pinned at parse time. This is what catches
  // "rename the directory away, move a different one to the same path" — the
  // path string (`freshCanonical`) can be byte-identical to
  // `entry.canonicalPath` while `stat` now describes a different inode,
  // because our fd keeps the original inode alive and un-reusable rather
  // than merely remembering its old number.
  let pinnedStat: fs.Stats;
  try {
    pinnedStat = fs.fstatSync(entry.rootFd);
  } catch {
    return {
      ok: false,
      reason: "root_substituted",
      detail: `Lost the pinned directory handle for company ${companyId}'s trusted root; refusing rather than re-resolving by path alone.`,
    };
  }

  const identityMatches = stat.dev === pinnedStat.dev && stat.ino === pinnedStat.ino;
  const pathMatches = freshCanonical === entry.canonicalPath;
  if (!identityMatches || !pathMatches) {
    return {
      ok: false,
      reason: "root_substituted",
      detail:
        `Configured root for company ${companyId} no longer refers to the directory pinned at load time ` +
        `(expected ${entry.canonicalPath} as device ${pinnedStat.dev}/inode ${pinnedStat.ino}, found ` +
        `${freshCanonical} as device ${stat.dev}/inode ${stat.ino}); refusing a possibly swapped root.`,
    };
  }

  return { ok: true, companyId, root: freshCanonical };
}

/**
 * Verify that `candidatePath` is the trusted root itself or a descendant of
 * it, resolving symlinks on the candidate too so a symlink inside the root
 * cannot be used to escape it. Returns the canonical, safe-to-open path.
 *
 * This still re-resolves `candidatePath` by its string form, so a window
 * remains between this check and a caller's own later `fs.open` of that same
 * string. Callers that can switch to root-relative paths should prefer
 * `openArchifyTrustedRootPath`/`readArchifyTrustedRootFile`, which open
 * through the pinned root handle and verify the *opened fd's* resolved
 * target, closing that window.
 */
export function assertPathWithinArchifyTrustedRoot(
  companyId: string,
  candidatePath: string,
): { ok: true; path: string } | { ok: false; reason: ArchifyTrustedRootRejectionReason; detail: string } {
  const rootResult = resolveArchifyTrustedRoot(companyId);
  if (!rootResult.ok) return rootResult;

  let canonicalCandidate: string;
  try {
    canonicalCandidate = fs.realpathSync(candidatePath);
  } catch {
    return {
      ok: false,
      reason: "path_escapes_root",
      detail: `Candidate path could not be resolved on disk: ${candidatePath}.`,
    };
  }

  if (!isWithin(rootResult.root, canonicalCandidate)) {
    return {
      ok: false,
      reason: "path_escapes_root",
      detail: `Candidate path escapes the trusted root for company ${companyId}: ${candidatePath}.`,
    };
  }

  // Defense in depth: the candidate must sit on the same filesystem device as
  // the pinned root, not merely parse as "under" its canonical path string
  // (catches a foreign mount nested at a path that would otherwise pass the
  // string-containment check above).
  const entry = getConfig().entries.get(companyId);
  if (entry) {
    let candidateStat: fs.Stats;
    try {
      candidateStat = fs.statSync(canonicalCandidate);
    } catch {
      return {
        ok: false,
        reason: "path_escapes_root",
        detail: `Candidate path could not be re-verified against the trusted root for company ${companyId}: ${candidatePath}.`,
      };
    }
    if (candidateStat.dev !== entry.rootDev) {
      return {
        ok: false,
        reason: "path_escapes_root",
        detail: `Candidate path resolves on a different filesystem device than the trusted root for company ${companyId}: ${candidatePath}.`,
      };
    }
  }

  return { ok: true, path: canonicalCandidate };
}

/** `relativePath` must be `/`-separated, relative, and free of `..` segments. */
function isInvalidRelativePath(relativePath: string): boolean {
  if (!relativePath || typeof relativePath !== "string") return true;
  if (path.posix.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)) return true;
  if (relativePath.includes("\0")) return true;
  const segments = relativePath.split("/");
  return segments.some((segment) => segment === "." || segment === ".." || segment === "");
}

type WalkRootResult =
  | { ok: true; root: WalkRoot; entry: ResolvedEntry }
  | { ok: false; reason: ArchifyTrustedRootRejectionReason; detail: string };

/**
 * Resolve and re-verify the company's root, then open a walk-local O_PATH
 * handle from its pinned descriptor (see archify-fd-walk.ts). The caller
 * closes the returned root with `closeWalkRoot`.
 */
function openCompanyWalkRoot(companyId: string): WalkRootResult {
  const rootResult = resolveArchifyTrustedRoot(companyId);
  if (!rootResult.ok) return rootResult;
  const entry = getConfig().entries.get(companyId);
  if (!entry) {
    return { ok: false, reason: "no_trusted_root_configured", detail: `No trusted Archify root is configured for company ${companyId}.` };
  }
  try {
    const root = openWalkRoot(entry.rootFd, entry.canonicalPath);
    if (root.dev !== entry.rootDev || root.ino !== entry.rootIno) {
      closeWalkRoot(root);
      return { ok: false, reason: "root_substituted", detail: `The pinned root handle for company ${companyId} changed identity.` };
    }
    return { ok: true, root, entry };
  } catch (err) {
    return {
      ok: false,
      reason: "platform_unsupported",
      detail: `Refusing company ${companyId}'s trusted root: ${(err as Error).message}`,
    };
  }
}

const OPEN_BENEATH_REASONS: Record<Exclude<OpenBeneathResult, { ok: true }>["reason"], ArchifyTrustedRootRejectionReason> = {
  symlink: "path_escapes_root",
  path_changed_during_walk: "path_escapes_root",
  mount_crossing: "mount_crossing",
  special_file: "target_not_regular_file",
  not_regular_file: "target_not_regular_file",
  not_a_directory: "target_missing",
  entry_vanished: "target_missing",
  invalid_name: "invalid_relative_path",
  hardlinked_file: "target_not_regular_file",
  file_too_large: "target_not_regular_file",
};

/**
 * Open a path relative to a company's trusted root, one component at a time
 * from its pinned directory handle (MON-1500, archify-fd-walk.ts): each
 * component is opened O_PATH | O_NOFOLLOW, so no symlink is ever followed at
 * any depth, a device/FIFO/socket is classified from its inode and refused
 * without its open(2) ever running, and a component on another mount (a
 * same-device bind mount included) is refused with `mount_crossing`. Only the
 * final regular file (or directory, with `allowDirectory`) is then re-opened
 * read-only, through its own descriptor. Linux only: anything else is refused
 * with `platform_unsupported`, never an unguarded path-based open.
 *
 * The caller owns the returned fd and must close it (or use
 * `readArchifyTrustedRootFile`, which does so for you).
 */
export function openArchifyTrustedRootPath(
  companyId: string,
  relativePath: string,
  options: { allowDirectory?: boolean } = {},
): ArchifyTrustedFileOpenResult {
  if (isInvalidRelativePath(relativePath)) {
    return {
      ok: false,
      reason: "invalid_relative_path",
      detail: `Refusing a non-relative, empty, or traversal-bearing path for company ${companyId}: ${JSON.stringify(relativePath)}.`,
    };
  }

  const opened = openCompanyWalkRoot(companyId);
  if (!opened.ok) return opened;
  try {
    const result = openBeneath(opened.root, relativePath.split("/"), options);
    if (result.ok) return result;
    return {
      ok: false,
      reason: OPEN_BENEATH_REASONS[result.reason],
      detail: `Refusing ${relativePath} inside company ${companyId}'s trusted root: ${result.detail}`,
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof FdPrimitiveUnavailableError ? "platform_unsupported" : "target_missing",
      detail: `Could not open ${relativePath} inside company ${companyId}'s trusted root: ${(err as Error).message}`,
    };
  } finally {
    closeWalkRoot(opened.root);
  }
}

export type ArchifyTrustedWalkResult =
  | { ok: true; root: string; visited: number }
  | { ok: false; reason: ArchifyTrustedRootRejectionReason; detail: string };

/**
 * Walk a company's trusted root for the Archify snapshot (MON-1500), calling
 * `visit` for every entry in depth-first, byte-sorted order. Directories and
 * regular files of the root's own mount are reported; symlinks, special
 * files, mount crossings, hardlinked files (unless `allowHardlinks`), files
 * above `maxFileBytes` and entries moved during the walk are reported as
 * `rejected` and never followed, opened for reading, or descended into. A
 * file's bytes are read only if the visitor calls `entry.read()` during its
 * visit. Synchronous; run it in a worker thread for a large root.
 *
 * Returns `ok: false` — never a partial result — when the root cannot be
 * trusted at the start, is no longer the pinned root at the end
 * (`root_substituted`), a limit is exceeded (`limit_exceeded`), a directory
 * cannot be listed, or a required kernel primitive is missing
 * (`platform_unsupported`). An exception thrown by `visit` propagates. Every
 * descriptor opened by the walk is closed before it returns or throws.
 */
export function walkArchifyTrustedRoot(
  companyId: string,
  visit: ArchifyTrustedWalkVisitor,
  options: ArchifyTrustedWalkOptions = {},
): ArchifyTrustedWalkResult {
  const opened = openCompanyWalkRoot(companyId);
  if (!opened.ok) return opened;
  const { root } = opened;
  let visited: number;
  try {
    visited = walkBeneath(root, visit, options);
  } catch (err) {
    if (err instanceof FdWalkAbortError) {
      return { ok: false, reason: err.reason, detail: err.message };
    }
    if (err instanceof FdPrimitiveUnavailableError) {
      return { ok: false, reason: "platform_unsupported", detail: err.message };
    }
    throw err;
  } finally {
    closeWalkRoot(root);
  }

  // The walk ran on the pinned inode; confirm the configured path still names
  // that same inode, so a root renamed or replaced mid-walk fails the snapshot.
  const after = resolveArchifyTrustedRoot(companyId);
  if (!after.ok) return after;
  const entryAfter = getConfig().entries.get(companyId);
  if (!entryAfter || entryAfter.rootDev !== root.dev || entryAfter.rootIno !== root.ino) {
    return {
      ok: false,
      reason: "root_substituted",
      detail: `Company ${companyId}'s trusted root changed during the walk; discard its result.`,
    };
  }
  return { ok: true, root: after.root, visited };
}

/**
 * Convenience wrapper around `openArchifyTrustedRootPath` that reads the
 * whole file and always closes the handle, for callers that just want bytes.
 */
export function readArchifyTrustedRootFile(
  companyId: string,
  relativePath: string,
): { ok: true; data: Buffer; path: string } | { ok: false; reason: ArchifyTrustedRootRejectionReason; detail: string } {
  const opened = openArchifyTrustedRootPath(companyId, relativePath);
  if (!opened.ok) return opened;
  try {
    const data = fs.readFileSync(opened.fd);
    return { ok: true, data, path: opened.path };
  } finally {
    try {
      fs.closeSync(opened.fd);
    } catch {
      // already closed
    }
  }
}

/** Test/ops visibility: parse warnings for the currently loaded configuration. */
export function getArchifyTrustedRootConfigWarnings(): string[] {
  return getConfig().warnings;
}
