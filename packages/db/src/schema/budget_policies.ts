import { sql } from "drizzle-orm";
import { check, boolean, index, integer, pgTable, text, timestamp, uuid, uniqueIndex, numeric } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";

export const budgetPolicies = pgTable(
  "budget_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    scopeType: text("scope_type").notNull(),
    scopeId: uuid("scope_id").notNull(),
    metric: text("metric").notNull().default("billed_cents"),
    windowKind: text("window_kind").notNull(),
    amount: integer("amount").notNull().default(0),
    reservationCents: numeric("reservation_cents", { precision: 24, scale: 7 }).notNull().default("0"),
    warnPercent: integer("warn_percent").notNull().default(80),
    hardStopEnabled: boolean("hard_stop_enabled").notNull().default(true),
    unpricedUsagePolicy: text("unpriced_usage_policy").notNull().default("block"),
    notifyEnabled: boolean("notify_enabled").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    enforcementVersion: integer("enforcement_version").notNull().default(0),
    enforcementDeliveredVersion: integer("enforcement_delivered_version").notNull().default(0),
    evaluationVersion: integer("evaluation_version").notNull().default(0),
    createdByUserId: text("created_by_user_id"),
    updatedByUserId: text("updated_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    reservationNonnegative: check("budget_policies_reservation_nonnegative", sql`${table.reservationCents} >= 0`),
    // A dollar metric (billed_cents) pairs only with a dollar window, and a
    // quota metric (quota_percent) only with a quota window (ADR 0031).
    metricWindowKindValid: check(
      "budget_policies_metric_window_kind_valid",
      sql`(${table.metric} = 'billed_cents' and ${table.windowKind} in ('calendar_month_utc', 'lifetime'))
        or (${table.metric} = 'quota_percent' and ${table.windowKind} in ('quota_5h', 'quota_weekly'))`,
    ),
    // A quota budget has no project-level provider account to threshold.
    quotaPercentScopeValid: check(
      "budget_policies_quota_percent_scope_valid",
      sql`${table.metric} <> 'quota_percent' or ${table.scopeType} in ('company', 'agent')`,
    ),
    // A quota_percent amount is a 1-100 integer threshold, not a cents amount.
    quotaPercentAmountBounds: check(
      "budget_policies_quota_percent_amount_bounds",
      sql`${table.metric} <> 'quota_percent' or (${table.amount} >= 1 and ${table.amount} <= 100)`,
    ),
    companyScopeActiveIdx: index("budget_policies_company_scope_active_idx").on(
      table.companyId,
      table.scopeType,
      table.scopeId,
      table.isActive,
    ),
    companyWindowIdx: index("budget_policies_company_window_idx").on(
      table.companyId,
      table.windowKind,
      table.metric,
    ),
    companyScopeMetricUniqueIdx: uniqueIndex("budget_policies_company_scope_metric_unique_idx").on(
      table.companyId,
      table.scopeType,
      table.scopeId,
      table.metric,
      table.windowKind,
    ),
  }),
);
