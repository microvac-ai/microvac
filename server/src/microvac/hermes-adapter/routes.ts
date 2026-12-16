import { Router } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import type { MicrovacHermesAdapterSettings } from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { recordInEveryCompany, type MicrovacPluginActivity } from "../settings/routes.js";
import { findHermesAdapterAffectedAgents } from "./affected-agents.js";
import { activeHermesAdapter, type HermesAdapterLifecycle } from "./lifecycle.js";

const updateEnabledSchema = z.object({ enabled: z.boolean() }).strict();

export interface HermesAdapterRouteDeps {
  lifecycle: () => HermesAdapterLifecycle | null;
  recordActivity: (activity: MicrovacPluginActivity) => Promise<void>;
  affectedAgents: () => Promise<Awaited<ReturnType<typeof findHermesAdapterAffectedAgents>>>;
}

/** Settings of the Hermes adapter plugin (ADR 0008 / ADR 0011). Instance admins only. */
export function microvacHermesAdapterRoutes(db: Db, deps?: Partial<HermesAdapterRouteDeps>) {
  const lifecycleOf = deps?.lifecycle ?? activeHermesAdapter;
  const recordActivity = deps?.recordActivity ?? recordInEveryCompany(db);
  const affectedAgentsOf = deps?.affectedAgents ?? (() => findHermesAdapterAffectedAgents(db));
  const router = Router();

  const running = (): HermesAdapterLifecycle => {
    const lifecycle = lifecycleOf();
    if (!lifecycle) throw new HttpError(503, "The Microvac kernel is not running");
    return lifecycle;
  };

  router.get("/microvac/plugins/hermes-adapter", async (req, res) => {
    assertInstanceAdmin(req);
    const lifecycle = running();
    const affectedAgents = await affectedAgentsOf();
    res.json({ ...lifecycle.describe(), affectedAgents } satisfies MicrovacHermesAdapterSettings);
  });

  router.put("/microvac/plugins/hermes-adapter/enabled", validate(updateEnabledSchema), async (req, res) => {
    assertInstanceAdmin(req);
    const lifecycle = running();
    const { enabled } = req.body as z.infer<typeof updateEnabledSchema>;
    const actor = getActorInfo(req);
    await lifecycle.setEnabled(enabled, { type: actor.actorType, id: actor.actorId });
    await recordActivity({
      actor,
      action: enabled ? "microvac.plugin.enabled" : "microvac.plugin.disabled",
      pluginId: "hermes-adapter",
      pluginName: "@paperclipai/hermes-paperclip-adapter",
      details: {},
    });
    const affectedAgents = await affectedAgentsOf();
    res.json({ ...lifecycle.describe(), affectedAgents } satisfies MicrovacHermesAdapterSettings);
  });

  return router;
}
