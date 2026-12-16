/**
 * Watch plan templates (ADR 0037 "Templates", MON-1769): a named, reusable
 * ordered check list per project, edited only by the board in the UI. An
 * agent arms a template with its one parameter (the PR URL):
 * `microvac issue monitor-plan <issueId> --template <name> --pr <url>`. At
 * most one template per project is the default: the server arms it instead
 * of the plain `github_pr_checks` monitor when an agent runs `monitor-pr` on
 * that project.
 */
import { boolean, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { companies } from "./companies.js";
import { projects } from "./projects.js";
import type { WatchPlanTemplateCheckSpec } from "@paperclipai/shared";

export const microvacWatchPlanTemplates = pgTable(
  "microvac_watch_plan_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    checks: jsonb("checks").$type<WatchPlanTemplateCheckSpec[]>().notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    /** Template names are unique within a project. */
    projectNameUq: uniqueIndex("microvac_watch_plan_templates_project_name_uq").on(table.projectId, table.name),
    /** At most one default template per project. */
    projectDefaultUq: uniqueIndex("microvac_watch_plan_templates_project_default_uq")
      .on(table.projectId)
      .where(sql`${table.isDefault} = true`),
  }),
);

export type WatchPlanTemplateRow = typeof microvacWatchPlanTemplates.$inferSelect;
export type NewWatchPlanTemplateRow = typeof microvacWatchPlanTemplates.$inferInsert;
