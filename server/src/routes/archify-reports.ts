import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { runArchifyAnalysis } from "../services/archify-analysis.js";
import { archifyReportService } from "../services/archify-report.js";
import { logActivity } from "../services/index.js";
import { assertCompanyAccess, getActorInfo } from "./authz.js";

/**
 * Archify report routes (MON-1484, tranche 3 of MON-1449): the only HTTP
 * surface that triggers an Archify analysis or reads its stored reports.
 * `companyId` always comes from the authenticated request's own company
 * binding via `assertCompanyAccess`, never from the request body — the
 * orchestration layer (`runArchifyAnalysis`) requires exactly that and
 * refuses a client-supplied id or path (see archify-trusted-root.ts).
 */
export function archifyReportRoutes(db: Db) {
  const router = Router();
  const svc = archifyReportService(db);

  router.get("/companies/:companyId/archify/reports", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const reports = await svc.listReports(companyId);
    res.json({ reports });
  });

  router.get("/companies/:companyId/archify/reports/:reportId", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const report = await svc.getReport(companyId, req.params.reportId as string);
    if (!report) {
      res.status(404).json({ error: "Archify report not found" });
      return;
    }
    res.json(report);
  });

  router.post("/companies/:companyId/archify/reports", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);

    const result = await runArchifyAnalysis(db, { companyId });

    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "archify_report.requested",
      entityType: "archify_report",
      entityId: result.ok ? result.report.id : companyId,
      details: result.ok ? { ok: true } : { ok: false, reason: result.reason },
    });

    if (!result.ok) {
      // Fail-closed by design (archify-analysis.ts): surface the machine
      // reason as a stable error code plus a human-readable detail, never a
      // fabricated report. 422 signals "request understood, analysis
      // refused", distinct from a validation or auth failure.
      res.status(422).json({ error: "Archify analysis was refused", reason: result.reason, detail: result.detail });
      return;
    }

    res.status(201).json(result.report);
  });

  return router;
}
