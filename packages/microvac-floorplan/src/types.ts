/**
 * Shape of a Floorplan report as the server's API returns it (JSON over
 * HTTP, so `Date` fields are ISO strings), mirroring `FloorplanReport` in
 * `server/src/services/floorplan-report.ts`. `findings.html` is the
 * self-contained map Floorplan itself produced (`floorplan/index.html`).
 */
export interface FloorplanReport {
  id: string;
  companyId: string;
  projectId: string | null;
  repository: string;
  commitSha: string | null;
  floorplanVersion: string;
  generatedAt: string;
  ok: boolean;
  refusalReason: string | null;
  findings: { html: string } | null;
  createdAt: string;
}

/** A company's project, the minimal shape this plugin needs for its selector. */
export interface FloorplanProjectOption {
  id: string;
  name: string;
}

/** The shape of a 422 refusal body from `POST /companies/:companyId/floorplan/reports`.
 * `detail` stays server-side only, same contract as Archify's reports. */
export interface FloorplanGenerationRefusal {
  error: string;
  reason: string;
}
