import { useSyncExternalStore } from "react";

/**
 * The « All companies » mode (ADR 0026).
 *
 * Board URLs start with a company prefix (`/MON/issues`). The mode lives under
 * one reserved prefix, `/ALL-COMPANIES/...`: a company prefix holds letters
 * only, so the hyphen keeps the token from ever naming a real company, and the
 * upstream router, links and prefix helpers carry it like any other prefix.
 */
export const ALL_COMPANIES_PREFIX = "ALL-COMPANIES";

/** Remembers the selection across visits, « All companies » included. */
export const ALL_COMPANIES_STORAGE_KEY = "microvac.allCompaniesMode";

export type AllCompaniesRouteKind = "dashboard" | "home" | "inbox" | "issues" | "decisions" | "blocked" | "goals" | "item" | "pick-company";

export function isAllCompaniesPrefix(prefix: string | null | undefined): boolean {
  return typeof prefix === "string" && prefix.trim().toUpperCase() === ALL_COMPANIES_PREFIX;
}

/** `/issues` → `/ALL-COMPANIES/issues`; an empty path opens the dashboard. */
export function allCompaniesPath(path: string): string {
  const rest = path.replace(/^\/+/, "");
  return `/${ALL_COMPANIES_PREFIX}/${rest || "dashboard"}`;
}

/** The board segments after the prefix: `/MON/issues/MON-1` → `["issues", "MON-1"]`. */
export function companyPathSegments(pathname: string): string[] {
  return pathname.split("/").filter(Boolean).slice(1);
}

const TASK_ROOTS = new Set(["issues", "tasks"]);

/** Which page renders a path under the All companies token. */
export function classifyAllCompaniesRoute(segments: string[]): AllCompaniesRouteKind {
  const [root, ...rest] = segments.map((segment) => segment.toLowerCase());
  if (!root || (root === "dashboard" && rest.length === 0)) return "dashboard";
  if (root === "home" && rest.length === 0) return "home";
  if (root === "inbox") return "inbox";
  if (rest.length > 0 && (TASK_ROOTS.has(root) || root === "goals")) return "item";
  if (TASK_ROOTS.has(root)) return "issues";
  if (root === "decisions" && rest.length === 0) return "decisions";
  if (root === "blocked" && rest.length === 0) return "blocked";
  if (root === "goals") return "goals";
  return "pick-company";
}

export type CompanyRouteInAllMode = { redirectTo: string } | { leaveMode: true } | { item: true };

/**
 * A company URL while the mode is on. An item page (a task, a goal, an agent)
 * stays on its company: the selector keeps « All companies ». A section page
 * reached in the app (a sidebar link from an item page) goes back under the
 * token. A section page opened directly (a bookmark, a typed URL) is a
 * deliberate company choice and leaves the mode.
 */
export function resolveCompanyRouteInAllMode(segments: string[], search: string, options: { coldLoad: boolean }): CompanyRouteInAllMode {
  const isSection = segments.length <= 1 || segments[0]?.toLowerCase() === "inbox";
  if (!isSection) return { item: true };
  if (options.coldLoad) return { leaveMode: true };
  return { redirectTo: `${allCompaniesPath(segments.join("/"))}${search}` };
}

const MIXED_PAGES = new Set<AllCompaniesRouteKind>(["dashboard", "home", "inbox", "issues", "decisions", "blocked", "goals"]);

/**
 * Where « All companies » in the menu leads from the current page: the same
 * section when it has a mixed page, the dashboard otherwise.
 */
export function allCompaniesTargetFor(pathname: string): string {
  const segments = companyPathSegments(pathname);
  const root = segments[0] ?? "";
  const kind = classifyAllCompaniesRoute([root]);
  if (!MIXED_PAGES.has(kind)) return allCompaniesPath("dashboard");
  return allCompaniesPath(kind === "inbox" ? segments.join("/") : root);
}

/** Where picking a company in the menu leads from an All companies page, or `null` off the token. */
export function companyTargetFromAll(pathname: string, search: string, issuePrefix: string): string | null {
  const first = pathname.split("/").filter(Boolean)[0];
  if (!isAllCompaniesPrefix(first)) return null;
  const rest = companyPathSegments(pathname).join("/") || "dashboard";
  return `/${issuePrefix}/${rest}${search}`;
}

function storage(): Storage | null {
  try {
    return typeof globalThis.localStorage === "undefined" ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();

export function readAllCompaniesMode(): boolean {
  try {
    return storage()?.getItem(ALL_COMPANIES_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeAllCompaniesMode(on: boolean): void {
  try {
    const store = storage();
    if (on) store?.setItem(ALL_COMPANIES_STORAGE_KEY, "1");
    else store?.removeItem(ALL_COMPANIES_STORAGE_KEY);
  } catch {
    // Private mode or a full quota: the mode just is not remembered.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether the selector shows « All companies ». */
export function useAllCompaniesMode(): boolean {
  return useSyncExternalStore(subscribe, readAllCompaniesMode, () => false);
}
