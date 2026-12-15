/**
 * Client face of the `floorplan` plugin (MON-1763): the Floorplan page and
 * its sidebar entry, given to the `floorplan` page slot.
 */
import { t } from "./i18n.js";
import { FloorplanIcon } from "./icon.js";
import { FloorplanPage } from "./page.js";

export const name = "@microvac/plugin-floorplan";
export const inject = ["pages"];

interface FloorplanContext {
  pages: {
    provide(
      slot: string,
      occupant: { id: string; component: unknown; navigation?: { label: string | (() => string); icon: unknown; to: string } },
    ): () => void;
  };
}

export function apply(ctx: FloorplanContext) {
  ctx.pages.provide("floorplan", {
    id: name,
    component: FloorplanPage,
    navigation: { label: () => t("nav.floorplan"), icon: FloorplanIcon, to: "/floorplan" },
  });
}
