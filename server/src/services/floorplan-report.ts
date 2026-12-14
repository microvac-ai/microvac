// Floorplan generation report storage (MON-1753, tranche 1 of MON-1743).
//
// Every stored row carries its own provenance (the exact commit generated,
// the Floorplan plugin version that produced it, and when it ran), so a
// reader never has to trust an out-of-band claim about what was scanned. A
// refused/failed run is stored with its machine refusal reason instead of
// being silently dropped, so the plugin surfacing this service can render a
// clear user-facing error instead of pretending nothing was requested. Same
// shape and the same company-scoping discipline as archify-report.ts.
//
// Reports are strictly company-scoped (AGENTS.md section 5.1): every read
// here filters by companyId, never trusting an id alone.
import { and, desc, eq } from "drizzle-orm";
import { floorplanReports, type FloorplanReportRow, type Db } from "@paperclipai/db";

/**
 * Thrown when a caller asks to store a result that cannot be true: a
 * reported success (`ok: true`) with no map payload. Storing that anyway
 * would let a bug or a compromised caller fabricate a clean map nobody ever
 * actually produced.
 */
export class FloorplanReportRefusalError extends Error {
  constructor(public readonly reason: string) {
    super(`floorplan_report_${reason}`);
  }
}

export interface StoreFloorplanReportInput {
  companyId: string;
  repository: string;
  /** Exact commit SHA generated from; null only for a refused/failed run where none was resolved. */
  commitSha: string | null;
  floorplanVersion: string;
  generatedAt: Date;
  ok: boolean;
  /** Required when ok is false; must be absent when ok is true. */
  refusalReason?: string;
  /** Required when ok is true; must be absent when ok is false. */
  mapHtml?: string;
  /** Required when ok is true; must be absent when ok is false. */
  healthCheck?: unknown;
}

export interface FloorplanReport {
  id: string;
  companyId: string;
  repository: string;
  commitSha: string | null;
  floorplanVersion: string;
  generatedAt: Date;
  ok: boolean;
  refusalReason: string | null;
  mapHtml: string | null;
  healthCheck: unknown;
  createdAt: Date;
}

function toReport(row: FloorplanReportRow): FloorplanReport {
  return {
    id: row.id,
    companyId: row.companyId,
    repository: row.repository,
    commitSha: row.commitSha,
    floorplanVersion: row.floorplanVersion,
    generatedAt: row.generatedAt,
    ok: row.ok,
    refusalReason: row.refusalReason,
    mapHtml: row.mapHtml,
    healthCheck: row.healthCheck,
    createdAt: row.createdAt,
  };
}

export function floorplanReportService(db: Db) {
  return {
    async storeReport(input: StoreFloorplanReportInput): Promise<FloorplanReport> {
      if (input.ok) {
        if (!input.mapHtml) {
          throw new FloorplanReportRefusalError("ok_report_without_map_html");
        }
        if (input.healthCheck === undefined || input.healthCheck === null) {
          throw new FloorplanReportRefusalError("ok_report_without_health_check");
        }
        if (input.refusalReason !== undefined) {
          throw new FloorplanReportRefusalError("ok_report_with_refusal_reason");
        }
      } else {
        if (!input.refusalReason) {
          throw new FloorplanReportRefusalError("failed_report_without_reason");
        }
        if (input.mapHtml !== undefined || input.healthCheck !== undefined) {
          throw new FloorplanReportRefusalError("failed_report_with_payload");
        }
      }
      const [row] = await db
        .insert(floorplanReports)
        .values({
          companyId: input.companyId,
          repository: input.repository,
          commitSha: input.commitSha,
          floorplanVersion: input.floorplanVersion,
          generatedAt: input.generatedAt,
          ok: input.ok,
          refusalReason: input.ok ? null : (input.refusalReason ?? null),
          mapHtml: input.ok ? (input.mapHtml ?? null) : null,
          healthCheck: input.ok ? input.healthCheck : null,
        })
        .returning();
      return toReport(row);
    },

    async getReport(companyId: string, reportId: string): Promise<FloorplanReport | null> {
      const [row] = await db
        .select()
        .from(floorplanReports)
        .where(and(eq(floorplanReports.companyId, companyId), eq(floorplanReports.id, reportId)));
      return row ? toReport(row) : null;
    },

    async listReports(companyId: string, limit = 50): Promise<FloorplanReport[]> {
      const rows = await db
        .select()
        .from(floorplanReports)
        .where(eq(floorplanReports.companyId, companyId))
        .orderBy(desc(floorplanReports.createdAt))
        .limit(limit);
      return rows.map(toReport);
    },
  };
}
