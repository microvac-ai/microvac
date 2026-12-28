import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";
import { publications } from "./publications.js";

/**
 * Append-only verdict log (MON-2103, ADR 0042 "Verdicts"): one row per
 * approve/rework/reject/reopen decision a human actor records against one
 * stage of one publication. MON-2104 is the only writer — every route that
 * calls packages/shared/src/microvac/publication-content-stages.ts's
 * approveStage/reworkCurrentStage/rejectCurrentStage/reopenRejected inserts
 * its verdict here, in the same transaction as the publication's own update.
 * No route updates or deletes a row here: a correction is a new verdict row,
 * never an edit of a past one.
 *
 * `publicationVersion` and `contentSnapshot` pin what was actually judged:
 * the publication keeps moving (new version, new content) after the verdict
 * is recorded, so this row is the only place the judged state survives.
 */
export const publicationVerdicts = pgTable(
  "publication_verdicts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    publicationId: uuid("publication_id")
      .notNull()
      .references(() => publications.id, { onDelete: "cascade" }),
    stage: text("stage").$type<"text" | "media" | "storyboard">().notNull(),
    publicationVersion: integer("publication_version").notNull(),
    decision: text("decision").$type<"approve" | "rework" | "reject" | "reopen">().notNull(),
    comment: text("comment"),
    contentSnapshot: jsonb("content_snapshot").$type<Record<string, unknown>>().notNull().default({}),
    actorType: text("actor_type").$type<"user" | "agent">().notNull(),
    actorUserId: text("actor_user_id"),
    actorAgentId: uuid("actor_agent_id").references(() => agents.id, { onDelete: "set null" }),
    runId: uuid("run_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    publicationCreatedIdx: index("publication_verdicts_publication_created_idx").on(table.publicationId, table.createdAt),
    companyIdx: index("publication_verdicts_company_idx").on(table.companyId),
    stageCheck: check("publication_verdicts_stage_check", sql`${table.stage} in ('text', 'media', 'storyboard')`),
    decisionCheck: check(
      "publication_verdicts_decision_check",
      sql`${table.decision} in ('approve', 'rework', 'reject', 'reopen')`,
    ),
    actorTypeCheck: check("publication_verdicts_actor_type_check", sql`${table.actorType} in ('user', 'agent')`),
    actorPresenceCheck: check(
      "publication_verdicts_actor_presence_check",
      sql`${table.actorUserId} is not null or ${table.actorAgentId} is not null`,
    ),
    agentRunCheck: check("publication_verdicts_agent_run_check", sql`${table.actorType} <> 'agent' or ${table.runId} is not null`),
  }),
);
