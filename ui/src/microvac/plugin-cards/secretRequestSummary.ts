import type { SecretRequestInteraction } from "@paperclipai/shared";
import { t } from "@/i18n";

/**
 * Host-side summary text for a `request_secret` interaction (ADR 0019),
 * mirroring `pluginCardSummary` (ADR 0015): notification feeds and thread
 * rows (`issue-thread-interactions.ts`, `CoordinatorInteractionReceipt.tsx`)
 * need a one-line result even when the secret-requests plugin that draws the
 * interactive card is off, so this stays host-owned and reads the host's own
 * translations, not the plugin's.
 *
 * The plugin's own card body (`packages/microvac-secret-requests`) keeps an
 * independent copy for the text it shows inline while answering, using its
 * own namespaced messages (MON-1853): the two intentionally do not share
 * code, since the plugin cannot import host-only modules.
 */
export function secretRequestOutcome(interaction: SecretRequestInteraction): string {
  const outcome = interaction.result?.outcome;
  if (outcome === "set") return t("microvac.secretRequest.outcome.set");
  if (outcome === "unlocked") return t("microvac.secretRequest.outcome.unlocked");
  if (outcome === "refused") {
    return interaction.result?.reason
      ? t("microvac.secretRequest.outcome.refusedWithReason", { reason: interaction.result.reason })
      : t("microvac.secretRequest.outcome.refused");
  }
  if (interaction.status === "expired" || outcome === "expired") return t("microvac.secretRequest.outcome.expired");
  if (interaction.status === "pending") return t("microvac.secretRequest.outcome.pending");
  return interaction.status.replaceAll("_", " ");
}

/** One-line summary for thread rows and receipts. */
export function secretRequestSummary(interaction: SecretRequestInteraction): string {
  const title = interaction.title ?? t("microvac.secretRequest.title", { name: interaction.payload.name });
  return interaction.status === "pending" ? title : `${title} · ${secretRequestOutcome(interaction)}`;
}
