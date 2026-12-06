/**
 * Client face of the `sales` plugin (Microvac ADR 0022): the Sales page and
 * its sidebar entry, given to the `sales` page slot. The build checks the
 * Microvac UI range (`microvac.ui` in `package.json`).
 */
import { t } from "./i18n.js";
import { SalesIcon } from "./icon.js";
import { SalesPage } from "./page.js";

export const name = "@microvac/plugin-sales";
export const inject = ["pages"];

interface SalesContext {
  pages: {
    provide(
      slot: string,
      occupant: { id: string; component: unknown; navigation?: { label: string | (() => string); icon: unknown; to: string } },
    ): () => void;
  };
}

export function apply(ctx: SalesContext) {
  ctx.pages.provide("sales", {
    id: name,
    component: SalesPage,
    navigation: { label: () => t("nav.sales"), icon: SalesIcon, to: "/sales" },
  });
}
