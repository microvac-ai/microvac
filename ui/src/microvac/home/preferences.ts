import type { HomeDashboardGroupBy, HomeDashboardSince } from "@paperclipai/shared";
import { HOME_DASHBOARD_GROUP_BY_VALUES, HOME_DASHBOARD_SINCE_VALUES } from "@paperclipai/shared";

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
