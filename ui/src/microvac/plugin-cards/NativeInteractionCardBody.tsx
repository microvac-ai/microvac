import type { IssueThreadInteraction } from "@paperclipai/shared";
import { cards } from "../ui-module/cards";

/**
 * Host frame for a first-class interaction kind whose body a plugin supplies
 * (ADR 0019, MON-1853): unlike `PluginCardBody` (the generic `plugin_card`
 * kind, keyed by `payload.plugin`/`payload.type`), this is keyed directly by
 * `interaction.kind`. No fallback text: a kind whose plugin is off draws
 * nothing, so the card disappears cleanly instead of showing a disabled
 * notice.
 */
export function NativeInteractionCardBody({ interaction }: { interaction: IssueThreadInteraction }) {
  const Renderer = cards.useKindRenderer(interaction.kind);
  if (!Renderer) return null;
  return <Renderer interaction={interaction} />;
}
