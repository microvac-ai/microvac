// @ts-check
/**
 * The model allowlist check behind the `issue.runSettings.check` hook point:
 * run settings an agent sets on a task must match an allowlist entry.
 */
import { allowlistLabel, normalizeSettings } from "./routing.js";

/**
 * @typedef {{ model: string | null, effort: string | null }} RunSettingsChoice
 * @typedef {{ status: "allowed" } | { status: "rejected", message: string, allowed: import("./routing.js").AllowlistEntry[] }} Verdict
 */

/**
 * Whether a choice is in the allowlist. A model must match an entry with the
 * same effort (an entry without effort accepts any). With no model (the
 * agent's own model), an effort must be one some entry uses.
 * @param {RunSettingsChoice} choice
 * @param {import("./routing.js").AllowlistEntry[]} allowlist
 */
export function isAllowed(choice, allowlist) {
  if (!choice.model) return !choice.effort || allowlist.some((entry) => entry.effort === choice.effort);
  return allowlist.some((entry) => entry.model === choice.model && (entry.effort === null || entry.effort === choice.effort));
}

/**
 * The hook handler. Companies without routing enabled, or without an
 * allowlist, are not limited.
 * @param {Verdict} value
 * @param {{ companyId: string, runSettings: RunSettingsChoice }} context
 * @param {(companyId: string) => Promise<unknown>} readSettings
 * @returns {Promise<Verdict>}
 */
export async function checkRunSettings(value, context, readSettings) {
  if (value.status === "rejected") return value;
  const settings = normalizeSettings(await readSettings(context.companyId));
  if (!settings.enabled || settings.allowlist.length === 0) return value;
  if (isAllowed(context.runSettings, settings.allowlist)) return value;
  return {
    status: "rejected",
    message: `Run settings outside the company's model allowlist. Allowed: ${settings.allowlist.map(allowlistLabel).join(", ")}, or keep the agent's model.`,
    allowed: settings.allowlist,
  };
}
