import { boolean, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { projects } from "./projects.js";

/**
 * One stored Floorplan generation report per run, scoped to the company
 * that requested it (MON-1753, tranche 1 of MON-1743, calqued on
 * archify_reports). A report always carries its own provenance (the
 * repository and commit actually mapped, the Floorplan generator version
 * that produced it, and when it ran) so a reader never has to trust an
 * out-of-band claim about what was mapped. `ok: false` rows record a
 * refusal (e.g. generation not yet wired, or a guarantee missing) with a
 * stable machine reason instead of silently dropping the attempt.
 *
 * Tranche 1 wires only storage and the fail-closed POST contract; the
 * generator that actually produces a map is a follow-up tranche
 * (sub-issue 2 of MON-1743), so no row with `ok: true` can exist yet.
 */
export const floorplanReports = pgTable("floorplan_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id")
    .notNull()
    .references(() => companies.id, { onDelete: "cascade" }),
  /** The project whose primary workspace was mapped; null only for a legacy row predating this column (MON-1763). */
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
  /** Repository the report mapped, as given by the caller (e.g. "owner/repo" or a clone URL). */
  repository: text("repository").notNull(),
  /** Exact commit SHA mapped; required even for a failed/refused run when one was resolved. */
  commitSha: text("commit_sha"),
  /** Floorplan generator release that produced the map (e.g. "1.0.0"). */
  floorplanVersion: text("floorplan_version").notNull(),
  /** When the generation actually ran (not when the row was inserted, though they are normally close). */
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull(),
  /** False when the run was refused or failed; see refusalReason. */
  ok: boolean("ok").notNull(),
  /** Stable machine reason for a refusal/failure (e.g. "not_implemented"), null when ok. */
  refusalReason: text("refusal_reason"),
  /** Floorplan's own map payload, opaque to this table; absent when ok is false. */
  findings: jsonb("findings").$type<unknown>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type FloorplanReportRow = typeof floorplanReports.$inferSelect;
export type NewFloorplanReportRow = typeof floorplanReports.$inferInsert;
