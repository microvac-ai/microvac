/**
 * Client face of the `dashboard-classic` plugin (MON-1634): the classic
 * Dashboard page, wrapped untouched (ADR 0009), with its own sidebar entry.
 * Disabled by default; its page slot's fallback (`App.tsx`) is the same
 * Dashboard page, so `/dashboard` stays reachable while the plugin is off.
 */
import { icons, upstream } from "@microvac/ui";
import { t } from "./i18n.js";

export const name = "@microvac/plugin-dashboard-classic";
export const inject = ["pages"];

interface PagesContext {
  pages: {
    provide(
      slot: string,
      occupant: { id: string; component: unknown; navigation?: { label: string | (() => string); icon: unknown; to: string } },
    ): () => void;
  };
}

export function apply(ctx: PagesContext) {
  ctx.pages.provide("dashboard", {
    id: name,
    component: upstream.Dashboard,
    navigation: { label: () => t("nav.dashboard"), icon: icons.LayoutDashboard, to: "/dashboard" },
  });
}
