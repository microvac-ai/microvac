// @ts-check
/**
 * The mandate guard (ADR 0027 decision 4, Microvac ADR 0022): the publication
 * tool asks it before every post. It reads the campaign mandate and the
 * publication journal and refuses, with a reason an agent can read, a
 * mandate that is not active, a channel outside the mandate, a weekly volume
 * reached, an exhausted quota, or a calibration content without an approved
 * verdict. Pure: no clock, no I/O.
 */

/** Channels the publication tool can post to. */
export const PUBLICATION_CHANNELS = /** @type {const} */ (["bluesky", "youtube"]);

/** Contents of a calibrated campaign that need a verdict before publication. */
export const CALIBRATION_SIZE = 5;

/** Length of the volume window: the last 7 days, rolling. */
export const WEEK_MS = 7 * 86_400_000;

/**
 * @typedef {{ contentId: string, contentHash: string, status: "pending" | "approved" | "rejected", interactionId: string | null }} Verdict
 * @typedef {{
 *   id: string,
 *   status: string,
 *   channels: string[],
 *   maxPerWeek: Record<string, number>,
 *   calibration: boolean,
 *   verdicts: Verdict[],
 * }} GuardMandate
 * @typedef {{ mandateId: string, channel: string, contentId: string, publishedAt: string }} JournalEntry
 * @typedef {{ allowed: true, calibrated: boolean } | { allowed: false, code: string, reason: string }} GuardVerdict
 */

/** @param {string} code @param {string} reason @returns {GuardVerdict} */
function refuse(code, reason) {
  return { allowed: false, code, reason };
}

/**
 * Published contents of a mandate that count towards its calibration batch.
 * @param {JournalEntry[]} publications
 * @param {string} mandateId
 */
export function publishedCount(publications, mandateId) {
  return publications.filter((entry) => entry.mandateId === mandateId).length;
}

/**
 * @param {{
 *   mandate: GuardMandate | null | undefined,
 *   channel: string,
 *   contentId: string,
 *   contentHash: string,
 *   publications: JournalEntry[],
 *   now: Date,
 *   quotaRefusal?: string | null,
 * }} input
 * @returns {GuardVerdict}
 */
export function checkPublication({ mandate, channel, contentId, contentHash, publications, now, quotaRefusal }) {
  if (!mandate) return refuse("no_active_mandate", "No campaign mandate with this id: publish only under an active mandate.");
  if (mandate.status !== "active") {
    return refuse("no_active_mandate", `Mandate ${mandate.id} is not active (${mandate.status}): nothing can be published under it.`);
  }
  const known = /** @type {readonly string[]} */ (PUBLICATION_CHANNELS);
  if (!known.includes(channel) || !mandate.channels.includes(channel)) {
    return refuse("channel_not_allowed", `Channel "${channel}" is not allowed by this mandate. Allowed: ${mandate.channels.join(", ") || "none"}.`);
  }
  const own = publications.filter((entry) => entry.mandateId === mandate.id && entry.channel === channel);
  if (own.some((entry) => entry.contentId === contentId)) {
    return refuse("already_published", `Content "${contentId}" is already published on ${channel} under this mandate.`);
  }
  const max = mandate.maxPerWeek[channel] ?? 0;
  const since = now.getTime() - WEEK_MS;
  const recent = own.filter((entry) => Date.parse(entry.publishedAt) > since).length;
  if (recent >= max) {
    return refuse("weekly_volume_exceeded", `Weekly volume reached on ${channel}: ${recent}/${max} in the last 7 days.`);
  }
  if (quotaRefusal) return refuse("quota_exceeded", quotaRefusal);
  if (!mandate.calibration || publishedCount(publications, mandate.id) >= CALIBRATION_SIZE) {
    return { allowed: true, calibrated: false };
  }
  const verdict = mandate.verdicts.find((entry) => entry.contentId === contentId && entry.contentHash === contentHash);
  if (!verdict) {
    return refuse("calibration_verdict_required", `Calibration: this content needs a human verdict before publication (first ${CALIBRATION_SIZE} contents).`);
  }
  if (verdict.status === "pending") return refuse("calibration_pending", "Calibration: the verdict on this content is still pending.");
  if (verdict.status === "rejected") return refuse("calibration_rejected", "Calibration: this content was rejected; do not publish it.");
  return { allowed: true, calibrated: true };
}
