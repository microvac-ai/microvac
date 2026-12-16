import type { HomeDashboardGroupBy, HomeDashboardSince } from "@paperclipai/shared";
import { HOME_DASHBOARD_GROUP_BY_VALUES, HOME_DASHBOARD_SINCE_VALUES } from "@paperclipai/shared";
import type { HomeDisplayPrefs } from "./displayPrefs";
import { DEFAULT_HOME_DISPLAY_PREFS, HOME_DISPLAY_SORT_VALUES } from "./displayPrefs";

/**
 * MON-1636: the home page's Grouping and Period selectors, persisted per
 * person in this browser (same pattern as the All-companies Decisions
 * grouping, `ui/src/microvac/all-companies/pages.tsx`). No server round-trip:
 * a stale preference after a browser profile change just resets to default.
 */
const GROUP_BY_STORAGE_KEY = "microvac.home.groupBy";
const SINCE_STORAGE_KEY = "microvac.home.since";

const DEFAULT_GROUP_BY: HomeDashboardGroupBy = "project";
const DEFAULT_SINCE: HomeDashboardSince = "last_visit";

function readStorage(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Private mode or a full quota: the preference just is not remembered.
  }
}

export function loadHomeGroupBy(): HomeDashboardGroupBy {
  const stored = readStorage(GROUP_BY_STORAGE_KEY);
  return (HOME_DASHBOARD_GROUP_BY_VALUES as readonly string[]).includes(stored ?? "")
    ? (stored as HomeDashboardGroupBy)
    : DEFAULT_GROUP_BY;
}

export function saveHomeGroupBy(value: HomeDashboardGroupBy): void {
  writeStorage(GROUP_BY_STORAGE_KEY, value);
}

export function loadHomeSince(): HomeDashboardSince {
  const stored = readStorage(SINCE_STORAGE_KEY);
  return (HOME_DASHBOARD_SINCE_VALUES as readonly string[]).includes(stored ?? "")
    ? (stored as HomeDashboardSince)
    : DEFAULT_SINCE;
}

export function saveHomeSince(value: HomeDashboardSince): void {
  writeStorage(SINCE_STORAGE_KEY, value);
}

/**
 * MON-1827: sort/hide-inactive/favorites-first, persisted as one JSON blob
 * since they always change together from the display filter popover.
 */
const DISPLAY_PREFS_STORAGE_KEY = "microvac.home.displayPrefs";

export function loadHomeDisplayPrefs(): HomeDisplayPrefs {
  const stored = readStorage(DISPLAY_PREFS_STORAGE_KEY);
  if (!stored) return DEFAULT_HOME_DISPLAY_PREFS;
  try {
    const parsed = JSON.parse(stored) as Partial<HomeDisplayPrefs> | null;
    return {
      sortBy: (HOME_DISPLAY_SORT_VALUES as readonly string[]).includes(parsed?.sortBy ?? "")
        ? (parsed!.sortBy as HomeDisplayPrefs["sortBy"])
        : DEFAULT_HOME_DISPLAY_PREFS.sortBy,
      hideInactive: typeof parsed?.hideInactive === "boolean" ? parsed.hideInactive : DEFAULT_HOME_DISPLAY_PREFS.hideInactive,
      favoritesFirst: typeof parsed?.favoritesFirst === "boolean" ? parsed.favoritesFirst : DEFAULT_HOME_DISPLAY_PREFS.favoritesFirst,
    };
  } catch {
    return DEFAULT_HOME_DISPLAY_PREFS;
  }
}

export function saveHomeDisplayPrefs(prefs: HomeDisplayPrefs): void {
  writeStorage(DISPLAY_PREFS_STORAGE_KEY, JSON.stringify(prefs));
}
