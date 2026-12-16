/**
 * Client face of the `home-overview` plugin (MON-1843, ADR 0040): the macro
 * overview home page, wrapped untouched (ADR 0009), and the same page's All
 * companies block (`home` slot, ADR 0026). Enabled by default; its page
 * slot's fallback (`App.tsx`, `MicrovacCompanyOutlet.tsx`) is the classic
 * Dashboard, so `/home` and `/ALL-COMPANIES/home` stay reachable while the
 * plugin is off.
 */
import { upstream } from "@microvac/ui";

export const name = "@microvac/plugin-home-overview";
export const inject = ["pages"];

interface PagesContext {
  pages: {
    provide(slot: string, occupant: { id: string; component: unknown }): () => void;
  };
}

export function apply(ctx: PagesContext) {
  ctx.pages.provide("home", { id: name, component: upstream.HomePage });
  ctx.pages.provide("home-all-companies", { id: name, component: upstream.AllCompaniesHomePage });
}
