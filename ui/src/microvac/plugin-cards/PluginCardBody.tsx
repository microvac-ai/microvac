import type { PluginCardInteraction } from "@paperclipai/shared";
import { t } from "@/i18n";
import { PluginCard } from "../ui-module/cards";

/**
 * Where the upstream cards draw a plugin card (ADR 0015): the Microvac UI
 * frame, whose body comes from the card body registry.
 */
export function PluginCardBody({ interaction }: { interaction: PluginCardInteraction }) {
  return <PluginCard interaction={interaction} />;
}

function interactionStatusLabel(status: PluginCardInteraction["status"]): string {
  switch (status) {
    case "expired": return t("microvac.cards.status.expired");
    case "cancelled": return t("microvac.cards.status.cancelled");
    case "rejected": return t("microvac.cards.status.rejected");
    case "accepted": return t("microvac.cards.status.accepted");
    case "failed": return t("microvac.cards.status.failed");
    default: return String(status).replaceAll("_", " ");
  }
}

/** One-line summary of a plugin card for thread rows and receipts. */
export function pluginCardSummary(interaction: PluginCardInteraction): string {
  const title = interaction.title ?? t("microvac.cards.card");
  if (interaction.status === "answered") {
    const answer = interaction.result?.summaryMarkdown?.split("\n")[0]?.trim();
    return answer ? `${title}: ${answer}` : title;
  }
  if (interaction.status !== "pending") return t("microvac.cards.withStatus", { title, status: interactionStatusLabel(interaction.status) });
  return title;
}
