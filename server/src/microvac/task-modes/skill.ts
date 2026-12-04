import { and, eq, or } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { companySkills } from "@paperclipai/db";
import { taskModeDefinition } from "./registry.js";

/**
 * The skill of a task's mode (ADR 0018): attached to every run of a task in
 * that mode, whatever the agent. The mode names the skill by key or slug; the
 * company skill it matches is added beside the skills the task mentions. A
 * mode whose skill is not installed in the company adds nothing.
 */
export async function taskModeSkillKeys(
  db: Db,
  companyId: string,
  workMode: string | null | undefined,
  /** Access check of the run's actor; a skill it may not use is left out. */
  canUse: (skillId: string) => Promise<boolean> = async () => true,
): Promise<string[]> {
  const skill = taskModeDefinition(workMode)?.skill?.trim();
  if (!skill) return [];
  const rows = await db
    .select({ id: companySkills.id, key: companySkills.key, slug: companySkills.slug })
    .from(companySkills)
    .where(and(eq(companySkills.companyId, companyId), or(eq(companySkills.key, skill), eq(companySkills.slug, skill))));
  const match = pickModeSkill(skill, rows);
  return match && (await canUse(match.id)) ? [match.key] : [];
}

/** Prefers an exact key, then a slug. */
export function pickModeSkill<Row extends { key: string; slug: string }>(skill: string, rows: Row[]): Row | null {
  return rows.find((row) => row.key === skill) ?? rows.find((row) => row.slug === skill) ?? null;
}
