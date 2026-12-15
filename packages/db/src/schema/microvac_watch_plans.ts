/**
 * Watch plan plugin (ADR 0037, MON-1768): one row per issue holding an
 * ordered list of checks a `watch_plan` monitor walks through (PR CI, merge,
 * release workflow on the merge SHA, npm version...), so the agent is woken
 * only when a check fails or times out. `executionPolicy.monitor.externalRef`
 * on the issue carries this row's id. The checks (and their attempt history)
 * are kept as one jsonb array on the row rather than a child table: v1 has no
 * UI needing to query them individually, and a passed check always keeps its
 * outputs and attempts for the life of the plan.
 */
import { jsonb, pgTable, text, timestamp, integer, uuid, uniqueIndex } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { issues } from "./issues.js";

/** One attempt at evaluating a check: recorded whether it moved the plan or not. */
export interface WatchPlanCheckAttempt {
  at: string;
  outcome: "pending" | "passed" | "failed";
  reason?: string;
}

/** `pending`: not reached yet or currently being evaluated. `reset`: cleared by invalidation. */
export type WatchPlanCheckStatus = "pending" | "passed" | "failed" | "reset";

export interface WatchPlanCheckRecord {
  type: string;
  params: Record<string, unknown>;
  status: WatchPlanCheckStatus;
  outputs: Record<string, unknown> | null;
  attempts: WatchPlanCheckAttempt[];
}

export type WatchPlanStatus = "running" | "paused" | "passed" | "failed";

export const microvacWatchPlans = pgTable(
  "microvac_watch_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    status: text("status").$type<WatchPlanStatus>().notNull().default("running"),
    currentCheckIndex: integer("current_check_index").notNull().default(0),
    checks: jsonb("checks").$type<WatchPlanCheckRecord[]>().notNull(),
    /** Outputs accumulated across passed checks (head SHA, merge SHA, version...). */
    outputs: jsonb("outputs").$type<Record<string, unknown>>().notNull().default({}),
    /** The PR head SHA the plan is pinned to; a new head resets the plan (MON-1785). */
    headSha: text("head_sha"),
    pausedReason: text("paused_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    /** One watch plan per issue: a new arm replaces the row in place. */
    issueUq: uniqueIndex("microvac_watch_plans_issue_uq").on(table.issueId),
  }),
);

export type WatchPlanRow = typeof microvacWatchPlans.$inferSelect;
export type NewWatchPlanRow = typeof microvacWatchPlans.$inferInsert;
