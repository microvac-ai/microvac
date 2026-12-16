// Floorplan generation report storage and triggering (MON-1753 tranche 1,
// real generator wired in MON-1763).
//
// Every stored row carries its own provenance (the exact repository and
// commit mapped, the Floorplan generator version that produced it, and
// when it ran), so a reader never has to trust an out-of-band claim about
// what was mapped. A refused/failed run is stored with its machine refusal
// reason instead of being silently dropped, so the plugin surfacing this
// service can render a clear user-facing error instead of pretending
// nothing was requested. Calqued on archify-report.ts.
//
// Reports are strictly company-scoped (AGENTS.md section 5.1): every read
// here filters by companyId, never trusting an id alone.
import { and, desc, eq } from "drizzle-orm";
import { floorplanReports, projectWorkspaces, type FloorplanReportRow, type Db } from "@paperclipai/db";
import { resolveProjectDefaultWorkspaceId } from "./project-default-workspace.js";
import { runFloorplanGeneration } from "./floorplan-runner.js";

/**
 * Floorplan's own documented version at the time this integration was
 * written (see its README version badge). Floorplan exposes no `--version`
 * flag to read this back at run time; bump this constant when Floorplan is
 * deliberately upgraded (`claude plugin update floorplan@floorplan`).
 */
const FLOORPLAN_VERSION = "0.11.0";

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
  /** The project whose primary workspace was mapped; null for a legacy caller. */
  projectId: string | null;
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
  projectId: string | null;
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
    projectId: row.projectId,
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
          projectId: input.projectId,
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

    async listReports(companyId: string, projectId?: string, limit = 50): Promise<FloorplanReport[]> {
      const rows = await db
        .select()
        .from(floorplanReports)
        .where(
          projectId
            ? and(eq(floorplanReports.companyId, companyId), eq(floorplanReports.projectId, projectId))
            : eq(floorplanReports.companyId, companyId),
        )
        .orderBy(desc(floorplanReports.createdAt))
        .limit(limit);
      return rows.map(toReport);
    },

    /** The newest successful report of a project (MON-1803, the project page shortcut). */
    async latestOkReportForProject(companyId: string, projectId: string): Promise<FloorplanReport | null> {
      const [row] = await db
        .select()
        .from(floorplanReports)
        .where(
          and(
            eq(floorplanReports.companyId, companyId),
            eq(floorplanReports.projectId, projectId),
            eq(floorplanReports.ok, true),
          ),
        )
        .orderBy(desc(floorplanReports.createdAt))
        .limit(1);
      return row ? toReport(row) : null;
    },
  };
}

export type FloorplanGenerationResult =
  | { ok: true; report: FloorplanReport }
  | { ok: false; reason: string; detail: string };

/**
 * Entry point a route calls to trigger Floorplan generation for a company's
 * project. Resolves the project's primary local-path workspace (the same
 * checkout this host already keeps for that project), runs the real
 * Floorplan plugin in a disposable worktree of it (`floorplan-runner.ts`),
 * and stores the outcome either way — a refusal is persisted with its
 * machine reason, never silently dropped, same contract as a success.
 */
export async function triggerFloorplanGeneration(
  db: Db,
  options: { companyId: string; projectId: string },
): Promise<FloorplanGenerationResult> {
  const { companyId, projectId } = options;
  const svc = floorplanReportService(db);
  const generatedAt = new Date();

  // Same resolution order execution workspaces already use for this project
  // (its configured default workspace, else the primary/oldest one) — not a
  // Floorplan-specific notion of "the project's repo" (module-boundaries).
  const workspaceId = await resolveProjectDefaultWorkspaceId(db, { companyId, projectId });
  const [workspace] = workspaceId
    ? await db
        .select()
        .from(projectWorkspaces)
        .where(and(eq(projectWorkspaces.companyId, companyId), eq(projectWorkspaces.id, workspaceId)))
    : [];

  if (!workspace || workspace.sourceType !== "local_path" || !workspace.cwd) {
    return {
      ok: false,
      reason: "project_workspace_unavailable",
      detail: "The project has no primary local-path workspace to run Floorplan against.",
    };
  }

  const repository = workspace.repoUrl ?? workspace.cwd;
  const result = await runFloorplanGeneration({ repoPath: workspace.cwd });

  if (!result.ok) {
    await svc.storeReport({
      companyId,
      projectId,
      repository,
      commitSha: null,
      floorplanVersion: FLOORPLAN_VERSION,
      generatedAt,
      ok: false,
      refusalReason: result.reason,
    });
    return { ok: false, reason: result.reason, detail: result.detail };
  }

  const report = await svc.storeReport({
    companyId,
    projectId,
    repository,
    commitSha: result.commitSha,
    floorplanVersion: FLOORPLAN_VERSION,
    generatedAt,
    ok: true,
    findings: { html: result.html },
  });
  return { ok: true, report };
}
