// Microvac global policies (docs/microvac/global-policies.md): the
// instance-admin API under /api/microvac/global-policies. A switch is
// journaled in the policy store and written to the activity log of every
// company, as the other instance-wide Microvac changes are.

import { Router, type Request } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import type { MicrovacGlobalPolicyActor, MicrovacGlobalPolicyChange } from "@paperclipai/shared";
import { conflict } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { instanceSettingsService, logActivity } from "../../services/index.js";
import { activeGlobalPolicies, type GlobalPolicyStore } from "./store.js";

const switchSchema = z
  .object({
    enabled: z.boolean(),
    expectedRevision: z.number().int().min(0).optional(),
  })
  .strict();

const changesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  before: z.coerce.number().int().min(1).optional(),
});

export const GLOBAL_POLICY_SWITCHED_ACTION = "microvac.global_policy.switched";

export function recordGlobalPolicySwitchInEveryCompany(db: Db) {
  return async (req: Request, change: MicrovacGlobalPolicyChange) => {
    const actor = getActorInfo(req);
    const companyIds = await instanceSettingsService(db).listCompanyIds();
    await Promise.all(
      companyIds.map((companyId) =>
        logActivity(db, {
          companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: GLOBAL_POLICY_SWITCHED_ACTION,
          entityType: "microvac_global_policy",
          entityId: change.policyId,
          details: {
            enabled: change.enabled,
            previousEnabled: change.previousEnabled,
            revision: change.revision,
            changeNumber: change.number,
          },
        }),
      ),
    );
  };
}

export function microvacGlobalPolicyRoutes(
  db: Db,
  deps: {
    store?: () => GlobalPolicyStore | null;
    record?: (req: Request, change: MicrovacGlobalPolicyChange) => Promise<void>;
  } = {},
) {
  const storeOf = deps.store ?? activeGlobalPolicies;
  const record = deps.record ?? recordGlobalPolicySwitchInEveryCompany(db);
  const mounted = () => {
    const store = storeOf();
    if (!store) throw conflict("Global policies are not available on this server", { code: "global_policies_unavailable" });
    return store;
  };
  const router = Router();

  router.get("/microvac/global-policies", (req, res) => {
    assertInstanceAdmin(req);
    res.json(mounted().list());
  });

  router.get("/microvac/global-policies/changes", (req, res) => {
    assertInstanceAdmin(req);
    const query = changesQuerySchema.parse(req.query);
    res.json({ changes: mounted().changes(query) });
  });

  router.patch("/microvac/global-policies/:policyId", validate(switchSchema), async (req, res) => {
    assertInstanceAdmin(req);
    const body = req.body as z.infer<typeof switchSchema>;
    const info = getActorInfo(req);
    const actor: MicrovacGlobalPolicyActor = { type: info.actorType, id: info.actorId };
    const result = await mounted().switch(String(req.params.policyId), { ...body, actor });
    if (result.change) await record(req, result.change);
    res.json(result);
  });

  return router;
}
