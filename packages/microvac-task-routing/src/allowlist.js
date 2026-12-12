// @ts-check
/**
 * The model allowlist check behind the `issue.runSettings.check` hook point:
 * run settings an agent sets on a task must match an allowlist entry.
 */
import { allowlistLabel, entryServes, normalizeSettings } from "./routing.js";

/**
 * @typedef {{ model: string | null, effort: string | null }} RunSettingsChoice
 * @typedef {{ status: "allowed" } | { status: "rejected", message: string, allowed: import("./routing.js").AllowlistEntry[] }} Verdict
 */

/**
 * Whether a choice is in the allowlist. A model must match an entry with the
 * same effort (an entry without effort accepts any). With no model (the
 * agent's own model), an effort must be one some entry uses. Entries reserved
 * to some agents (`agentIds`) only count for a task assigned to one of them.
 * @param {RunSettingsChoice} choice
 * @param {import("./routing.js").AllowlistEntry[]} allowlist
 * @param {string | null} [assigneeAgentId] the task's assignee; unknown: reserved entries do not count.
 */
export function isAllowed(choice, allowlist, assigneeAgentId = null) {
  const usable = allowlist.filter((entry) => entryServes(entry, assigneeAgentId));
  if (!choice.model) return !choice.effort || usable.some((entry) => entry.effort === choice.effort);
  return usable.some((entry) => entry.model === choice.model && (entry.effort === null || entry.effort === choice.effort));
}

/**
 * The hook handler. Companies without routing enabled, or without an
 * allowlist, are not limited.
 * @param {Verdict} value
 * @param {{ companyId: string, runSettings: RunSettingsChoice, assigneeAgentId?: string | null }} context
 * @param {(companyId: string) => Promise<unknown>} readSettings
 * @returns {Promise<Verdict>}
 */
export async function checkRunSettings(value, context, readSettings) {
  if (value.status === "rejected") return value;
  const settings = normalizeSettings(await readSettings(context.companyId));
  if (!settings.enabled || settings.allowlist.length === 0) return value;
  const assignee = context.assigneeAgentId ?? null;
  if (isAllowed(context.runSettings, settings.allowlist, assignee)) return value;
  const allowed = settings.allowlist.filter((entry) => entryServes(entry, assignee));
  const reserved = settings.allowlist.length > allowed.length
    ? " Some models are reserved to other agents: assign the task (by agent id) to one of them to use them."
    : "";
  return {
    status: "rejected",
    message: `Run settings outside the company's model allowlist. Allowed: ${allowed.map(allowlistLabel).join(", ")}, or keep the agent's model.${reserved}`,
    allowed,
  };
}
