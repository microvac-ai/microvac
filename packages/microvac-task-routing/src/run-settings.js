// @ts-check
/**
 * Which model a routed task runs on (MON-1368): the decider's run settings
 * choice, held against the agent's fixed model and each provider's quota.
 * Pure: the quota is read by `quotas.js`, the router passes it in.
 */
import { allowlistKey, entryServes, isConfident, KEEP_MODEL } from "./routing.js";

/**
 * @typedef {import("./routing.js").AllowlistEntry} AllowlistEntry
 * @typedef {import("./routing.js").Agent} Agent
 * @typedef {import("./routing.js").Reading} Reading
 * @typedef {import("./routing.js").CompanySettings} CompanySettings
 * @typedef {{
 *   entry: AllowlistEntry | null,
 *   model: string | null,
 *   effort: string | null,
 *   source: "decider" | "agent" | "pinned" | "quota",
 *   quota?: { provider: string, usedPercent: number },
 * }} RunSettingsChoice
 *   `entry`: the override to apply, null to run on the agent's own model.
 */

/**
 * @param {{
 *   reading: Reading | null,
 *   agent: Agent,
 *   settings: Pick<CompanySettings, "allowlist" | "pinnedModelAgentIds" | "quotaLimit" | "minProbability" | "minMargin">,
 *   usage: Record<string, number>,
 * }} input `usage`: used percent per provider; a provider absent is unknown, so usable.
 * @returns {RunSettingsChoice}
 */
export function chooseRunSettings({ reading, agent, settings, usage }) {
  const own = { model: agent.model, effort: agent.effort };
  if (settings.pinnedModelAgentIds.includes(agent.id)) return { entry: null, ...own, source: "pinned" };

  const low = (/** @type {string | null | undefined} */ provider) =>
    Boolean(provider) && typeof usage[provider ?? ""] === "number" && usage[provider ?? ""] >= settings.quotaLimit;
  // Entries reserved to other agents (`agentIds`) are never chosen for this
  // one, except as the quota rescue (steps 3-4) rather than a run bound to fail.
  const list = settings.allowlist;
  const serves = (/** @type {AllowlistEntry} */ entry) => entryServes(entry, agent.id);
  const entryOf = (/** @type {string} */ key) => list.find((entry) => allowlistKey(entry) === key && serves(entry)) ?? null;
  const raw = reading && reading.choice !== KEEP_MODEL && isConfident(reading, settings) ? reading.choice : null;
  const chosen = raw ? entryOf(raw) : null;
  // The decider picked an entry reserved to other agents.
  const refused = raw !== null && chosen === null;

  if (chosen && !low(chosen.provider)) return { entry: chosen, model: chosen.model, effort: chosen.effort, source: "decider" };
  if (!chosen && !refused && !low(agent.provider)) return { entry: null, ...own, source: "agent" };

  const blocked = /** @type {string} */ (chosen ? chosen.provider : agent.provider);
  const quotaHit = !refused || low(blocked);
  const quota = { provider: blocked, usedPercent: usage[blocked] ?? 0 };
  /** @param {AllowlistEntry | null} entry @returns {RunSettingsChoice} */
  const result = (entry) => {
    const head = entry ? { entry, model: entry.model, effort: entry.effort } : { entry: null, ...own };
    return quotaHit ? { ...head, source: "quota", quota } : { ...head, source: entry ? "decider" : "agent" };
  };
  // 1. The decider's next best option, for this agent, that still has quota.
  for (const option of reading?.ranked ?? []) {
    if (option.probability <= 0) continue;
    if (option.key === KEEP_MODEL) {
      if (!low(agent.provider)) return result(null);
      continue;
    }
    const entry = entryOf(option.key);
    if (entry && !low(entry.provider)) return result(entry);
  }
  // 2. The allowlist runs cheapest first: the nearest cheaper entry with
  // quota, else the cheapest one with quota.
  const reference =
    chosen ??
    (raw ? list.find((entry) => allowlistKey(entry) === raw) : null) ??
    list.find((entry) => entry.model === agent.model && entry.effort === agent.effort) ??
    null;
  const at = reference ? list.indexOf(reference) : list.length - 1;
  /** @param {(entry: AllowlistEntry) => boolean} usable */
  const pick = (usable) => list.slice(0, at + 1).reverse().find(usable) ?? list.find(usable) ?? null;
  const fit = pick((candidate) => serves(candidate) && !low(candidate.provider));
  if (fit) return result(fit);
  if (!low(agent.provider)) return result(null);
  // 3. Quota rescue: the cheapest entry with quota, even one reserved to other agents.
  let entry = list.find((candidate) => !low(candidate.provider)) ?? null;
  // 4. Every provider is low: the cheapest entry of the least used one.
  if (!entry) {
    const providers = [...new Set(list.map((candidate) => candidate.provider).filter((provider) => typeof provider === "string"))];
    const least = providers.sort((a, b) => (usage[a] ?? 0) - (usage[b] ?? 0))[0];
    entry = list.find((candidate) => candidate.provider === least && serves(candidate)) ?? list.find((candidate) => candidate.provider === least) ?? null;
  }
  if (!entry) return { entry: null, ...own, source: "agent" };
  return { entry, model: entry.model, effort: entry.effort, source: "quota", quota };
}

/**
 * The run settings part of the routing comment, or null when the model is unknown.
 * @param {RunSettingsChoice} choice
 */
export function runSettingsLabel(choice) {
  if (!choice.model) return null;
  const head = choice.effort ? `${choice.model} · ${choice.effort}` : choice.model;
  if (choice.source === "agent") return `${head} (agent's model)`;
  if (choice.source === "pinned") return `${head} (agent's fixed model)`;
  if (choice.source === "quota" && choice.quota) return `${head} (${choice.quota.provider} quota at ${Math.round(choice.quota.usedPercent)} %)`;
  return head;
}

/**
 * The providers whose quota a routing needs: the allowlist's and the agents'.
 * @param {AllowlistEntry[]} allowlist
 * @param {Agent[]} agents
 */
export function providersInPlay(allowlist, agents) {
  const all = [...allowlist.map((entry) => entry.provider), ...agents.map((agent) => agent.provider)];
  const named = all.filter(/** @returns {provider is string} */ (provider) => typeof provider === "string" && provider.length > 0);
  return [...new Set(named)].sort();
}
