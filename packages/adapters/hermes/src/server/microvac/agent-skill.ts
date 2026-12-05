// Microvac hook point: Hermes agents receive the short, CLI-first `microvac`
// skill in place of the upstream `paperclip` operational skill. The upstream
// skill stays byte-identical in `skills/paperclip/` for upstream merges.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PAPERCLIP_OPERATIONAL_SKILL_KEY,
  type PaperclipSkillEntry,
} from "@paperclipai/adapter-utils/server-utils";

export const MICROVAC_SKILL_KEY = "microvac/hermes/microvac";
export const MICROVAC_SKILL_RUNTIME_NAME = "microvac";

/** `<package>/skills/microvac`, from both `src/server/microvac` and `dist/server/microvac`. */
export const MICROVAC_SKILL_SOURCE = fileURLToPath(new URL("../../../skills/microvac", import.meta.url));

/** Set `microvacAgentSkill: false` in the adapter config to keep the upstream skill. */
export function microvacAgentSkillEnabled(config: Record<string, unknown>): boolean {
  return config.microvacAgentSkill !== false;
}

/**
 * Swaps the operational `paperclip` skill for the `microvac` skill in the
 * desired set. The upstream entry stays in `entries` (not desired) so the
 * reconcile step removes a link it created earlier.
 */
export function withMicrovacOperationalSkill(
  config: Record<string, unknown>,
  entries: PaperclipSkillEntry[],
  desiredSkills: string[],
  source: string = MICROVAC_SKILL_SOURCE,
): { entries: PaperclipSkillEntry[]; desiredSkills: string[] } {
  if (!microvacAgentSkillEnabled(config)) return { entries, desiredSkills };
  const operationalIndex = desiredSkills.findIndex(
    (key) => key.trim().toLowerCase() === PAPERCLIP_OPERATIONAL_SKILL_KEY,
  );
  if (operationalIndex === -1) return { entries, desiredSkills };
  const next = desiredSkills.filter((key) => key !== MICROVAC_SKILL_KEY);
  next.splice(next.findIndex((key) => key === desiredSkills[operationalIndex]), 1, MICROVAC_SKILL_KEY);
  return {
    entries: [
      ...entries.filter((entry) => entry.key !== MICROVAC_SKILL_KEY),
      { key: MICROVAC_SKILL_KEY, runtimeName: MICROVAC_SKILL_RUNTIME_NAME, source },
    ],
    desiredSkills: next,
  };
}

/**
 * Removes a `paperclip` link left by earlier runs or older installs once the
 * `microvac` skill replaces it. Only symlinks into a `skills/paperclip`
 * directory are removed; a real directory or any other link stays.
 */
export async function removeUpstreamOperationalSkillLink(
  config: Record<string, unknown>,
  skillsHome: string,
  desiredSkills: string[],
): Promise<boolean> {
  if (!microvacAgentSkillEnabled(config) || !desiredSkills.includes(MICROVAC_SKILL_KEY)) return false;
  const target = path.join(skillsHome, "paperclip");
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat?.isSymbolicLink()) return false;
  const linked = await fs.readlink(target).catch(() => null);
  if (!linked) return false;
  const resolved = path.resolve(path.dirname(target), linked);
  if (!resolved.endsWith(`${path.sep}skills${path.sep}paperclip`)) return false;
  await fs.unlink(target);
  return true;
}
