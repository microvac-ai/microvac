import type {
  PublicationPhaseApprovals,
  PublicationStatus,
  PublicationType,
} from "@paperclipai/shared";
import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";

/**
 * Publications V1 persistence (MON-1655, plan of MON-1545, pure guards in
 * MON-1648 / packages/shared/src/microvac/publications.ts).
 *
 * `status` and `phaseApprovals` are the guarded state: this table only ever
 * stores what the publications.ts guard functions returned, never a value
 * computed or supplied directly by an API client. `content` is the type's
 * editorial/media payload, opaque to this package (shape left to the
 * service/API tranche, MON-1676).
 *
 * `version` is optimistic-locking metadata (pattern: pipeline_cases.ts):
 * every mutation must pass the version it read and bump it atomically in the
 * same transaction as the activity log entry, or fail on a stale write.
 */
export const publications = pgTable(
  "publications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    type: text("type").$type<PublicationType>().notNull(),
    status: text("status").$type<PublicationStatus>().notNull().default("draft"),
    phaseApprovals: jsonb("phase_approvals").$type<PublicationPhaseApprovals>().notNull().default({}),
    content: jsonb("content").$type<Record<string, unknown>>().notNull().default({}),
    version: integer("version").notNull().default(1),
    createdByAgentId: uuid("created_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdByUserId: text("created_by_user_id"),
    createdByRunId: uuid("created_by_run_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyIdx: index("publications_company_idx").on(table.companyId),
    companyStatusIdx: index("publications_company_status_idx").on(table.companyId, table.status),
    createdByCheck: check(
      "publications_created_by_check",
      sql`${table.createdByAgentId} is not null or ${table.createdByUserId} is not null`,
    ),
  }),
);
