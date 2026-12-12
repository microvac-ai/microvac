// Archify analysis report storage (MON-1484, tranche 3 of MON-1449).
//
// Every stored row carries its own provenance (the exact commit analyzed,
// the Archify version that produced it, and when the analysis ran), so a
// reader never has to trust an out-of-band claim about what was scanned.
// A refused/failed run is stored with its machine refusal reason instead of
// being silently dropped, so the plugin surfacing this service can render a
// clear user-facing error instead of pretending nothing was requested.
//
// Reports are strictly company-scoped (AGENTS.md section 5.1): every read
// here filters by companyId, never trusting an id alone.
import { and, desc, eq } from "drizzle-orm";
import { archifyReports, type ArchifyReportRow, type Db } from "@paperclipai/db";

/**
 * Thrown when a caller asks to store a result that cannot be true: a
 * reported success (`ok: true`) with no findings payload. Storing that
 * anyway would let a bug or a compromised caller fabricate a clean report
 * nobody ever actually produced.
 */
export class ArchifyReportRefusalError extends Error {
  constructor(public readonly reason: string) {
    super(`archify_report_${reason}`);
  }
}

export interface StoreArchifyReportInput {
  companyId: string;
  repository: string;
  /** Exact commit SHA analyzed; null only for a refused/failed run where none was resolved. */
  commitSha: string | null;
  archifyVersion: string;
  analyzedAt: Date;
  ok: boolean;
  /** Required when ok is false; must be absent when ok is true. */
  refusalReason?: string;
  /** Required when ok is true; must be absent when ok is false. */
  findings?: unknown;
}

export interface ArchifyReport {
  id: string;
  companyId: string;
  repository: string;
  commitSha: string | null;
  archifyVersion: string;
  analyzedAt: Date;
  ok: boolean;
  refusalReason: string | null;
  findings: unknown;
  createdAt: Date;
}

function toReport(row: ArchifyReportRow): ArchifyReport {
  return {
    id: row.id,
    companyId: row.companyId,
    repository: row.repository,
    commitSha: row.commitSha,
    archifyVersion: row.archifyVersion,
    analyzedAt: row.analyzedAt,
    ok: row.ok,
    refusalReason: row.refusalReason,
    findings: row.findings,
    createdAt: row.createdAt,
  };
}

export function archifyReportService(db: Db) {
  return {
    async storeReport(input: StoreArchifyReportInput): Promise<ArchifyReport> {
      if (input.ok) {
        if (input.findings === undefined || input.findings === null) {
          throw new ArchifyReportRefusalError("ok_report_without_findings");
        }
        if (input.refusalReason !== undefined) {
          throw new ArchifyReportRefusalError("ok_report_with_refusal_reason");
        }
      } else {
        if (!input.refusalReason) {
          throw new ArchifyReportRefusalError("failed_report_without_reason");
        }
        if (input.findings !== undefined) {
          throw new ArchifyReportRefusalError("failed_report_with_findings");
        }
      }
      const [row] = await db
        .insert(archifyReports)
        .values({
          companyId: input.companyId,
          repository: input.repository,
          commitSha: input.commitSha,
          archifyVersion: input.archifyVersion,
          analyzedAt: input.analyzedAt,
          ok: input.ok,
          refusalReason: input.ok ? null : (input.refusalReason ?? null),
          findings: input.ok ? input.findings : null,
        })
        .returning();
      return toReport(row);
    },

    async getReport(companyId: string, reportId: string): Promise<ArchifyReport | null> {
      const [row] = await db
        .select()
        .from(archifyReports)
        .where(and(eq(archifyReports.companyId, companyId), eq(archifyReports.id, reportId)));
      return row ? toReport(row) : null;
    },

    async listReports(companyId: string, limit = 50): Promise<ArchifyReport[]> {
      const rows = await db
        .select()
        .from(archifyReports)
        .where(eq(archifyReports.companyId, companyId))
        .orderBy(desc(archifyReports.createdAt))
        .limit(limit);
      return rows.map(toReport);
    },
  };
}
