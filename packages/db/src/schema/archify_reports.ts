import { boolean, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";

/**
 * One stored Archify analysis report per run, scoped to the company that
 * requested it (MON-1484, tranche 3 of MON-1449). A report always carries
 * its own provenance (the commit actually analyzed, the Archify version
 * that produced it, and when it ran) so a reader never has to trust an
 * out-of-band claim about what was scanned. `ok: false` rows record a
 * refusal (e.g. the isolated executor declining to run) with a
 * user-facing reason instead of silently dropping the attempt.
 */
export const archifyReports = pgTable("archify_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id")
    .notNull()
    .references(() => companies.id, { onDelete: "cascade" }),
  /** Repository the report analyzed, as given by the caller (e.g. "owner/repo" or a clone URL). */
  repository: text("repository").notNull(),
  /** Exact commit SHA analyzed; required even for a failed/refused run when one was resolved. */
  commitSha: text("commit_sha"),
  /** Archify release the analysis ran under (e.g. "3.3.5"). */
  archifyVersion: text("archify_version").notNull(),
  /** When the analysis actually ran (not when the row was inserted, though they are normally close). */
  analyzedAt: timestamp("analyzed_at", { withTimezone: true }).notNull(),
  /** False when the run was refused or failed; see refusalReason. */
  ok: boolean("ok").notNull(),
  /** Stable machine reason for a refusal/failure (e.g. an ArchifyExecutorRefusalReason), null when ok. */
  refusalReason: text("refusal_reason"),
  /** Archify's own findings payload, opaque to this table; absent when ok is false. */
  findings: jsonb("findings").$type<unknown>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ArchifyReportRow = typeof archifyReports.$inferSelect;
export type NewArchifyReportRow = typeof archifyReports.$inferInsert;
