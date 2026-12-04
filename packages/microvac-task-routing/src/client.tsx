/**
 * Client face of the `task-routing` plugin (`docs/microvac/task-routing.md`):
 * the per-company settings panel under the plugin's entry in
 * Settings › Plugins (`microvac.plugin-settings` slot). The build checks the
 * Microvac UI range (`microvac.ui` in `package.json`).
 */
import { TaskRoutingSettingsPanel } from "./settings-panel.js";

export const name = "@microvac/plugin-task-routing";
export const inject = ["slots"];

/** `MICROVAC_PLUGIN_SETTINGS_SLOT` in `@paperclipai/shared`. */
export const PLUGIN_SETTINGS_SLOT = "microvac.plugin-settings";

/** Owner props the renderer spreads on the occupant (`MicrovacSlotHost` context). */
interface SlotOwner {
  context?: { pluginName?: string };
}

interface TaskRoutingContext {
  slots: {
    register(options: { name: string; id: string }, component: (props: SlotOwner) => unknown): () => void;
  };
  effect(start: () => () => void, label?: string): unknown;
}

/** Renders the panel only under this plugin's own entry. */
export function SettingsOccupant(props: SlotOwner) {
  return props.context?.pluginName === name ? <TaskRoutingSettingsPanel /> : null;
}

/** The settings slot is a list: each occupant needs its own id. */
export function apply(ctx: TaskRoutingContext) {
  ctx.effect(() => ctx.slots.register({ name: PLUGIN_SETTINGS_SLOT, id: name }, SettingsOccupant), "task-routing: settings panel");
}
