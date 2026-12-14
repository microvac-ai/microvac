/**
 * Archify analysis reports (MON-1484, refaite en plugin fin par MON-1762):
 * one row per `archify code-analysis prepare` run against a project
 * workspace's local git checkout, storing the generated HTML diagram
 * directly (no isolated executor, no cgroup, no per-company trust list —
 * the tool runs as-is in a disposable git worktree; see
 * `server/src/services/archify-run.ts`).
 */
import { boolean, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { projectWorkspaces } from "./project_workspaces.js";

export const archifyReports = pgTable("archify_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  projectWorkspaceId: uuid("project_workspace_id").references(() => projectWorkspaces.id, { onDelete: "cascade" }),
  repository: text("repository").notNull(),
  commitSha: text("commit_sha"),
  archifyVersion: text("archify_version").notNull(),
  analyzedAt: timestamp("analyzed_at", { withTimezone: true }).notNull(),
  ok: boolean("ok").notNull(),
  refusalReason: text("refusal_reason"),
  /** The self-contained HTML diagram Archify produced, present only when `ok`. */
  html: text("html"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ArchifyReportRow = typeof archifyReports.$inferSelect;
export type NewArchifyReportRow = typeof archifyReports.$inferInsert;
