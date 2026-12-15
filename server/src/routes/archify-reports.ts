import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { runArchifyAnalysis } from "../services/archify-analysis.js";
import { archifyReportService } from "../services/archify-report.js";
import { logActivity } from "../services/index.js";
import { logger } from "../middleware/logger.js";
import { assertCompanyAccess, getActorInfo } from "./authz.js";

/**
 * Archify report routes (MON-1484, refaites en plugin fin par MON-1762):
 * the only HTTP surface that triggers an Archify analysis or reads its
 * stored reports. `companyId` always comes from the authenticated request's
 * own company binding via `assertCompanyAccess`, never from the request
 * body; `projectWorkspaceId` names which project's local git checkout to
 * analyze and is checked against that company by `runArchifyAnalysis`.
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function archifyReportRoutes(db: Db) {
  const router = Router();
  const svc = archifyReportService(db);

  router.get("/companies/:companyId/archify/reports", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const reports = await svc.listReports(companyId);
    res.json({ reports });
  });

  // The project page shortcut (MON-1803): the newest successful report of a
  // project, without its HTML (the button only needs the id). Its own path,
  // not `/archify/reports/latest`, which `:reportId` below would answer.
  router.get("/companies/:companyId/archify/latest-report", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : "";
    if (!UUID_PATTERN.test(projectId)) {
      res.status(400).json({ error: "projectId must be a project id" });
      return;
    }
    const report = await svc.latestOkReportForProject(companyId, projectId);
    if (!report) {
      res.json({ report: null });
      return;
    }
    const { html: _html, ...summary } = report;
    res.json({ report: summary });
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

    const projectWorkspaceId = req.body?.projectWorkspaceId as string | undefined;
    if (!projectWorkspaceId) {
      res.status(400).json({ error: "projectWorkspaceId is required" });
      return;
    }

    const result = await runArchifyAnalysis(db, { companyId, projectWorkspaceId });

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
      // reason as a stable error code, never a fabricated report. The
      // human-readable `detail` routinely carries server-internal paths
      // (worktree/tmp directories, binary install paths — see
      // archify-run.ts); it stays server-side (operator log only,
      // MON-1690 review) and is never sent to the client. 422 signals
      // "request understood, analysis refused", distinct from a validation
      // or auth failure.
      logger.warn({ companyId, reason: result.reason, detail: result.detail }, "archify_report.refused");
      res.status(422).json({ error: "Archify analysis was refused", reason: result.reason });
      return;
    }

    res.status(201).json(result.report);
  });

  return router;
}
