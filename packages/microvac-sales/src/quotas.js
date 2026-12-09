// @ts-check
/**
 * Monthly quotas on the subscriptions the sales work uses (ADR 0027
 * decision 6): ElevenLabs characters for marketing voices and runs of the
 * sales agent. Alert from `alertRatio` of a limit, once per quota and month;
 * the tools refuse beyond. Months are UTC calendar months. Pure.
 */

export const DEFAULT_QUOTAS = Object.freeze({ elevenlabsCharsPerMonth: 30_000, agentRunsPerMonth: 80, alertRatio: 0.8 });

/** @typedef {"elevenlabs" | "agentRuns"} QuotaKey */
/** @typedef {{ month: string, elevenlabsChars: number, alerts: string[] }} Usage */
/** @typedef {{ used: number, limit: number, ratio: number, level: "ok" | "alert" | "exceeded" }} QuotaStatus */

/** @param {Date} now */
export function monthKey(now) {
  return now.toISOString().slice(0, 7);
}

/** @param {Date} now */
export function monthStart(now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * @param {number} used
 * @param {number} limit
 * @param {number} alertRatio
 * @returns {QuotaStatus}
 */
export function quotaStatus(used, limit, alertRatio) {
  if (limit <= 0) return { used, limit, ratio: 0, level: used > 0 ? "exceeded" : "ok" };
  const ratio = used / limit;
  const level = used > limit ? "exceeded" : ratio >= alertRatio ? "alert" : "ok";
  return { used, limit, ratio, level };
}

/**
 * The usage of the current month: a stored usage of another month starts over.
 * @param {Partial<Usage> | undefined} usage
 * @param {Date} now
 * @returns {Usage}
 */
export function rollUsage(usage, now) {
  const month = monthKey(now);
  if (!usage || usage.month !== month) return { month, elevenlabsChars: 0, alerts: [] };
  return { month, elevenlabsChars: usage.elevenlabsChars ?? 0, alerts: [...(usage.alerts ?? [])] };
}

/**
 * Books `characters` of ElevenLabs synthesis, refused when it would go past the limit.
 * @param {Partial<Usage> | undefined} usage
 * @param {number} characters
 * @param {number} limit
 * @param {Date} now
 * @returns {{ ok: true, usage: Usage } | { ok: false, reason: string }}
 */
export function reserveCharacters(usage, characters, limit, now) {
  const current = rollUsage(usage, now);
  if (current.elevenlabsChars + characters > limit) {
    return {
      ok: false,
      reason: `ElevenLabs quota: ${current.elevenlabsChars} + ${characters} characters would exceed ${limit} this month.`,
    };
  }
  return { ok: true, usage: { ...current, elevenlabsChars: current.elevenlabsChars + characters } };
}

/**
 * Why the sales agent may not act any more this month, or null.
 * @param {number} used runs this month, the current one included
 * @param {number} limit
 */
export function runsRefusal(used, limit) {
  return used > limit ? `Agent runs quota reached: ${used}/${limit} this month.` : null;
}

/**
 * Quotas at or past their alert level that were not alerted this month.
 * @param {Usage} usage
 * @param {Record<QuotaKey, QuotaStatus>} statuses
 * @returns {QuotaKey[]}
 */
export function dueAlerts(usage, statuses) {
  return /** @type {QuotaKey[]} */ (["elevenlabs", "agentRuns"]).filter(
    (key) => statuses[key].level !== "ok" && !usage.alerts.includes(key),
  );
}
