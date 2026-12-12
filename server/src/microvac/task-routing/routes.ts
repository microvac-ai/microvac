import { Router, type Request } from "express";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { agents, projects, type Db } from "@paperclipai/db";
import { conflict, forbidden, notFound, unprocessable } from "../../errors.js";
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
 * decision model and choose the models agents run on. The same goes for an
 * agent's reserved projects (ADR 0021), edited on the agent page.
 */

const allowlistEntrySchema = z
  .object({
    model: z.string().trim().min(1).max(200),
    effort: z.string().trim().min(1).max(40).nullable(),
    /** The provider the model runs on (e.g. `anthropic`, `openai-codex`): sent to the adapter, and whose quota is checked. */
    provider: z.string().trim().min(1).max(64).optional(),
    whenToUse: z.string().trim().max(1000).optional(),
    /** The only agents the entry may be chosen for; absent or empty: every agent (MON-1613). */
    agentIds: z.array(z.string().uuid()).max(100).optional(),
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
    reservedProjects: z.boolean().default(true),
    /** ADR 0025: the project first, then the agent; or both in one call. */
    decisionOrder: z.enum(["project-first", "together"]).default("project-first"),
    /** Agents whose own model routing never changes (MON-1368). */
    pinnedModelAgentIds: z.array(z.string().uuid()).max(100).default([]),
    /** Used percent of a provider's quota from which routing avoids its models. */
    quotaLimit: z.number().min(1).max(100).default(90),
    /** Also choose the run settings of a task created already assigned to an agent (MON-1664). */
    routeModelForAssigned: z.boolean().default(true),
  })
  .strict();

export const reservedProjectsSchema = z.object({ projectIds: z.array(z.string().uuid()).max(100) }).strict();

export type TaskRoutingSettings = z.infer<typeof taskRoutingSettingsSchema>;

export const DEFAULT_TASK_ROUTING_SETTINGS: TaskRoutingSettings = {
  enabled: false,
  minProbability: 0.7,
  minMargin: 0.15,
  hesitation: "decision-card",
  fallbackAgentId: null,
  allowlist: [],
  projectRouting: true,
  reservedProjects: true,
  decisionOrder: "project-first",
  pinnedModelAgentIds: [],
  quotaLimit: 90,
  routeModelForAssigned: true,
};

export interface TaskRoutingScope {
  /** The agent's name, or null when it is not one of the company's agents. */
  agentName(companyId: string, agentId: string): Promise<string | null>;
  /** The ids among `projectIds` that are projects of the company. */
  projectIds(companyId: string, projectIds: string[]): Promise<string[]>;
}

function databaseScope(db: Db): TaskRoutingScope {
  return {
    async agentName(companyId, agentId) {
      const rows = await db
        .select({ name: agents.name })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)))
        .limit(1);
      return rows[0]?.name ?? null;
    },
    async projectIds(companyId, projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.companyId, companyId), inArray(projects.id, projectIds)));
      return rows.map((row) => row.id);
    },
  };
}

export interface TaskRoutingRoutesDeps {
  store?: () => TaskRoutingSettingsStore | null;
  canManage?: (req: Request, companyId: string) => Promise<boolean>;
  /** False in tests: do not hand this database to the kernel's task routing port. */
  attachPort?: boolean;
  scope?: TaskRoutingScope;
}

export function microvacTaskRoutingRoutes(db: Db, deps: TaskRoutingRoutesDeps = {}) {
  if (deps.attachPort !== false) attachTaskRoutingDatabase(db, { heartbeat: heartbeatService(db) });
  const storeOf = deps.store ?? activeTaskRoutingStore;
  const canManage = deps.canManage ?? ((req: Request, companyId: string) => canManageAiConnections(db, req, companyId));
  const scope = deps.scope ?? databaseScope(db);
  const running = () => {
    const store = storeOf();
    if (!store) throw conflict("Task routing is off on this instance", { code: "task_routing_disabled" });
    return store;
  };
  const router = Router();

  router.get("/companies/:companyId/microvac/task-routing", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const { reservations: _reservations, ...stored } = (await running().get(companyId)) ?? {};
    res.json({
      settings: { ...DEFAULT_TASK_ROUTING_SETTINGS, ...stored },
      canManage: req.actor.type === "board" ? await canManage(req, companyId) : false,
    });
  });

  router.put("/companies/:companyId/microvac/task-routing", validate(taskRoutingSettingsSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    if (!(await canManage(req, companyId))) throw forbidden("Manage connections permission is required");
    const settings = req.body as TaskRoutingSettings;
    // Reservations are edited per agent: keep them.
    await running().update(companyId, settings);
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
        reservedProjects: settings.reservedProjects,
        decisionOrder: settings.decisionOrder,
        pinnedModelAgentIds: settings.pinnedModelAgentIds,
        quotaLimit: settings.quotaLimit,
        routeModelForAssigned: settings.routeModelForAssigned,
      },
    });
    res.json({ settings, canManage: true });
  });

  const reservedPath = "/companies/:companyId/microvac/task-routing/agents/:agentId/reserved-projects";

  router.get(reservedPath, async (req, res) => {
    const companyId = req.params.companyId as string;
    const agentId = req.params.agentId as string;
    assertCompanyAccess(req, companyId);
    const store = running();
    const stored = await store.get(companyId);
    res.json({
      projectIds: await store.reservedProjects(companyId, agentId),
      enabled: stored?.reservedProjects !== false,
      canManage: req.actor.type === "board" ? await canManage(req, companyId) : false,
    });
  });

  router.put(reservedPath, validate(reservedProjectsSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    const agentId = req.params.agentId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    if (!(await canManage(req, companyId))) throw forbidden("Manage connections permission is required");
    const agentName = await scope.agentName(companyId, agentId);
    if (!agentName) throw notFound("Agent not found");
    const requested = [...new Set((req.body as z.infer<typeof reservedProjectsSchema>).projectIds)];
    const known = new Set(await scope.projectIds(companyId, requested));
    const unknown = requested.filter((id) => !known.has(id));
    if (unknown.length > 0) throw unprocessable("Unknown projects", { code: "unknown_projects", projectIds: unknown });
    const store = running();
    const previous = await store.reservedProjects(companyId, agentId);
    await store.setReservedProjects(companyId, agentId, requested);
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action: "task_routing.reserved_projects_updated",
      entityType: "agent",
      entityId: agentId,
      details: { projectIds: requested, _previous: { projectIds: previous } },
    });
    res.json({ projectIds: requested, enabled: (await store.get(companyId))?.reservedProjects !== false, canManage: true });
  });

  return router;
}
