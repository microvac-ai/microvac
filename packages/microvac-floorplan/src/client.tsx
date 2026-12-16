/**
 * Client face of the `floorplan` plugin (MON-1763): the Floorplan page and
 * its sidebar entry, given to the `floorplan` page slot (the report list,
 * and one map full screen, MON-1803), and the project page's latest map
 * shortcut (`paperclip.toolbarButton` kernel slot, MON-1803).
 */
import { t } from "./i18n.js";
import { FloorplanIcon } from "./icon.js";
import { FloorplanPage } from "./page.js";
import { ProjectShortcut } from "./project-shortcut.js";

export const name = "@microvac/plugin-floorplan";
export const inject = ["pages", "slots"];

/** `paperclipSlotKey("toolbarButton")` in `ui/src/microvac/kernel/paperclip-slots.tsx`. */
export const TOOLBAR_BUTTON_SLOT = "paperclip.toolbarButton";

interface FloorplanContext {
  pages: {
    provide(
      slot: string,
      occupant: { id: string; component: unknown; navigation?: { label: string | (() => string); icon: unknown; to: string } },
    ): () => void;
  };
  slots: {
    register(options: { name: string; id: string }, component: (props: never) => unknown): () => void;
  };
  effect(start: () => () => void, label?: string): unknown;
}

export function apply(ctx: FloorplanContext) {
  ctx.pages.provide("floorplan", {
    id: name,
    component: FloorplanPage,
    navigation: { label: () => t("nav.floorplan"), icon: FloorplanIcon, to: "/floorplan" },
  });
  ctx.effect(() => ctx.slots.register({ name: TOOLBAR_BUTTON_SLOT, id: name }, ProjectShortcut), "floorplan: project page shortcut");
}
