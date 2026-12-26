import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import { pluginDisplayName, type MicrovacCompanyPlugin } from "@paperclipai/shared";
import { HttpError, notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertBoard, assertBoardOrAgent, assertCompanyAccess, getActorInfo } from "../../routes/authz.js";
import { logActivity } from "../../services/activity-log.js";
import type { StorageService } from "../../storage/types.js";
import { activeCompanyPlugins } from "./company-plugins.js";
import { attachCoreDatabase } from "./core-port.js";

/**
 * HTTP side of the core port (ADR 0044). A plugin lists its routes; the core
 * serves them below `/companies/:companyId/<plugin id>` while the plugin runs.
 * The core checks the access, and that the company did not switch the plugin
 * off, before it calls the plugin: a plugin cannot forget it. The plugin validates its own body.
 */

export type PluginActor = { type: "agent"; agentId: string } | { type: "board"; userId: string };

export interface PluginRequest {
  companyId: string;
  params: Record<string, string>;
  query: Record<string, unknown>;
  body: unknown;
  actor: PluginActor;
  /** Writes `<plugin id>.<action>` in the activity log, in the name of the caller. */
  log(action: string, entry: { entityType?: string; entityId?: string; details?: Record<string, unknown> }): Promise<void>;
}

export interface PluginRoute {
  method: "get" | "post" | "put" | "patch" | "delete";
  /** Path below the plugin's own prefix, e.g. `/settings`. */
  path: string;
  /** Who can call it, on top of the access to the company. */
  access: "company" | "boardOrAgent" | "board";
  run(request: PluginRequest): Promise<unknown>;
}

const served = new Map<string, { router: Router }>();
let database: Db | null = null;

/** A plugin error with an HTTP `status` and a `code` keeps both in the answer. */
function asHttpError(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof HttpError) return error;
  const { status, code } = error as Error & { status?: unknown; code?: unknown };
  if (typeof code !== "string" || typeof status !== "number" || status < 400 || status > 599) return error;
  return new HttpError(status, error.message, { code });
}

function checkAccess(req: Request, companyId: string, access: PluginRoute["access"]): void {
  assertCompanyAccess(req, companyId);
  if (access === "board") assertBoard(req);
  if (access === "boardOrAgent") assertBoardOrAgent(req);
}

function pluginRequest(pluginId: string, companyId: string, req: Request): PluginRequest {
  const actor = getActorInfo(req);
  return {
    companyId,
    params: req.params as Record<string, string>,
    query: req.query,
    body: req.body,
    actor: actor.actorType === "agent" && actor.agentId ? { type: "agent", agentId: actor.agentId } : { type: "board", userId: actor.actorId },
    async log(action, entry) {
      if (!database) throw new Error("The core port has no database yet");
      await logActivity(database, {
        companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        action: `${pluginId}.${action}`,
        entityType: entry.entityType ?? "company",
        entityId: entry.entityId ?? companyId,
        details: entry.details,
      });
    },
  };
}

/** Serves `routes` for `pluginId` until the returned function runs (the plugin's effect). */
export function servePluginRoutes(pluginId: string, routes: readonly PluginRoute[]): () => void {
  const router = Router({ mergeParams: true });
  for (const route of routes) {
    router[route.method](route.path, async (req: Request, res: Response) => {
      const companyId = req.params.companyId as string;
      checkAccess(req, companyId, route.access);
      try {
        res.json(await route.run(pluginRequest(pluginId, companyId, req)));
      } catch (error) {
        throw asHttpError(error);
      }
    });
  }
  const entry = { router };
  served.set(pluginId, entry);
  return () => {
    if (served.get(pluginId) === entry) served.delete(pluginId);
  };
}

/** The running plugins a company can switch off for itself: the ones the core serves. */
async function companyPlugins(companyId: string): Promise<MicrovacCompanyPlugin[]> {
  const off = (await activeCompanyPlugins()?.off(companyId)) ?? [];
  return [...served.keys()].sort().map((id) => {
    const name = `@microvac/plugin-${id}`;
    return { id, name, displayName: pluginDisplayName(name), enabled: !off.includes(id) };
  });
}

const switchSchema = z.object({ enabled: z.boolean() }).strict();

function companyPluginRoutes(db: Db): Router {
  const router = Router();
  router.get("/companies/:companyId/microvac-plugins", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await companyPlugins(companyId));
  });
  router.put("/companies/:companyId/microvac-plugins/:pluginId", validate(switchSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    const pluginId = req.params.pluginId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    const choices = activeCompanyPlugins();
    if (!choices || !served.has(pluginId)) throw notFound("Plugin not found");
    const { enabled } = req.body as z.infer<typeof switchSchema>;
    await choices.setEnabled(companyId, pluginId, enabled);
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action: enabled ? "microvac.plugin.company_enabled" : "microvac.plugin.company_disabled",
      entityType: "microvac_plugin",
      entityId: pluginId,
      details: { pluginName: `@microvac/plugin-${pluginId}` },
    });
    res.json(await companyPlugins(companyId));
  });
  return router;
}

/** Mounts the routes of the running plugins, and gives the core port its database and storage. */
export function pluginRoutes(db: Db, options: { storage?: StorageService | null } = {}): Router {
  database = db;
  attachCoreDatabase(db, options.storage ?? null);
  const router = Router();
  router.use(companyPluginRoutes(db));
  router.use("/companies/:companyId/:pluginId", async (req, res, next) => {
    const { companyId, pluginId } = req.params as { companyId: string; pluginId: string };
    const entry = served.get(pluginId);
    if (!entry) return next();
    assertCompanyAccess(req, companyId);
    const off = (await activeCompanyPlugins()?.off(companyId)) ?? [];
    if (off.includes(pluginId)) throw new HttpError(404, "This plugin is off for this company", { code: "plugin_off" });
    // A request that passed this check finishes, even when the plugin is switched off meanwhile.
    entry.router(req, res, next);
  });
  return router;
}
