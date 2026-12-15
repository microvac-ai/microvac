import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { floorplanReportService, triggerFloorplanGeneration } from "../services/floorplan-report.js";
import { logActivity } from "../services/index.js";
import { logger } from "../middleware/logger.js";
import { assertCompanyAccess, getActorInfo } from "./authz.js";

/**
 * Floorplan report routes (MON-1753 tranche 1, real generation wired in
 * MON-1763): the only HTTP surface that triggers Floorplan generation or
 * reads its stored reports. `companyId` always comes from the authenticated
 * request's own company binding via `assertCompanyAccess`, never from the
 * request body.
 */
export function floorplanReportRoutes(db: Db) {
  const router = Router();
  const svc = floorplanReportService(db);

  router.get("/companies/:companyId/floorplan/reports", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    const reports = await svc.listReports(companyId, projectId);
    res.json({ reports });
  });

  router.get("/companies/:companyId/floorplan/reports/:reportId", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const report = await svc.getReport(companyId, req.params.reportId as string);
    if (!report) {
      res.status(404).json({ error: "Floorplan report not found" });
      return;
    }
    res.json(report);
  });

  router.post("/companies/:companyId/floorplan/reports", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const projectId = typeof req.body?.projectId === "string" ? req.body.projectId : undefined;
    if (!projectId) {
      res.status(400).json({ error: "projectId is required" });
      return;
    }

    const result = await triggerFloorplanGeneration(db, { companyId, projectId });

    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "floorplan_report.requested",
      entityType: "floorplan_report",
      entityId: result.ok ? result.report.id : companyId,
      details: result.ok ? { ok: true } : { ok: false, reason: result.reason },
    });

    if (!result.ok) {
      // Fail-closed by design (floorplan-report.ts): surface the machine
      // reason as a stable error code, never a fabricated report. The
      // human-readable `detail` stays server-side (operator log only,
      // same contract as archify-reports.ts) and is never sent to the
      // client. 422 signals "request understood, generation refused",
      // distinct from a validation or auth failure.
      logger.warn({ companyId, projectId, reason: result.reason, detail: result.detail }, "floorplan_report.refused");
      res.status(422).json({ error: "Floorplan generation was refused", reason: result.reason });
      return;
    }

    res.status(201).json(result.report);
  });

  return router;
}
