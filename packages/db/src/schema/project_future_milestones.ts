import { index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { projects } from "./projects.js";

// D022: lightweight future milestones per project. `dueApprox` is a free-text
// approximate horizon (e.g. "2027-Q1") — never an exact date column, so this
// stays distinct from the current-milestone concept (projects.target_date /
// issue next_action/outcome).
export const projectFutureMilestones = pgTable(
  "project_future_milestones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    dueApprox: text("due_approx"),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    projectPositionIdx: index("project_future_milestones_project_position_idx").on(
      table.projectId,
      table.position,
    ),
    companyIdx: index("project_future_milestones_company_idx").on(table.companyId),
  }),
);
