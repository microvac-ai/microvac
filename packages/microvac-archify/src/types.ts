/**
 * Shape of an Archify report as the server's API returns it (JSON over HTTP,
 * so `Date` fields are ISO strings), mirroring `ArchifyReport` in
 * `server/src/services/archify-report.ts`.
 */
export interface ArchifyReport {
  id: string;
  companyId: string;
  projectWorkspaceId: string | null;
  repository: string;
  commitSha: string | null;
  archifyVersion: string;
  analyzedAt: string;
  ok: boolean;
  refusalReason: string | null;
  html: string | null;
  createdAt: string;
}

/**
 * Shape of a listed report (MON-1830): `GET /companies/:companyId/archify/reports`
 * never sends the stored `html` diagram, only the metadata the list renders.
 */
export interface ArchifyReportSummary {
  id: string;
  companyId: string;
  projectWorkspaceId: string | null;
  repository: string;
  commitSha: string | null;
  archifyVersion: string;
  analyzedAt: string;
  ok: boolean;
  refusalReason: string | null;
  createdAt: string;
}

/** The shape of a 422 refusal body from `POST /companies/:companyId/archify/reports`.
 * `detail` stays server-side only (MON-1690 review: internal paths/infra topology). */
export interface ArchifyAnalysisRefusal {
  error: string;
  reason: string;
}

/** Minimal fields the plugin needs from `GET /companies/:companyId/projects`. */
export interface ArchifyProject {
  id: string;
  name: string;
}

/** Minimal fields the plugin needs from `GET /projects/:id/workspaces`. */
export interface ArchifyProjectWorkspace {
  id: string;
  name: string;
  cwd: string | null;
}
