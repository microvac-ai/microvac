import { sql } from "drizzle-orm";
import { check, doublePrecision, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";
import { heartbeatRuns } from "./heartbeat_runs.js";

/**
 * The last quota reading Hermes itself reported for one provider account
 * window (ADR 0041), per company and Hermes profile (`hermes_home`, the run's
 * resolved `HERMES_HOME`). One current row per (company, profile, provider,
 * identity, window); the 5-minute poll (`source = 'poll'`) and the reading at
 * the end of a run (`source = 'run'`) both upsert it. A failed read writes
 * nothing, so staleness is the age of `fetched_at`.
 *
 * `identity` is the account principal Hermes reports, or null when it reports
 * none; the unique key treats null identities as equal.
 */
export const hermesQuotaReadings = pgTable(
  "hermes_quota_readings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    hermesHome: text("hermes_home").notNull(),
    provider: text("provider").notNull(),
    identity: text("identity"),
    windowKey: text("window_key").notNull(),
    windowSec: integer("window_sec"),
    usedPercent: doublePrecision("used_percent").notNull(),
    resetsAt: timestamp("resets_at", { withTimezone: true }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    source: text("source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("hermes_quota_readings_source_check", sql`${table.source} in ('poll', 'run')`),
    check("hermes_quota_readings_used_percent_bounds", sql`${table.usedPercent} >= 0 and ${table.usedPercent} <= 100`),
    index("hermes_quota_readings_company_home_idx").on(table.companyId, table.hermesHome),
    unique("hermes_quota_readings_account_window_uq")
      .on(table.companyId, table.hermesHome, table.provider, table.identity, table.windowKey)
      .nullsNotDistinct(),
  ],
);

/**
 * The quota readings Hermes reported at the start and the end of one run, per
 * account window (ADR 0041). `end_percent - start_percent` is the share of
 * the window the run used: an attribution signal, not a ledger (overlapping
 * runs on one account are not split).
 */
export const runQuotaShares = pgTable(
  "run_quota_shares",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull().references(() => heartbeatRuns.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    identity: text("identity"),
    windowKey: text("window_key").notNull(),
    startPercent: doublePrecision("start_percent"),
    endPercent: doublePrecision("end_percent"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("run_quota_shares_company_agent_idx").on(table.companyId, table.agentId, table.recordedAt),
    unique("run_quota_shares_run_window_uq")
      .on(table.runId, table.provider, table.identity, table.windowKey)
      .nullsNotDistinct(),
  ],
);
