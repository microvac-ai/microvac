// Microvac hook point (ADR 0038): the Hermes fleet skills and the
// `microvac-guard` Hermes plugin ship with this adapter instead of the
// company-os repository, and each run links them into the agent's profile.
// ADR 0041 renamed the plugin (was `paperclip-guard`): the adapter drops the old
// link it owns and writes `microvac-guard` into the profile's `plugins.enabled`.
// Also fixes the skill-link comparison: a link left by another install of the
// same packaged skill is replaced instead of failing the run as
// "occupied by another installation".

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

/** Skills every `hermes_local` profile receives (runtime name = directory name). */
export const FLEET_SKILL_NAMES = [
  "paperclip-hot-path",
  "paperclip-question-cards",
  "paperclip-deliverables",
  "paperclip-run-diagnostics",
  "wayfinder-paperclip",
] as const;

/** Hermes plugins every `hermes_local` profile receives (`<profile>/plugins/<name>`). */
export const FLEET_PLUGIN_NAMES = ["microvac-guard"] as const;

/** Former names of fleet plugins (ADR 0041): old name -> current name. */
export const RENAMED_FLEET_PLUGINS: Readonly<Record<string, string>> = { "paperclip-guard": "microvac-guard" };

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
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.microvac-link-${randomUUID()}`);
  await fs.symlink(path.resolve(source), temporary);
  try {
    await fs.rename(temporary, target);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return existing ? "replaced" : "created";
}

/** Removes `target` only when it is a symlink: a real directory is the operator's. */
export async function releaseLegacyPluginLink(target: string): Promise<boolean> {
  const existing = await fs.lstat(target).catch(() => null);
  if (!existing?.isSymbolicLink()) return false;
  await fs.unlink(target);
  return true;
}

export type PluginsEnabledResult = "created" | "updated" | "unchanged" | "skipped-invalid" | "skipped-unreadable";

function scalarText(node: unknown): string | null {
  const value = isScalar(node) ? node.value : node;
  return typeof value === "string" ? value : null;
}

function isEmptyNode(node: unknown): boolean {
  return node === null || node === undefined || (isScalar(node) && (node.value === null || node.value === undefined));
}

/**
 * Makes `<hermesHome>/config.yaml` list `names` in `plugins.enabled` (Hermes
 * plugins are opt-in) and replaces a former name in place. Comments and every
 * other key are kept; the file is written only when it changes. A file that
 * cannot be read or parsed is left alone.
 */
export async function ensurePluginsEnabled(
  hermesHome: string,
  names: readonly string[] = FLEET_PLUGIN_NAMES,
  renamed: Readonly<Record<string, string>> = RENAMED_FLEET_PLUGINS,
): Promise<PluginsEnabledResult> {
  const file = path.join(hermesHome, "config.yaml");
  let text: string | null = null;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return "skipped-unreadable";
  }
  const doc = parseDocument(text ?? "");
  if (doc.errors.length > 0) return "skipped-invalid";
  if (!isEmptyNode(doc.contents) && !isMap(doc.contents)) return "skipped-invalid";
  let changed = false;
  const plugins = isEmptyNode(doc.contents) ? null : doc.get("plugins", true);
  if (isEmptyNode(plugins)) {
    doc.set("plugins", doc.createNode({ enabled: [...names] }));
    changed = true;
  } else if (!isMap(plugins)) {
    return "skipped-invalid";
  } else {
    const enabled = plugins.get("enabled", true);
    if (isEmptyNode(enabled)) {
      plugins.set("enabled", doc.createNode([...names]));
      changed = true;
    } else if (!isSeq(enabled)) {
      return "skipped-invalid";
    } else {
      const present = new Set(enabled.items.map(scalarText).filter((value): value is string => value !== null));
      for (let index = enabled.items.length - 1; index >= 0; index -= 1) {
        const item = enabled.items[index];
        const current = renamed[scalarText(item) ?? ""];
        if (!current) continue;
        if (present.has(current) || !isScalar(item)) {
          enabled.items.splice(index, 1);
        } else {
          item.value = current;
          present.add(current);
        }
        changed = true;
      }
      for (const name of names) {
        if (present.has(name)) continue;
        enabled.add(doc.createNode(name));
        present.add(name);
        changed = true;
      }
    }
  }
  if (!changed) return "unchanged";
  await fs.mkdir(hermesHome, { recursive: true });
  const temporary = path.join(hermesHome, `.config.yaml.microvac-${randomUUID()}`);
  try {
    await fs.writeFile(temporary, doc.toString({ lineWidth: 0 }), { mode: 0o600 });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return text === null ? "created" : "updated";
}

export type FleetLinkReport =
  | { name: string; kind: "skill" | "plugin"; result: OwnedLinkResult }
  | { name: string; kind: "legacy-plugin"; result: "removed" }
  | { name: "config.yaml"; kind: "plugins-enabled"; result: PluginsEnabledResult };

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
  for (const legacy of Object.keys(RENAMED_FLEET_PLUGINS)) {
    if (await releaseLegacyPluginLink(path.join(hermesHome, "plugins", legacy)).catch(() => false)) {
      report.push({ name: legacy, kind: "legacy-plugin", result: "removed" });
    }
  }
  let enabled: PluginsEnabledResult;
  try {
    enabled = await ensurePluginsEnabled(hermesHome);
  } catch {
    enabled = "skipped-unreadable";
  }
  if (enabled === "skipped-invalid" || enabled === "skipped-unreadable") {
    console.warn(
      `[hermes] ${path.join(hermesHome, "config.yaml")} left as is (${enabled}): add ${FLEET_PLUGIN_NAMES.join(", ")} to plugins.enabled by hand.`,
    );
  }
  report.push({ name: "config.yaml", kind: "plugins-enabled", result: enabled });
  return report;
}
