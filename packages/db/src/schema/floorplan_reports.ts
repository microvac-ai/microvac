import { boolean, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";

/**
 * One stored Floorplan generation report per run, scoped to the company
 * that requested it (MON-1753, tranche 1 of MON-1743). A report always
 * carries its own provenance (the exact commit generated, the Floorplan
 * plugin version that produced it, and when it ran) so a reader never has
 * to trust an out-of-band claim about what was scanned. `ok: false` rows
 * record a refusal (e.g. the generation step declining to run) with a
 * user-facing reason instead of silently dropping the attempt — same
 * contract as `archify_reports` (archify_reports.ts).
 *
 * Unlike Archify's static analysis, Floorplan generation invokes an agent
 * CLI (Claude Code/Codex) backed by an LLM: the actual isolated run that
 * produces `mapHtml`/`healthCheck` is wired in MON-1754 (tranche 2). Until
 * then, every row this service can store is `ok: false` with
 * `refusalReason: "not_implemented"` (see floorplan-generation.ts) — never
 * a fabricated map.
 */
export const floorplanReports = pgTable("floorplan_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id")
    .notNull()
    .references(() => companies.id, { onDelete: "cascade" }),
  /** Repository the report generated a map for, as given by the caller (e.g. "owner/repo" or a clone URL). */
  repository: text("repository").notNull(),
  /** Exact commit SHA generated from; required even for a failed/refused run when one was resolved. */
  commitSha: text("commit_sha"),
  /** Floorplan plugin release the generation ran under (e.g. "1.2.0"). */
  floorplanVersion: text("floorplan_version").notNull(),
  /** When the generation actually ran (not when the row was inserted, though they are normally close). */
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull(),
  /** False when the run was refused or failed; see refusalReason. */
  ok: boolean("ok").notNull(),
  /** Stable machine reason for a refusal/failure, null when ok. */
  refusalReason: text("refusal_reason"),
  /** The single-file HTML map Floorplan exported; absent when ok is false. */
  mapHtml: text("map_html"),
  /** Floorplan's own Health check findings payload, opaque to this table; absent when ok is false. */
  healthCheck: jsonb("health_check").$type<unknown>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type FloorplanReportRow = typeof floorplanReports.$inferSelect;
export type NewFloorplanReportRow = typeof floorplanReports.$inferInsert;
