// Microvac core updates (ADR 0012): the instance-admin API under
// /api/microvac/updates. Mutations are written to the activity log of every
// company, as the other instance-wide Microvac changes are.

import { Router, type Request } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import { MICROVAC_UPDATE_CHANNELS, type MicrovacUpdateStatus } from "@paperclipai/shared";
import { conflict } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { instanceSettingsService, logActivity } from "../../services/index.js";
import { activeCoreUpdates, type MicrovacCoreUpdates } from "./service.js";

const settingsSchema = z
  .object({
    channel: z.enum(MICROVAC_UPDATE_CHANNELS as unknown as ["stable", "beta"]).optional(),
    autoUpdate: z.boolean().optional(),
    window: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM").optional(),
    notifyPush: z.boolean().optional(),
  })
  .strict();

// Going back loses the data created since the backup: the admin acknowledges it.
const rollbackSchema = z.object({ acknowledgeDataLoss: z.literal(true) }).strict();
const restoreSchema = z.object({ version: z.string().min(1).max(64), acknowledgeDataLoss: z.literal(true) }).strict();

export type CoreUpdateAction =
  | "microvac.core_update.started"
  | "microvac.core_update.forced"
  | "microvac.core_update.cancelled"
  | "microvac.core_update.rollback_started"
  | "microvac.core_update.restore_started"
  | "microvac.core_update.settings_updated";

export function recordCoreUpdateInEveryCompany(db: Db) {
  return async (req: Request, action: CoreUpdateAction, details: Record<string, unknown>) => {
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
          action,
          entityType: "microvac_core",
          entityId: "core",
          details,
        }),
      ),
    );
  };
}

export function microvacUpdatesRoutes(
  db: Db,
  deps: {
    updates?: () => MicrovacCoreUpdates | null;
    record?: (req: Request, action: CoreUpdateAction, details: Record<string, unknown>) => Promise<void>;
  } = {},
) {
  const updatesOf = deps.updates ?? activeCoreUpdates;
  const record = deps.record ?? recordCoreUpdateInEveryCompany(db);
  const running = () => {
    const updates = updatesOf();
    if (!updates) throw conflict("Core updates are not available on this server", { code: "core_updates_unavailable" });
    return updates;
  };
  const router = Router();
  const runOf = (status: MicrovacUpdateStatus) => ({ runId: status.run?.id ?? null, from: status.run?.fromVersion ?? null, to: status.run?.targetVersion ?? null });

  router.get("/microvac/updates", async (req, res) => {
    assertInstanceAdmin(req);
    res.json(await running().status());
  });

  router.post("/microvac/updates/check", async (req, res) => {
    assertInstanceAdmin(req);
    res.json(await running().check());
  });

  router.post("/microvac/updates/apply", async (req, res) => {
    assertInstanceAdmin(req);
    const status = await running().apply({ trigger: "manual" });
    await record(req, "microvac.core_update.started", { ...runOf(status), state: status.run?.state ?? null });
    res.status(202).json(status);
  });

  router.post("/microvac/updates/force", async (req, res) => {
    assertInstanceAdmin(req);
    const status = await running().force();
    await record(req, "microvac.core_update.forced", runOf(status));
    res.status(202).json(status);
  });

  router.post("/microvac/updates/cancel", async (req, res) => {
    assertInstanceAdmin(req);
    const status = await running().cancel();
    await record(req, "microvac.core_update.cancelled", runOf(status));
    res.json(status);
  });

  router.post("/microvac/updates/rollback", validate(rollbackSchema), async (req, res) => {
    assertInstanceAdmin(req);
    const status = await running().rollback();
    await record(req, "microvac.core_update.rollback_started", runOf(status));
    res.status(202).json(status);
  });

  router.post("/microvac/updates/restore", validate(restoreSchema), async (req, res) => {
    assertInstanceAdmin(req);
    const { version } = req.body as z.infer<typeof restoreSchema>;
    const status = await running().restore(version);
    await record(req, "microvac.core_update.restore_started", runOf(status));
    res.status(202).json(status);
  });

  router.patch("/microvac/updates/settings", validate(settingsSchema), async (req, res) => {
    assertInstanceAdmin(req);
    const patch = req.body as z.infer<typeof settingsSchema>;
    const status = await running().updateSettings(patch);
    await record(req, "microvac.core_update.settings_updated", { changed: Object.keys(patch).sort(), ...patch });
    res.json(status);
  });

  return router;
}
