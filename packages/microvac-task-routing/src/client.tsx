/**
 * Client face of the `task-routing` plugin (`docs/microvac/task-routing.md`):
 * the per-company settings panel under the plugin's entry in
 * Settings › Plugins (`microvac.plugin-settings` slot), and an agent's
 * reserved projects on its page (`microvac.agent-settings` slot, ADR 0021). The build checks the
 * Microvac UI range (`microvac.ui` in `package.json`).
 */
import { ReservedProjectsPanel } from "./reserved-projects-panel.js";
import { TaskRoutingSettingsPanel } from "./settings-panel.js";

export const name = "@microvac/plugin-task-routing";
export const inject = ["slots"];

/** `MICROVAC_PLUGIN_SETTINGS_SLOT` in `@paperclipai/shared`. */
export const PLUGIN_SETTINGS_SLOT = "microvac.plugin-settings";

/** `MICROVAC_AGENT_SETTINGS_SLOT` in `@paperclipai/shared`. */
export const AGENT_SETTINGS_SLOT = "microvac.agent-settings";

/** Owner props the renderer spreads on the occupant (`MicrovacSlotHost` context). */
interface SlotOwner {
  context?: { pluginName?: string };
}

/** `AgentSettingsContext` in `@paperclipai/shared`. */
interface AgentSlotOwner {
  context?: { companyId?: string; agentId?: string; agentName?: string };
}

interface TaskRoutingContext {
  slots: {
    register(options: { name: string; id: string }, component: (props: never) => unknown): () => void;
  };
  effect(start: () => () => void, label?: string): unknown;
}

/** Renders the panel only under this plugin's own entry. */
export function SettingsOccupant(props: SlotOwner) {
  return props.context?.pluginName === name ? <TaskRoutingSettingsPanel /> : null;
}

/** Renders an agent's reserved projects when the page names the agent. */
export function AgentSettingsOccupant(props: AgentSlotOwner) {
  const context = props.context;
  if (!context?.companyId || !context.agentId) return null;
  return <ReservedProjectsPanel companyId={context.companyId} agentId={context.agentId} agentName={context.agentName ?? ""} />;
}

/** Both slots are lists: each occupant needs its own id. */
export function apply(ctx: TaskRoutingContext) {
  ctx.effect(() => ctx.slots.register({ name: PLUGIN_SETTINGS_SLOT, id: name }, SettingsOccupant), "task-routing: settings panel");
  ctx.effect(
    () => ctx.slots.register({ name: AGENT_SETTINGS_SLOT, id: name }, AgentSettingsOccupant),
    "task-routing: reserved projects panel",
  );
}
