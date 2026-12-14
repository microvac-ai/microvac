// MON-1635: `GET /companies/:companyId/dashboard` — the Microvac home
// aggregation (pending-decisions/blocked counts, per-project/agent/goal
// progress, the "what happened" summary and the quota alert) and
// `PUT .../dashboard/visit` to record that the person just left the view
// (decision #7). See docs/microvac/home-dashboard.md.

import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { homeDashboardQuerySchema } from "@paperclipai/shared";
import { assertCompanyAccess, getActorInfo } from "../../routes/authz.js";
import { homeDashboardService } from "./service.js";

export function homeDashboardRoutes(db: Db) {
  const router = Router();
  const svc = homeDashboardService(db);

  router.get("/companies/:companyId/dashboard", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const query = homeDashboardQuerySchema.parse(req.query);
    const actor = getActorInfo(req);
    const userId = actor.actorType === "user" ? actor.actorId : null;
    res.json(await svc.get(companyId, userId, query));
  });

  router.put("/companies/:companyId/dashboard/visit", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const actor = getActorInfo(req);
    if (actor.actorType !== "user") {
      res.status(204).end();
      return;
    }
    await svc.recordVisit(companyId, actor.actorId);
    res.status(204).end();
  });

  return router;
}
