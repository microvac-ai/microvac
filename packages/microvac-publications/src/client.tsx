/**
 * Client face of the `publications` plugin (MON-1835): the Publications
 * page, wrapped untouched (ADR 0009/0010), with its own sidebar entry.
 * Disabled by default; its page slot's fallback (`App.tsx`) redirects to
 * Decisions, so `/publications` is absent while the plugin is off.
 */
import { icons, upstream } from "@microvac/ui";
import { t } from "./i18n.js";
import { usePlanningCount } from "./usePlanningCount.js";

export const name = "@microvac/plugin-publications";
export const inject = ["pages"];

interface PagesContext {
  pages: {
    provide(
      slot: string,
      occupant: {
        id: string;
        component: unknown;
        useCount?: (context: { companyId: string | null; allCompanies?: boolean }) => number | undefined;
        navigation?: { label: string | (() => string); icon: unknown; to: string };
      },
    ): () => void;
  };
}

export function apply(ctx: PagesContext) {
  ctx.pages.provide("publications", {
    id: name,
    component: upstream.Publications,
    navigation: { label: () => t("nav.publications"), icon: icons.FileText, to: "/publications" },
  });
  // MON-2118 (slice A of MON-2100, tranche 3/3): Planification is a separate
  // page from Publications, same plugin (no new plugin: it is the same
  // publications data, a different board view of it). The menu badge
  // (MON-2211, slice B.2) counts advance requests plus content awaiting a
  // date, matching the page's own banner and "En attente d'une date" section.
  ctx.pages.provide("planning", {
    id: name,
    component: upstream.Planning,
    navigation: { label: () => t("nav.planning"), icon: icons.Calendar, to: "/planning" },
    useCount: usePlanningCount,
  });
}
