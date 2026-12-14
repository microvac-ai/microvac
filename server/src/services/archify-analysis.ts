/**
 * Orchestrates one Archify analysis end to end (MON-1762, thin plugin): look
 * up the target project workspace's local git checkout, run Archify's own
 * CLI against a disposable detached worktree of it (`archify-run.ts`, no
 * sandbox), and persist the resulting report scoped to its company.
 * A refusal is stored with its machine reason, never fabricating a report.
 */
import { eq } from "drizzle-orm";
import { projectWorkspaces, type Db } from "@paperclipai/db";
import { archifyReportService, type ArchifyReport } from "./archify-report.js";
import { ARCHIFY_VERSION, ArchifyRunRefusalError, runArchifyOnWorkspace } from "./archify-run.js";

export type ArchifyAnalysisResult =
  | { ok: true; report: ArchifyReport }
  | { ok: false; reason: string; detail: string };

export async function runArchifyAnalysis(
  db: Db,
  { companyId, projectWorkspaceId }: { companyId: string; projectWorkspaceId: string },
): Promise<ArchifyAnalysisResult> {
  const reportService = archifyReportService(db);
  const analyzedAt = new Date();

  const [workspace] = await db
    .select()
    .from(projectWorkspaces)
    .where(eq(projectWorkspaces.id, projectWorkspaceId))
    .limit(1);

  if (!workspace || workspace.companyId !== companyId) {
    const detail = `project workspace ${projectWorkspaceId} not found in company ${companyId}`;
    await reportService.storeReport({
      companyId,
      projectWorkspaceId,
      repository: "unknown",
      commitSha: null,
      archifyVersion: ARCHIFY_VERSION,
      analyzedAt,
      ok: false,
      refusalReason: "workspace_not_found",
    });
    return { ok: false, reason: "workspace_not_found", detail };
  }

  if (!workspace.cwd) {
    const detail = `project workspace ${projectWorkspaceId} has no local git checkout (cwd)`;
    await reportService.storeReport({
      companyId,
      projectWorkspaceId,
      repository: workspace.repoUrl ?? workspace.name,
      commitSha: null,
      archifyVersion: ARCHIFY_VERSION,
      analyzedAt,
      ok: false,
      refusalReason: "no_local_checkout",
    });
    return { ok: false, reason: "no_local_checkout", detail };
  }

  try {
    const { commitSha, html } = await runArchifyOnWorkspace(workspace.cwd);
    const report = await reportService.storeReport({
      companyId,
      projectWorkspaceId,
      repository: workspace.repoUrl ?? workspace.cwd,
      commitSha,
      archifyVersion: ARCHIFY_VERSION,
      analyzedAt,
      ok: true,
      html,
    });
    return { ok: true, report };
  } catch (err) {
    const reason = err instanceof ArchifyRunRefusalError ? err.reason : "unexpected_error";
    const detail = err instanceof Error ? err.message : String(err);
    await reportService.storeReport({
      companyId,
      projectWorkspaceId,
      repository: workspace.repoUrl ?? workspace.cwd,
      commitSha: null,
      archifyVersion: ARCHIFY_VERSION,
      analyzedAt,
      ok: false,
      refusalReason: reason,
    });
    return { ok: false, reason, detail };
  }
}
