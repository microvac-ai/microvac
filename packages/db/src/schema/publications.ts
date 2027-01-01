import type {
  ContentStageApprovals,
  ContentStagePublicationType,
  ContentStageStatus,
} from "@paperclipai/shared";
import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";

/**
 * Publications persistence (MON-1655, plan of MON-1545; cut over from V1 to
 * the ADR 0042 content-stage model in MON-2104 — pure guards in
 * packages/shared/src/microvac/publication-content-stages.ts).
 *
 * `status` and `stageApprovals` are the guarded state: this table only ever
 * stores what the content-stage guard functions returned, never a value
 * computed or supplied directly by an API client. `content` is the type's
 * editorial/media payload, opaque to this package (shape left to the
 * service/API tranche, MON-1676). The `stageApprovals` column keeps its
 * physical name `phase_approvals` (MON-2103's migration already shipped
 * that column; only the TS-level name and the keys it stores changed, not
 * the column itself).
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
    type: text("type").$type<ContentStagePublicationType>().notNull(),
    status: text("status").$type<ContentStageStatus>().notNull().default("draft"),
    stageApprovals: jsonb("phase_approvals").$type<ContentStageApprovals>().notNull().default({}),
    content: jsonb("content").$type<Record<string, unknown>>().notNull().default({}),
    /** Date authorized by a human for sending. */
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    /** Date of sending proposed by the author, not the time of the proposal. */
    proposedAt: timestamp("proposed_at", { withTimezone: true }),
    /** Earlier sending date requested by an agent, pending human approval. */
    requestedScheduledAt: timestamp("requested_scheduled_at", { withTimezone: true }),
    /**
     * Verifiable proof link recorded with a `published` outcome (MON-1650,
     * plan decision 5: "un envoi n'est publié qu'avec un lien vérifiable").
     * Null for `to_verify` / `failed` outcomes, where there is nothing to
     * point to yet.
     */
    outcomeLink: text("outcome_link"),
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
