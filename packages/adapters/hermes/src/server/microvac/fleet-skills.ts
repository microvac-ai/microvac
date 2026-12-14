// Microvac hook point (ADR 0038): the Hermes fleet skills and the
// `paperclip-guard` Hermes plugin ship with this adapter instead of the
// company-os repository, and each run links them into the agent's profile.
// Also fixes the skill-link comparison: a link left by another install of the
// same packaged skill is replaced instead of failing the run as
// "occupied by another installation".

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Skills every `hermes_local` profile receives (runtime name = directory name). */
export const FLEET_SKILL_NAMES = [
  "paperclip-hot-path",
  "paperclip-question-cards",
  "paperclip-deliverables",
  "paperclip-run-diagnostics",
  "wayfinder-paperclip",
] as const;

/** Hermes plugins every `hermes_local` profile receives (`<profile>/plugins/<name>`). */
export const FLEET_PLUGIN_NAMES = ["paperclip-guard"] as const;

/** `<package>/skills`, from both `src/server/microvac` and `dist/server/microvac`. */
export const FLEET_SKILLS_ROOT = fileURLToPath(new URL("../../../skills", import.meta.url));
/** `<package>/plugins`, from both `src/server/microvac` and `dist/server/microvac`. */
export const FLEET_PLUGINS_ROOT = fileURLToPath(new URL("../../../plugins", import.meta.url));

/** Set `fleetSkills: false` in the adapter config to skip the fleet skills and plugins. */
export function fleetSkillsEnabled(config: Record<string, unknown>): boolean {
  return config.fleetSkills !== false;
}

const NODE_MODULES = `${path.sep}node_modules${path.sep}`;

/** Path inside the package (`@scope/pkg/skills/x`), or null outside `node_modules`. */
function packageRelativePath(candidate: string): string | null {
  const index = candidate.lastIndexOf(NODE_MODULES);
  return index === -1 ? null : candidate.slice(index + NODE_MODULES.length);
}

async function realPath(candidate: string): Promise<string | null> {
  return fs.realpath(candidate).catch(() => null);
}

/**
 * True when `linked` is the same packaged skill as `source` from another
 * install (a previous `installs/npm/<version>/`, or `cli/current/` that
 * resolves to the same directory). The upstream reconcile compares link
 * targets lexically and would reject both as another installation.
 */
export async function isOtherInstallOfSameSkill(linked: string, source: string): Promise<boolean> {
  const resolvedSource = path.resolve(source);
  const resolvedLinked = path.resolve(linked);
  if (resolvedLinked === resolvedSource) return false;
  const [realLinked, realSource] = await Promise.all([realPath(resolvedLinked), realPath(resolvedSource)]);
  if (realLinked && realSource && realLinked === realSource) return true;
  const linkedInPackage = packageRelativePath(resolvedLinked);
  return linkedInPackage !== null && linkedInPackage === packageRelativePath(resolvedSource);
}

/** Removes `target` when it links to another install of the skill at `source`. */
export async function releaseOtherInstallSkillLink(source: string, target: string): Promise<boolean> {
  const existing = await fs.lstat(target).catch(() => null);
  if (!existing?.isSymbolicLink()) return false;
  const linked = await fs.readlink(target).catch(() => null);
  if (!linked) return false;
  if (!(await isOtherInstallOfSameSkill(path.resolve(path.dirname(target), linked), source))) return false;
  await fs.unlink(target);
  return true;
}

export type OwnedLinkResult = "created" | "kept" | "replaced" | "skipped-real-directory" | "skipped-missing-source";

/**
 * Points `target` at `source`. The adapter owns these names: any other
 * symlink (older install, company-os copy, dangling) is replaced atomically.
 * A real directory is the operator's and is never touched.
 */
export async function ensureOwnedLink(source: string, target: string): Promise<OwnedLinkResult> {
  const sourceStat = await fs.stat(source).catch(() => null);
  if (!sourceStat?.isDirectory()) return "skipped-missing-source";
  const existing = await fs.lstat(target).catch(() => null);
  if (existing && !existing.isSymbolicLink()) return "skipped-real-directory";
  if (existing) {
    const linked = await fs.readlink(target).catch(() => null);
    if (linked && path.resolve(path.dirname(target), linked) === path.resolve(source)) return "kept";
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.microvac-link-${process.pid}`);
  await fs.rm(temporary, { force: true });
  await fs.symlink(path.resolve(source), temporary);
  await fs.rename(temporary, target);
  return existing ? "replaced" : "created";
}

export type FleetLinkReport = { name: string; kind: "skill" | "plugin"; result: OwnedLinkResult };

/** Links the fleet skills and plugins into `<hermesHome>/skills` and `<hermesHome>/plugins`. */
export async function ensureFleetLinks(
  config: Record<string, unknown>,
  hermesHome: string,
  roots: { skills?: string; plugins?: string } = {},
): Promise<FleetLinkReport[]> {
  if (!fleetSkillsEnabled(config)) return [];
  const skillsRoot = roots.skills ?? FLEET_SKILLS_ROOT;
  const pluginsRoot = roots.plugins ?? FLEET_PLUGINS_ROOT;
  const report: FleetLinkReport[] = [];
  for (const name of FLEET_SKILL_NAMES) {
    const result = await ensureOwnedLink(path.join(skillsRoot, name), path.join(hermesHome, "skills", name));
    report.push({ name, kind: "skill", result });
  }
  for (const name of FLEET_PLUGIN_NAMES) {
    const result = await ensureOwnedLink(path.join(pluginsRoot, name), path.join(hermesHome, "plugins", name));
    report.push({ name, kind: "plugin", result });
  }
  return report;
}
