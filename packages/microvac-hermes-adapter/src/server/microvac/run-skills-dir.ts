import fs from "node:fs/promises";
import path from "node:path";
import { resolvePaperclipInstanceRootForAdapter } from "@paperclipai/adapter-utils/server-utils";

// ADR 0028: Microvac hands its skills to Hermes as an external skills
// directory, one per agent, instead of linking them into the profile's own
// `skills/` directory. The profile opts in once with
//
//   skills:
//     external_dirs:
//       - ${MICROVAC_SKILLS_DIR}
//
// and each run sets the variable to its agent's directory. Outside Microvac
// the variable is unset and Hermes skips the entry, so a profile hired by
// several companies (company-os ADR 0028) only sees the skills of the
// company running it.

export const MICROVAC_SKILLS_DIR_ENV = "MICROVAC_SKILLS_DIR";

/** `<instance>/hermes-skills/<agentId>`: the Microvac skills of one hired agent. */
export function runSkillsDir(agentId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(agentId)) throw new Error(`Invalid agent id for a skills directory: ${agentId}`);
  return path.join(resolvePaperclipInstanceRootForAdapter(), "hermes-skills", agentId);
}

/** True when the profile's config.yaml lists `${MICROVAC_SKILLS_DIR}` (or `$MICROVAC_SKILLS_DIR`). */
export async function profileReadsRunSkillsDir(hermesHome: string): Promise<boolean> {
  const config = await fs.readFile(path.join(hermesHome, "config.yaml"), "utf8").catch(() => "");
  return new RegExp(`\\$\\{?${MICROVAC_SKILLS_DIR_ENV}\\b`).test(config);
}

async function resolvedLink(target: string): Promise<string | null> {
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat?.isSymbolicLink()) return null;
  const linked = await fs.readlink(target).catch(() => null);
  return linked ? path.resolve(path.dirname(target), linked) : null;
}

function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * Makes `dir` hold exactly one link per wanted skill (`runtimeName -> source`).
 * Anything else in the directory is removed: Microvac owns it.
 */
export async function writeRunSkillsDir(
  dir: string,
  wanted: Array<{ runtimeName: string; source: string }>,
): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  const names = new Set(wanted.map((entry) => entry.runtimeName));
  for (const existing of await fs.readdir(dir)) {
    if (!names.has(existing)) await fs.rm(path.join(dir, existing), { recursive: true, force: true });
  }
  for (const entry of wanted) {
    const target = path.join(dir, entry.runtimeName);
    if ((await resolvedLink(target)) === path.resolve(entry.source)) continue;
    await fs.rm(target, { recursive: true, force: true });
    await fs.symlink(entry.source, target);
  }
}

/**
 * Removes the links earlier Microvac versions wrote into the profile: any
 * symlink into this instance, and links named like a Microvac skill that point
 * at a bundled `skills/<name>` directory. Hermes prefers a profile's own skill
 * over an external one, so a stale link would hide the run directory's skill.
 * Real directories and the user's other links stay.
 */
export async function removeMicrovacLinksFromProfile(
  profileSkillsDir: string,
  runtimeNames: Iterable<string>,
): Promise<void> {
  const instance = resolvePaperclipInstanceRootForAdapter();
  const names = new Set(runtimeNames);
  const entries = await fs.readdir(profileSkillsDir).catch(() => [] as string[]);
  for (const name of entries) {
    const target = path.join(profileSkillsDir, name);
    const resolved = await resolvedLink(target);
    if (!resolved) continue;
    const bundled = names.has(name) && path.basename(path.dirname(resolved)) === "skills" && path.basename(resolved) === name;
    if (isInside(resolved, instance) || bundled) await fs.unlink(target);
  }
}

/**
 * Hermes prefers a profile's own skill over an external one with the same
 * name. A profile entry named like a wanted Microvac skill would silently
 * hide it, so the run stops instead.
 */
export async function assertProfileDoesNotHide(
  profileSkillsDir: string,
  wanted: Array<{ key: string; runtimeName: string }>,
): Promise<void> {
  for (const entry of wanted) {
    const target = path.join(profileSkillsDir, entry.runtimeName);
    if (await fs.lstat(target).catch(() => null)) {
      throw new Error(
        `Cannot reconcile Hermes skill "${entry.key}" because ${target} is occupied by another installation; it would hide the Microvac skill.`,
      );
    }
  }
}
