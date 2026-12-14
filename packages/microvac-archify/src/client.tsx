/**
 * Client face of the `archify` plugin (MON-1484): the Archify page and its
 * sidebar entry, given to the `archify` page slot.
 */
import { t } from "./i18n.js";
import { ArchifyIcon } from "./icon.js";
import { ArchifyPage } from "./page.js";

export const name = "@microvac/plugin-archify";
export const inject = ["pages"];

interface ArchifyContext {
  pages: {
    provide(
      slot: string,
      occupant: { id: string; component: unknown; navigation?: { label: string | (() => string); icon: unknown; to: string } },
    ): () => void;
  };
}

export function apply(ctx: ArchifyContext) {
  ctx.pages.provide("archify", {
    id: name,
    component: ArchifyPage,
    navigation: { label: () => t("nav.archify"), icon: ArchifyIcon, to: "/archify" },
  });
}
