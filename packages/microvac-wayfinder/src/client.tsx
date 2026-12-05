/**
 * Client face of the `wayfinder` plugin (`docs/microvac/task-modes.md`): the
 * Map tab of Wayfinder tasks, in the task page's mode tab slot
 * (`microvac.task-mode-tab`). The build checks the Microvac UI range
 * (`microvac.ui` in `package.json`).
 */
import { MapTab, type MapTabContext } from "./map.js";

export const name = "@microvac/plugin-wayfinder";
export const inject = ["slots"];

/** `MICROVAC_TASK_MODE_TAB_SLOT` in `@paperclipai/shared`. */
export const TASK_MODE_TAB_SLOT = "microvac.task-mode-tab";

/** The mode whose tasks get the Map. */
export const MAP_MODE = "wayfinder.map";

/** Owner props the renderer spreads on the occupant (`MicrovacSlotHost` context). */
interface SlotOwner {
  context?: Partial<MapTabContext>;
}

interface WayfinderClientContext {
  slots: {
    register(options: { name: string; id: string }, component: (props: SlotOwner) => unknown): () => void;
  };
  effect(start: () => () => void, label?: string): unknown;
}

/** Renders the Map on Wayfinder tasks only. */
export function MapOccupant(props: SlotOwner) {
  const context = props.context;
  if (context?.workMode !== MAP_MODE || !context.companyId || !context.issueId) return null;
  return <MapTab context={context as MapTabContext} />;
}

/** The slot is a list: each occupant needs its own id. */
export function apply(ctx: WayfinderClientContext) {
  ctx.effect(() => ctx.slots.register({ name: TASK_MODE_TAB_SLOT, id: name }, MapOccupant), "wayfinder: Map tab");
}
