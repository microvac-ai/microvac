import type { ComponentType } from "react";
import { HOME_DASHBOARD_GROUP_BY_VALUES, type HomeDashboardGroupBy, type HomeDashboardSince } from "@paperclipai/shared";
import type { HomeDashboardRow } from "@paperclipai/shared";

/**
 * MON-1827: the home page's display preferences (sort order, hide-inactive,
 * favorites-first), applied client-side to an already-fetched dashboard
 * block's rows. These never trigger a refetch — only `groupBy`/`since`
 * (preferences.ts) change the server query.
 */
export const HOME_DISPLAY_SORT_VALUES = ["activity", "name"] as const;
export type HomeDisplaySort = (typeof HOME_DISPLAY_SORT_VALUES)[number];

export interface HomeDisplayPrefs {
  sortBy: HomeDisplaySort;
  hideInactive: boolean;
  favoritesFirst: boolean;
}

export const DEFAULT_HOME_DISPLAY_PREFS: HomeDisplayPrefs = {
  sortBy: "activity",
  hideInactive: false,
  favoritesFirst: true,
};

/**
 * Filters out rows with no recorded activity (when `hideInactive` is set),
 * then sorts: favorited rows first (when `favoritesFirst`), then by the
 * chosen `sortBy` (most recent activity first, or alphabetical), with name
 * as the final tiebreaker.
 */
export function applyHomeDisplayPrefs<Row extends HomeDashboardRow>(
  rows: readonly Row[],
  prefs: HomeDisplayPrefs,
  starredIds: ReadonlySet<string>,
): Row[] {
  const visible = prefs.hideInactive ? rows.filter((row) => row.lastActivityAt != null) : rows.slice();
  return visible.sort((a, b) => {
    if (prefs.favoritesFirst) {
      const aStarred = starredIds.has(a.id);
      const bStarred = starredIds.has(b.id);
      if (aStarred !== bStarred) return aStarred ? -1 : 1;
    }
    if (prefs.sortBy === "activity") {
      const aTime = a.lastActivityAt ? Date.parse(a.lastActivityAt) : -Infinity;
      const bTime = b.lastActivityAt ? Date.parse(b.lastActivityAt) : -Infinity;
      if (aTime !== bTime) return bTime - aTime;
    }
    return a.name.localeCompare(b.name);
  });
}

/** ADR 0047: "subject" is the default grouping; the plugin that owns subjects draws it. */
export const HOME_GROUP_BY_VALUES = ["subject", ...HOME_DASHBOARD_GROUP_BY_VALUES] as const;
export type HomeGroupBy = (typeof HOME_GROUP_BY_VALUES)[number];

export type HomeSubjectsView = ComponentType<{ companyId: string; companyPrefix: string; since?: string; period: HomeDashboardSince; blockedTasks?: number }>;

/** The groupings a page offers, the one it shows, and the one it asks the home aggregation for. */
export function resolveHomeGrouping(chosen: HomeGroupBy, SubjectsView: HomeSubjectsView | undefined) {
  const table: HomeDashboardGroupBy = chosen === "subject" ? "project" : chosen;
  return SubjectsView ? { values: HOME_GROUP_BY_VALUES, shown: chosen, table } : { values: HOME_DASHBOARD_GROUP_BY_VALUES, shown: table, table };
}
