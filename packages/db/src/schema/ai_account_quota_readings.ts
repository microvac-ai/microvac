import { sql } from "drizzle-orm";
import { check, doublePrecision, foreignKey, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { connectionGrants, toolConnections } from "./tool_access.js";

/**
 * The quota collector's last reading of one account-scope window
 * (`scope = null` in `AiConnectionUsageLimit`: the whole provider account, not
 * a sub-scope such as a named group or model) for one AI connection grant.
 *
 * `observedAt` only moves forward on a successful probe (MON-1659): a failed
 * probe updates `lastProbedAt`/`lastErrorCode` but leaves the last known
 * `usedPercent`/`resetsAt`/`observedAt` in place, so staleness is computed
 * purely from `observedAt` versus now.
 */
export const aiAccountQuotaReadings = pgTable(
  "ai_account_quota_readings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull().references(() => toolConnections.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id").notNull(),
    windowKind: text("window_kind").notNull(),
    usedPercent: doublePrecision("used_percent").notNull(),
    resetsAt: timestamp("resets_at", { withTimezone: true }),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    lastProbedAt: timestamp("last_probed_at", { withTimezone: true }).notNull().defaultNow(),
    lastErrorCode: text("last_error_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("ai_account_quota_readings_window_kind_check", sql`${table.windowKind} in ('quota_5h', 'quota_weekly')`),
    check("ai_account_quota_readings_used_percent_bounds", sql`${table.usedPercent} >= 0 and ${table.usedPercent} <= 100`),
    foreignKey({
      columns: [table.companyId, table.grantId],
      foreignColumns: [connectionGrants.companyId, connectionGrants.id],
      name: "ai_account_quota_readings_company_grant_fk",
    }).onDelete("cascade"),
    index("ai_account_quota_readings_company_idx").on(table.companyId),
    index("ai_account_quota_readings_observed_at_idx").on(table.observedAt),
    uniqueIndex("ai_account_quota_readings_grant_window_uq").on(table.connectionId, table.grantId, table.windowKind),
  ],
);
