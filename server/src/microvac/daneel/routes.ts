import { Router } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import type { MicrovacDaneelStatus } from "@paperclipai/shared";
import { forbidden } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertCompanyAccess, assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import type { ConfigService } from "../config/service.js";
import { activeDaneel } from "./plugin.js";
import { DaneelService, databaseDaneelAgents } from "./service.js";

/**
 * REST face of the Daneel plugin (ADR 0013): the company's Daneel setup, read
 * by its members and agents (Daneel reads `codeChangeAssignee`, the Blocked
 * page reads its "Report to agent" target), and provisioning, for a human
 * instance admin only.
 */

const provisionSchema = z.object({ adapterType: z.string().trim().min(1).max(100).optional() }).strict();

export function microvacDaneelRoutes(db: Db, deps: { service?: DaneelService; config: () => ConfigService }) {
  const service = deps.service ?? new DaneelService({ daneel: activeDaneel, agents: databaseDaneelAgents(db), config: deps.config });
  const router = Router();

  router.get("/microvac/daneel/companies/:companyId", async (req, res) => {
    const companyId = String(req.params.companyId);
    assertCompanyAccess(req, companyId);
    res.json((await service.status(companyId)) satisfies MicrovacDaneelStatus);
  });

  router.post("/microvac/daneel/companies/:companyId/provision", validate(provisionSchema), async (req, res) => {
    assertInstanceAdmin(req);
    if (req.actor.type !== "board") throw forbidden("Only a human provisions Daneel");
    const companyId = String(req.params.companyId);
    const userId = getActorInfo(req).actorId;
    const { adapterType } = req.body as z.infer<typeof provisionSchema>;
    const result = await service.provision(companyId, { type: "user", id: userId }, { adapterType });
    res.status(result.created ? 201 : 200).json(result.status satisfies MicrovacDaneelStatus);
  });

  return router;
}
