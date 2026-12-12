/**
 * Client face of the `blocked` plugin (`docs/microvac/decisions.md`): the
 * Blocked page, its count and its sidebar entry (under Decisions), given to
 * the `blocked` page slot, and a `blocked` bottom bar entry the instance
 * layout can list (not in the default layout). The host face's
 * volatile `reportToAgentId` arrives synced in `config`. The build checks the
 * Microvac UI range (`microvac.ui` in `package.json`).
 */
import { icons } from "@microvac/ui";
import { t } from "./i18n.js";
import { createBlockedPage, type ReportTarget } from "./page.js";
import { useBlockedCount } from "./useBlockedTasks.js";

export const name = "@microvac/plugin-blocked";
export const inject = ["pages", "bottomBar"];

interface BlockedContext {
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
  bottomBar: {
    provide(entry: { id: string; label: string | (() => string); icon: unknown; to: string; slot?: string }): () => void;
  };
}

export function apply(ctx: BlockedContext, config: { reportToAgentId?: ReportTarget } = {}) {
  ctx.pages.provide("blocked", {
    id: name,
    component: createBlockedPage(config.reportToAgentId),
    useCount: useBlockedCount,
    navigation: { label: () => t("nav.blocked"), icon: icons.OctagonAlert, to: "/blocked" },
  });
  ctx.bottomBar.provide({ id: "blocked", label: () => t("nav.blocked"), icon: icons.OctagonAlert, to: "/blocked", slot: "blocked" });
}
