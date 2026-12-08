import { z } from "zod";

/**
 * MON-1346 — "encart résumé" du Dashboard: a company-wide, opt-in toggle plus
 * a rolling-window period (in hours) for a periodic narrative summary of task
 * activity, generated server-side on an autonomous cadence (never on a per-
 * user "last visit" timestamp — see the resolved grill round 1 answers).
 *
 * Reuses `summary_slots` (scopeKind "dashboard_activity", slotKey "header")
 * for storage and the Summarizer built-in agent for generation; this module
 * only owns the company-wide enable/period preference, mirroring
 * `decision-type-colors.ts` (MON-1244)'s company-setting shape.
 */

/** Selectable rolling-window periods, in hours. Bounded to avoid pathological
 * cadences: at least hourly, at most once a month. */
export const DASHBOARD_ACTIVITY_SUMMARY_PERIOD_HOURS = [6, 12, 24, 72, 168, 720] as const;
export type DashboardActivitySummaryPeriodHours = (typeof DASHBOARD_ACTIVITY_SUMMARY_PERIOD_HOURS)[number];

export const DASHBOARD_ACTIVITY_SUMMARY_MIN_PERIOD_HOURS = 1;
export const DASHBOARD_ACTIVITY_SUMMARY_MAX_PERIOD_HOURS = 720;

export const DEFAULT_DASHBOARD_ACTIVITY_SUMMARY_PERIOD_HOURS: DashboardActivitySummaryPeriodHours = 24;

export interface DashboardActivitySummaryPrefs {
  enabled: boolean;
  /** Rolling window (hours): each generation summarizes activity in
   * `[now - periodHours, now]`, not "since this viewer's last visit". */
  periodHours: number;
}

export function defaultDashboardActivitySummaryPrefs(): DashboardActivitySummaryPrefs {
  return { enabled: false, periodHours: DEFAULT_DASHBOARD_ACTIVITY_SUMMARY_PERIOD_HOURS };
}

/** Validates a PATCH body / sanitizes a row read back from storage. Never
 * throws; clamps an out-of-range period instead of rejecting the whole
 * preference object. */
export const dashboardActivitySummaryPrefsSchema = z
  .object({
    enabled: z.boolean().optional().default(false),
    periodHours: z
      .number()
      .int()
      .min(DASHBOARD_ACTIVITY_SUMMARY_MIN_PERIOD_HOURS)
      .max(DASHBOARD_ACTIVITY_SUMMARY_MAX_PERIOD_HOURS)
      .optional()
      .default(DEFAULT_DASHBOARD_ACTIVITY_SUMMARY_PERIOD_HOURS),
  })
  .strict()
  .transform((value): DashboardActivitySummaryPrefs => ({
    enabled: value.enabled,
    periodHours: value.periodHours,
  }));
