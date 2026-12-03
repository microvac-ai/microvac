import type { PluginCardInteraction } from "@paperclipai/shared";
import { PluginCard } from "../ui-module/cards";

/**
 * Where the upstream cards draw a plugin card (ADR 0015): the Microvac UI
 * frame, whose body comes from the card body registry.
 */
export function PluginCardBody({ interaction }: { interaction: PluginCardInteraction }) {
  return <PluginCard interaction={interaction} />;
}

/** One-line summary of a plugin card for thread rows and receipts. */
export function pluginCardSummary(interaction: PluginCardInteraction): string {
  const title = interaction.title ?? "Card";
  if (interaction.status === "answered") {
    const answer = interaction.result?.summaryMarkdown?.split("\n")[0]?.trim();
    return answer ? `${title}: ${answer}` : title;
  }
  if (interaction.status !== "pending") return `${title} (${interaction.status.replaceAll("_", " ")})`;
  return title;
}
