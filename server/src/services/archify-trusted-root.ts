// Archify trust mechanism (MON-1485).
//
// Core provides the mechanism; the deployment supplies the policy, following
// the same split as doc/harness-availability.md. This module resolves, for a
// given company, the single filesystem root Archify is allowed to open
// read-only. No route and no service function in this module ever writes
// the mapping: it is sourced exclusively from deployment environment
// configuration, loaded at process start, so no agent action (including a
// projectWorkspaces.cwd edit) can select or change a company's trusted root.
//
// See doc/archify-trusted-root.md for the full contract.

import fs from "node:fs";
import path from "node:path";

export const ARCHIFY_TRUSTED_ROOTS_ENV = "PAPERCLIP_ARCHIFY_TRUSTED_ROOTS";
export const ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV = "PAPERCLIP_ARCHIFY_TRUSTED_ROOT_BASE_DIR";

export type ArchifyTrustedRootRejectionReason =
  | "no_trusted_root_configured"
  | "root_missing"
  | "root_not_directory"
  | "root_substituted"
  | "path_escapes_root";

export type ArchifyTrustedRootResult =
  | { ok: true; companyId: string; root: string }
  | { ok: false; reason: ArchifyTrustedRootRejectionReason; detail: string };

interface ResolvedEntry {
  companyId: string;
  configuredPath: string;
  canonicalPath: string;
}

interface ParsedConfig {
  entries: Map<string, ResolvedEntry>;
  warnings: string[];
}

let cachedConfig: ParsedConfig | null = null;
let cachedRawEnv: string | undefined;
let cachedBaseDirRawEnv: string | undefined;

/** Test-only: force the next resolution to re-parse the environment. */
export function resetArchifyTrustedRootsCacheForTests(): void {
  cachedConfig = null;
  cachedRawEnv = undefined;
  cachedBaseDirRawEnv = undefined;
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

function parseConfig(): ParsedConfig {
  const raw = process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  const warnings: string[] = [];
  const entries = new Map<string, ResolvedEntry>();

  if (!raw || !raw.trim()) {
    return { entries, warnings };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warnings.push(`${ARCHIFY_TRUSTED_ROOTS_ENV} is not valid JSON; no trusted roots configured.`);
    return { entries, warnings };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    warnings.push(`${ARCHIFY_TRUSTED_ROOTS_ENV} must be a JSON object mapping companyId to an absolute path.`);
    return { entries, warnings };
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

    seenCanonicalPaths.set(canonicalPath, companyId);
    entries.set(companyId, { companyId, configuredPath, canonicalPath });
  }

  return { entries, warnings };
}

function getConfig(): ParsedConfig {
  const rawEnv = process.env[ARCHIFY_TRUSTED_ROOTS_ENV];
  const rawBaseDirEnv = process.env[ARCHIFY_TRUSTED_ROOT_BASE_DIR_ENV];
  if (cachedConfig && rawEnv === cachedRawEnv && rawBaseDirEnv === cachedBaseDirRawEnv) {
    return cachedConfig;
  }
  cachedConfig = parseConfig();
  cachedRawEnv = rawEnv;
  cachedBaseDirRawEnv = rawBaseDirEnv;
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
  const { entries } = getConfig();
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

  if (freshCanonical !== entry.canonicalPath) {
    return {
      ok: false,
      reason: "root_substituted",
      detail:
        `Configured root for company ${companyId} resolved to a different canonical path than at load time ` +
        `(expected ${entry.canonicalPath}, got ${freshCanonical}); refusing a possibly swapped root.`,
    };
  }

  return { ok: true, companyId, root: freshCanonical };
}

/**
 * Verify that `candidatePath` is the trusted root itself or a descendant of
 * it, resolving symlinks on the candidate too so a symlink inside the root
 * cannot be used to escape it. Returns the canonical, safe-to-open path.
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

  return { ok: true, path: canonicalCandidate };
}

/** Test/ops visibility: parse warnings for the currently loaded configuration. */
export function getArchifyTrustedRootConfigWarnings(): string[] {
  return getConfig().warnings;
}
