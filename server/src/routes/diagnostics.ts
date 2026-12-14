import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { assertCompanyAccess } from "./authz.js";
import { diagnosticsService } from "../services/diagnostics.js";

/**
 * MON-1727: a machine-readable diagnostics surface for monitoring/ops
 * tooling, distinct from the UI-facing `/companies/:companyId/dashboard`
 * summary. Starts with the agents-at-daily-cap signal (MON-1670 / MON-1679);
 * future diagnostics signals get their own sub-path here.
 */
export function diagnosticsRoutes(db: Db) {
  const router = Router();
  const svc = diagnosticsService(db);

  router.get("/companies/:companyId/diagnostics/agents-at-daily-cap", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.agentsAtDailyCapWithPendingWork(companyId));
  });

  return router;
}
