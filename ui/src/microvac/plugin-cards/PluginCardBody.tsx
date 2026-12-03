import type { PluginCardInteraction } from "@paperclipai/shared";

/**
 * Where the host draws a plugin card (ADR 0015). The card's plugin draws its
 * body; without it, the card shows only its title and says the plugin is
 * disabled — there is no fallback rendering.
 */
export function PluginCardBody({ interaction }: { interaction: PluginCardInteraction }) {
  return (
    <div className="grid gap-1" data-plugin-card={interaction.payload.plugin}>
      <p className="text-sm font-medium text-foreground">{interaction.title ?? "Card"}</p>
      <p className="text-sm text-muted-foreground">Plugin {interaction.payload.plugin} disabled</p>
    </div>
  );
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
