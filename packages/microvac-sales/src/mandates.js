// @ts-check
/**
 * Campaign mandates (ADR 0027 decision 3): a sales agent works on a product
 * only under a mandate a human validated once: target, offer, allowed
 * channels, tone, weekly volume per channel, budget. Life cycle:
 *
 *     draft ──submit──▶ pending_validation ──accepted──▶ active ──end──▶ ended
 *                              └──────rejected / withdrawn──▶ rejected
 *
 * A mandate with `calibration` asks a verdict card for each of its first
 * contents (guard.js). Pure: the server stores mandates and creates the cards.
 */

import { CALIBRATION_SIZE } from "./guard.js";

/** @typedef {"draft" | "pending_validation" | "active" | "rejected" | "ended"} MandateStatus */
/** @typedef {import("./guard.js").Verdict} Verdict */
/**
 * @typedef {{
 *   id: string, productId: string, target: string, offer: string, tone: string,
 *   channels: string[], maxPerWeek: Record<string, number>, budgetEur: number,
 *   calibration: boolean, status: MandateStatus,
 *   issueId: string | null, validationInteractionId: string | null,
 *   verdicts: Verdict[],
 *   createdAt: string, activatedAt: string | null, endedAt: string | null,
 * }} Mandate
 */

/**
 * A confirmation card is accepted when its status or its result says so;
 * any other settled state (rejected, cancelled, expired…) refuses.
 * @param {{ status: string, outcome: string | null }} card
 */
function accepted(card) {
  return card.status === "accepted" || card.outcome === "accepted";
}

/**
 * Calibration applies to the first campaign of a product: on by default
 * when no mandate of the product was ever activated.
 * @param {Mandate[]} mandates
 * @param {string} productId
 */
export function firstCampaign(mandates, productId) {
  return !mandates.some((mandate) => mandate.productId === productId && mandate.activatedAt);
}

/**
 * The markdown of the validation card: everything the human validates once.
 * @param {Mandate} mandate
 * @param {{ name: string, pageUrl: string }} product
 */
export function validationDetails(mandate, product) {
  const volume = mandate.channels.map((channel) => `${channel}: ${mandate.maxPerWeek[channel] ?? 0}/week`).join(", ");
  return [
    `**Product:** ${product.name} (${product.pageUrl})`,
    `**Target:** ${mandate.target}`,
    `**Offer:** ${mandate.offer}`,
    `**Channels and maximum volume:** ${volume}`,
    `**Tone:** ${mandate.tone}`,
    `**Budget:** ${mandate.budgetEur} €`,
    `**Calibration:** ${mandate.calibration ? `yes, a verdict on each of the first ${CALIBRATION_SIZE} contents` : "no"}`,
    "",
    "Accepting activates the mandate: the sales agent may then publish within these limits, and the publication tool refuses anything outside them.",
  ].join("\n");
}

/**
 * The mandate after its validation card settled, or unchanged while it is pending.
 * @param {Mandate} mandate
 * @param {{ status: string, outcome: string | null }} card
 * @param {Date} now
 * @returns {Mandate}
 */
export function settleValidation(mandate, card, now) {
  if (mandate.status !== "pending_validation" || card.status === "pending") return mandate;
  if (accepted(card)) return { ...mandate, status: "active", activatedAt: now.toISOString() };
  return { ...mandate, status: "rejected" };
}

/**
 * The verdict after its card settled.
 * @param {Verdict} verdict
 * @param {{ status: string, outcome: string | null }} card
 * @returns {Verdict}
 */
export function settleVerdict(verdict, card) {
  if (verdict.status !== "pending" || card.status === "pending") return verdict;
  return { ...verdict, status: accepted(card) ? "approved" : "rejected" };
}

/**
 * A stable fingerprint of a content: a verdict holds for this exact text and media.
 * @param {{ text: string, title?: string | null, videoAssetId?: string | null }} content
 */
export function contentHash(content) {
  const source = JSON.stringify([content.text, content.title ?? null, content.videoAssetId ?? null]);
  // FNV-1a, 32 bits: enough to notice an edit, not a security boundary.
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
