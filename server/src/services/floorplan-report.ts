// Floorplan generation report storage (MON-1753, tranche 1 of MON-1743).
//
// Every stored row carries its own provenance (the exact repository and
// commit mapped, the Floorplan generator version that produced it, and
// when the generation ran), so a reader never has to trust an out-of-band
// claim about what was mapped. A refused/failed run is stored with its
// machine refusal reason instead of being silently dropped, so the plugin
// surfacing this service can render a clear user-facing error instead of
// pretending nothing was requested. Calqued on archify-report.ts.
//
// Reports are strictly company-scoped (AGENTS.md section 5.1): every read
// here filters by companyId, never trusting an id alone.
import { and, desc, eq } from "drizzle-orm";
import { floorplanReports, type FloorplanReportRow, type Db } from "@paperclipai/db";

/**
 * Thrown when a caller asks to store a result that cannot be true: a
 * reported success (`ok: true`) with no findings payload, or a reported
 * refusal with no reason. Storing that anyway would let a bug or a
 * compromised caller fabricate a clean report nobody ever actually
 * produced.
 */
export class FloorplanReportRefusalError extends Error {
  constructor(public readonly reason: string) {
    super(`floorplan_report_${reason}`);
  }
}

export interface StoreFloorplanReportInput {
  companyId: string;
  repository: string;
  /** Exact commit SHA mapped; null only for a refused/failed run where none was resolved. */
  commitSha: string | null;
  floorplanVersion: string;
  generatedAt: Date;
  ok: boolean;
  /** Required when ok is false; must be absent when ok is true. */
  refusalReason?: string;
  /** Required when ok is true; must be absent when ok is false. */
  findings?: unknown;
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
  findings: unknown;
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
    findings: row.findings,
    createdAt: row.createdAt,
  };
}

export function floorplanReportService(db: Db) {
  return {
    async storeReport(input: StoreFloorplanReportInput): Promise<FloorplanReport> {
      if (input.ok) {
        if (input.findings === undefined || input.findings === null) {
          throw new FloorplanReportRefusalError("ok_report_without_findings");
        }
        if (input.refusalReason !== undefined) {
          throw new FloorplanReportRefusalError("ok_report_with_refusal_reason");
        }
      } else {
        if (!input.refusalReason) {
          throw new FloorplanReportRefusalError("failed_report_without_reason");
        }
        if (input.findings !== undefined) {
          throw new FloorplanReportRefusalError("failed_report_with_findings");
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
          findings: input.ok ? input.findings : null,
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

export type FloorplanGenerationResult =
  | { ok: true; report: FloorplanReport }
  | { ok: false; reason: string; detail: string };

/**
 * Entry point a route calls to trigger Floorplan generation for a company.
 * The real generator (what actually scans a repository and produces a map)
 * is wired in a follow-up tranche (sub-issue 2 of MON-1743). Until then
 * this refuses fail-closed instead of fabricating a report, with the same
 * contract as archify-analysis.ts when a guarantee is missing: a stable
 * machine `reason` and a server-only `detail`. Nothing is persisted here,
 * exactly like archify-analysis.ts's early guarantee checks (resolveArchifyTrustedRoot,
 * checkArchifyExecutorAvailability): no real attempt was made, so there is
 * no provenance (repository, commit, generator version) to attach to a row.
 */
export async function triggerFloorplanGeneration(
  _db: Db,
  _options: { companyId: string },
): Promise<FloorplanGenerationResult> {
  return {
    ok: false,
    reason: "not_implemented",
    detail: "Floorplan generation is not wired yet (MON-1743 sub-issue 2); refusing instead of fabricating a report.",
  };
}
