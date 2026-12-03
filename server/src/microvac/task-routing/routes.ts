import { Router, type Request } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import { conflict, forbidden } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { canManageAiConnections } from "../../routes/ai-connections.js";
import { assertBoard, assertCompanyAccess, getActorInfo } from "../../routes/authz.js";
import { logActivity } from "../../services/activity-log.js";
import { heartbeatService } from "../../services/heartbeat.js";
import { attachTaskRoutingDatabase } from "./port.js";
import { activeTaskRoutingStore, type TaskRoutingSettingsStore } from "./settings-store.js";

/**
 * Per-company settings of the task routing plugin (Settings › Plugins ›
 * Task routing). Reading needs company access; changing them needs the
 * right to manage the company's AI connections, since they spend the
 * decision model and choose the models agents run on.
 */

const allowlistEntrySchema = z
  .object({
    model: z.string().trim().min(1).max(200),
    effort: z.string().trim().min(1).max(40).nullable(),
    whenToUse: z.string().trim().max(1000).optional(),
  })
  .strict();

export const taskRoutingSettingsSchema = z
  .object({
    enabled: z.boolean(),
    minProbability: z.number().min(0).max(1),
    minMargin: z.number().min(0).max(1),
    hesitation: z.enum(["decision-card", "fallback-agent"]),
    fallbackAgentId: z.string().uuid().nullable(),
    allowlist: z.array(allowlistEntrySchema).max(19),
    projectRouting: z.boolean(),
  })
  .strict();

export type TaskRoutingSettings = z.infer<typeof taskRoutingSettingsSchema>;

export const DEFAULT_TASK_ROUTING_SETTINGS: TaskRoutingSettings = {
  enabled: false,
  minProbability: 0.7,
  minMargin: 0.15,
  hesitation: "decision-card",
  fallbackAgentId: null,
  allowlist: [],
  projectRouting: true,
};

export interface TaskRoutingRoutesDeps {
  store?: () => TaskRoutingSettingsStore | null;
  canManage?: (req: Request, companyId: string) => Promise<boolean>;
  /** False in tests: do not hand this database to the kernel's task routing port. */
  attachPort?: boolean;
}

export function microvacTaskRoutingRoutes(db: Db, deps: TaskRoutingRoutesDeps = {}) {
  if (deps.attachPort !== false) attachTaskRoutingDatabase(db, { heartbeat: heartbeatService(db) });
  const storeOf = deps.store ?? activeTaskRoutingStore;
  const canManage = deps.canManage ?? ((req: Request, companyId: string) => canManageAiConnections(db, req, companyId));
  const running = () => {
    const store = storeOf();
    if (!store) throw conflict("Task routing is off on this instance", { code: "task_routing_disabled" });
    return store;
  };
  const router = Router();

  router.get("/companies/:companyId/microvac/task-routing", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const stored = await running().get(companyId);
    res.json({
      settings: { ...DEFAULT_TASK_ROUTING_SETTINGS, ...(stored ?? {}) },
      canManage: req.actor.type === "board" ? await canManage(req, companyId) : false,
    });
  });

  router.put("/companies/:companyId/microvac/task-routing", validate(taskRoutingSettingsSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    if (!(await canManage(req, companyId))) throw forbidden("Manage connections permission is required");
    const settings = req.body as TaskRoutingSettings;
    await running().set(companyId, settings);
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action: "task_routing.settings_updated",
      entityType: "company",
      entityId: companyId,
      details: {
        enabled: settings.enabled,
        hesitation: settings.hesitation,
        allowlistSize: settings.allowlist.length,
        projectRouting: settings.projectRouting,
      },
    });
    res.json({ settings, canManage: true });
  });

  return router;
}
