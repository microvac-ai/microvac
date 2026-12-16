/**
 * Client face of the `watch-plan-templates` plugin (MON-1817, ADR 0037
 * "Templates"): the per-company settings panel under the plugin's entry in
 * Settings › Plugins (`microvac.plugin-settings` slot), with a project
 * selector inside since templates are scoped per project. The build checks
 * the Microvac UI range (`microvac.ui` in `package.json`).
 */
import { WatchPlanTemplatesPanel } from "./settings-panel.js";

export const name = "@microvac/plugin-watch-plan-templates";
export const inject = ["slots"];

/** `MICROVAC_PLUGIN_SETTINGS_SLOT` in `@paperclipai/shared`. */
export const PLUGIN_SETTINGS_SLOT = "microvac.plugin-settings";

/** Owner props the renderer spreads on the occupant (`MicrovacSlotHost` context). */
interface SlotOwner {
  context?: { pluginName?: string };
}

interface WatchPlanTemplatesContext {
  slots: {
    register(options: { name: string; id: string }, component: (props: never) => unknown): () => void;
  };
  effect(start: () => () => void, label?: string): unknown;
}

/** Renders the panel only under this plugin's own entry. */
export function SettingsOccupant(props: SlotOwner) {
  return props.context?.pluginName === name ? <WatchPlanTemplatesPanel /> : null;
}

/** A list slot: the registration needs its own id. */
export function apply(ctx: WatchPlanTemplatesContext) {
  ctx.effect(() => ctx.slots.register({ name: PLUGIN_SETTINGS_SLOT, id: name }, SettingsOccupant), "watch-plan-templates: settings panel");
}
