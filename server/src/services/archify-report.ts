/**
 * Archify report storage (MON-1484, refaite en plugin fin par MON-1762):
 * persists one row per analysis run, scoped to its company and project
 * workspace, and never returns a row to the wrong company.
 */
import { and, desc, eq } from "drizzle-orm";
import { archifyReports, projectWorkspaces, type ArchifyReportRow, type Db } from "@paperclipai/db";

export class ArchifyReportRefusalError extends Error {
  constructor(public readonly reason: string) {
    super(`archify_report_${reason}`);
    this.name = "ArchifyReportRefusalError";
  }
}

export interface StoreArchifyReportInput {
  companyId: string;
  projectWorkspaceId: string;
  repository: string;
  commitSha: string | null;
  archifyVersion: string;
  analyzedAt: Date;
  ok: boolean;
  refusalReason?: string;
  html?: string;
}

export interface ArchifyReport {
  id: string;
  companyId: string;
  projectWorkspaceId: string | null;
  repository: string;
  commitSha: string | null;
  archifyVersion: string;
  analyzedAt: Date;
  ok: boolean;
  refusalReason: string | null;
  html: string | null;
  createdAt: Date;
}

/**
 * A report's metadata without its `html` diagram payload (MON-1830). The
 * list view only ever renders this metadata, so `listReports` selects these
 * columns directly instead of the full row: the stored diagram can run to
 * hundreds of kilobytes per report, and selecting it for every row (up to
 * `limit`) made the Archify list page slow to load for no reason.
 */
export interface ArchifyReportSummary {
  id: string;
  companyId: string;
  projectWorkspaceId: string | null;
  repository: string;
  commitSha: string | null;
  archifyVersion: string;
  analyzedAt: Date;
  ok: boolean;
  refusalReason: string | null;
  createdAt: Date;
}

function toReport(row: ArchifyReportRow): ArchifyReport {
  return {
    id: row.id,
    companyId: row.companyId,
    projectWorkspaceId: row.projectWorkspaceId,
    repository: row.repository,
    commitSha: row.commitSha,
    archifyVersion: row.archifyVersion,
    analyzedAt: row.analyzedAt,
    ok: row.ok,
    refusalReason: row.refusalReason,
    html: row.html,
    createdAt: row.createdAt,
  };
}

export function archifyReportService(db: Db) {
  return {
    async storeReport(input: StoreArchifyReportInput): Promise<ArchifyReport> {
      if (input.ok) {
        if (!input.html) throw new ArchifyReportRefusalError("ok_report_without_html");
        if (input.refusalReason !== undefined) throw new ArchifyReportRefusalError("ok_report_with_refusal_reason");
      } else {
        if (!input.refusalReason) throw new ArchifyReportRefusalError("failed_report_without_reason");
        if (input.html !== undefined) throw new ArchifyReportRefusalError("failed_report_with_html");
      }

      const [row] = await db
        .insert(archifyReports)
        .values({
          companyId: input.companyId,
          projectWorkspaceId: input.projectWorkspaceId,
          repository: input.repository,
          commitSha: input.commitSha,
          archifyVersion: input.archifyVersion,
          analyzedAt: input.analyzedAt,
          ok: input.ok,
          refusalReason: input.ok ? null : input.refusalReason,
          html: input.ok ? input.html : null,
        })
        .returning();
      return toReport(row);
    },

    async getReport(companyId: string, reportId: string): Promise<ArchifyReport | null> {
      const [row] = await db
        .select()
        .from(archifyReports)
        .where(and(eq(archifyReports.companyId, companyId), eq(archifyReports.id, reportId)))
        .limit(1);
      return row ? toReport(row) : null;
    },

    async listReports(companyId: string, limit = 50): Promise<ArchifyReportSummary[]> {
      const rows = await db
        .select({
          id: archifyReports.id,
          companyId: archifyReports.companyId,
          projectWorkspaceId: archifyReports.projectWorkspaceId,
          repository: archifyReports.repository,
          commitSha: archifyReports.commitSha,
          archifyVersion: archifyReports.archifyVersion,
          analyzedAt: archifyReports.analyzedAt,
          ok: archifyReports.ok,
          refusalReason: archifyReports.refusalReason,
          createdAt: archifyReports.createdAt,
        })
        .from(archifyReports)
        .where(eq(archifyReports.companyId, companyId))
        .orderBy(desc(archifyReports.createdAt))
        .limit(limit);
      return rows;
    },

    /**
     * The newest successful report of a project (MON-1803, the project page
     * shortcut). Reports point at a project workspace, so the project comes
     * from `project_workspaces`; both sides are filtered by company.
     */
    async latestOkReportForProject(companyId: string, projectId: string): Promise<ArchifyReport | null> {
      const [row] = await db
        .select({ report: archifyReports })
        .from(archifyReports)
        .innerJoin(projectWorkspaces, eq(archifyReports.projectWorkspaceId, projectWorkspaces.id))
        .where(
          and(
            eq(archifyReports.companyId, companyId),
            eq(projectWorkspaces.companyId, companyId),
            eq(projectWorkspaces.projectId, projectId),
            eq(archifyReports.ok, true),
          ),
        )
        .orderBy(desc(archifyReports.createdAt))
        .limit(1);
      return row ? toReport(row.report) : null;
    },
  };
}
