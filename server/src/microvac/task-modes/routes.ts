import { Router } from "express";
import type { TaskModeListing } from "@paperclipai/shared";
import { assertCompanyAccess } from "../../routes/authz.js";
import { listTaskModes } from "./registry.js";

/**
 * The modes a new task of the company can take (ADR 0018): the core modes,
 * then the modes of the plugins active for the company. Read by the new-task
 * dialog and by agents choosing a mode.
 */
export function microvacTaskModeRoutes() {
  const router = Router();
  router.get("/microvac/task-modes/companies/:companyId", async (req, res) => {
    const companyId = String(req.params.companyId);
    assertCompanyAccess(req, companyId);
    res.json({ modes: (await listTaskModes(companyId)) satisfies TaskModeListing[] });
  });
  return router;
}
