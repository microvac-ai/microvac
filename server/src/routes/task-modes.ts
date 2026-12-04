import { Router } from "express";
import { listTaskModes } from "../microvac/task-modes/registry.js";
import { assertCompanyAccess } from "./authz.js";

/**
 * Read-only listing of the task modes a new task of the company can take
 * (core modes plus the available plugin modes, ADR 0018). Used by the
 * new-task dialog's mode picker and the task mode badge.
 */
export function taskModeRoutes() {
  const router = Router();

  router.get("/companies/:companyId/task-modes", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json({ modes: await listTaskModes(companyId) });
  });

  return router;
}
