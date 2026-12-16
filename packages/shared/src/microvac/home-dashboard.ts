import { z } from "zod";

/**
 * MON-1635: typed contract for the Microvac home aggregation route
 * (`GET /companies/:companyId/home-dashboard`) and its all-companies wrapper
 * (`GET /microvac/all-companies/home-dashboard`, docs/microvac/all-companies.md).
 * See docs/microvac/home-dashboard.md for the full decision record (grill of
 * 2026-12-12, ADR 0026 continuation).
 */

export const HOME_DASHBOARD_GROUP_BY_VALUES = ["project", "agent", "goal"] as const;
export type HomeDashboardGroupBy = (typeof HOME_DASHBOARD_GROUP_BY_VALUES)[number];

export const HOME_DASHBOARD_SINCE_VALUES = ["last_visit", "24h", "7d"] as const;
export type HomeDashboardSince = (typeof HOME_DASHBOARD_SINCE_VALUES)[number];

export const homeDashboardQuerySchema = z.object({
  groupBy: z.enum(HOME_DASHBOARD_GROUP_BY_VALUES).optional(),
  since: z.enum(HOME_DASHBOARD_SINCE_VALUES).optional(),
});
export type HomeDashboardQuery = z.infer<typeof homeDashboardQuerySchema>;

/** PR/release delivery read from the project's workspace GitHub repository. */
export interface HomeDashboardDelivery {
  /** False when the project has no linked GitHub repository: every other field is null. */
  repoAvailable: boolean;
  /** Null when unavailable (no repo) or when the GitHub read failed. */
  mergedPrCount7d: number | null;
  latestRelease: { tag: string; publishedAt: string } | null;
  /** True when a repo exists but GitHub could not be read (outage, rate limit, auth):
   *  the row still renders, its delivery cells show "—" instead of breaking the page. */
  githubUnavailable: boolean;
}

export interface HomeDashboardRow {
  kind: HomeDashboardGroupBy;
  id: string;
  name: string;
  delivery: HomeDashboardDelivery;
  closed7d: number;
  open: number;
  inProgress: number;
  blocked: number;
  lastActivityAt: string | null;
}

export interface HomeDashboardQuotaAlert {
  triggered: boolean;
  provider: string | null;
  usedPercent: number | null;
}

export interface HomeDashboardLastVisit {
  /** The previous recorded visit, read but not updated by the GET. Null on a first visit. */
  previous: string | null;
}

/** One company's home aggregation. */
export interface HomeDashboardResult {
  companyId: string;
  counts: { pendingDecisions: number; blockedTasks: number };
  groupBy: HomeDashboardGroupBy;
  rows: HomeDashboardRow[];
  since: HomeDashboardSince;
  /** The ISO instant used as the start of `closedTasksSince` for this response. */
  sinceFrom: string;
  closedTasksSince: number;
  lastVisit: HomeDashboardLastVisit;
  quotaAlert: HomeDashboardQuotaAlert;
}

/** One company's block in the all-companies aggregation (docs/microvac/all-companies.md). */
export interface AllCompaniesHomeDashboardResult extends HomeDashboardResult {
  companyName: string;
  companyIssuePrefix: string;
  companyLogoUrl: string | null;
}