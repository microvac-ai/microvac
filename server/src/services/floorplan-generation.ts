// Floorplan generation orchestration — currently a fail-closed stub
// (MON-1753, tranche 1 of MON-1743). The real isolated run is MON-1754's
// job: unlike Archify's analysis (archify-analysis.ts), which runs a
// deterministic, network-isolated CLI (archify-executor.ts,
// `--unshare-all`/`--unshare-net`), Floorplan's generation step invokes an
// agent CLI (Claude Code or Codex) backed by an LLM — it needs network
// egress to that provider, a different isolation/trust model than the one
// already built for Archify. That design question is intentionally left to
// MON-1754 (a short ADR is due there before implementation), so this
// module never fabricates a map or a Health check in the meantime: every
// call refuses with the single reason below instead.
//
// This mirrors `archify-analysis.ts`'s own refusal contract exactly:
// `runArchifyAnalysis` can return `{ ok: false, reason, detail }` when a
// guarantee it claims is missing (see ArchifyExecutorRefusalReason); here
// the one claimed guarantee — "generation actually ran" — is never met yet,
// so the reason is always `not_implemented`.
import type { Db } from "@paperclipai/db";
import { floorplanReportService, type FloorplanReport } from "./floorplan-report.js";

export type FloorplanGenerationRefusalReason = "not_implemented";

export type RunFloorplanGenerationResult =
  | { ok: true; report: FloorplanReport }
  | { ok: false; reason: FloorplanGenerationRefusalReason; detail: string };

export interface RunFloorplanGenerationOptions {
  /** Must come from an authenticated, server-trusted company binding — never a client-supplied value. */
  companyId: string;
}

export async function runFloorplanGeneration(
  db: Db,
  options: RunFloorplanGenerationOptions,
): Promise<RunFloorplanGenerationResult> {
  const svc = floorplanReportService(db);
  const reason: FloorplanGenerationRefusalReason = "not_implemented";
  const detail =
    "Floorplan generation is not wired yet (MON-1754): the isolated agent-CLI run that " +
    "produces the map and Health check has not landed. Refusing instead of fabricating a report.";

  // Still store the refusal, same as a real refused run, so the route and
  // the client plugin (MON-1755) have one consistent history to read —
  // never silently dropping the attempt.
  const report = await svc.storeReport({
    companyId: options.companyId,
    repository: "unresolved",
    commitSha: null,
    floorplanVersion: "unresolved",
    generatedAt: new Date(),
    ok: false,
    refusalReason: reason,
  });
  void report;

  return { ok: false, reason, detail };
}
