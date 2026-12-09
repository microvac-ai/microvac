import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";
import { issues } from "./issues.js";
import { projects } from "./projects.js";

// D023 (MON-1248/MON-1253): the Hermes-generated project summary is a
// channel entirely distinct from `summary_slots` (which stays gate-coded to
// the built-in `summarizer` agent, see services/summary-slots.ts). A Hermes
// agent is `forbidden` from writing to `summary_slots`; this table is the
// alternative deposit location it writes to instead. One row per project
// (latest summary only, no revision history) — the frontend card reads it in
// place of `SummarySlotCard`.
export const projectHermesSummaries = pgTable(
  "project_hermes_summaries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    content: text("content"),
    status: text("status").notNull().default("idle"),
    failureReason: text("failure_reason"),
    generatingIssueId: uuid("generating_issue_id").references(() => issues.id, { onDelete: "set null" }),
    lastGeneratedAt: timestamp("last_generated_at", { withTimezone: true }),
    lastGeneratedByAgentId: uuid("last_generated_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    projectUq: uniqueIndex("project_hermes_summaries_project_uq").on(table.projectId),
    companyIdx: index("project_hermes_summaries_company_idx").on(table.companyId),
  }),
);
