/**
 * Shape of an Archify report as the server's API returns it (JSON over HTTP,
 * so `Date` fields are ISO strings), mirroring `ArchifyReport` in
 * `server/src/services/archify-report.ts`.
 */
export interface ArchifyReport {
  id: string;
  companyId: string;
  repository: string;
  commitSha: string | null;
  archifyVersion: string;
  analyzedAt: string;
  ok: boolean;
  refusalReason: string | null;
  findings: unknown;
  createdAt: string;
}

/** The shape of a 422 refusal body from `POST /companies/:companyId/archify/reports`.
 * `detail` stays server-side only (MON-1690 review: internal paths/infra topology). */
export interface ArchifyAnalysisRefusal {
  error: string;
  reason: string;
}
