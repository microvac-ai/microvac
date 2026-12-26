import { Router, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { HttpError } from "../../errors.js";
import { assertBoard, assertBoardOrAgent, assertCompanyAccess, getActorInfo } from "../../routes/authz.js";
import { logActivity } from "../../services/activity-log.js";
import type { StorageService } from "../../storage/types.js";
import { attachCoreDatabase } from "./core-port.js";

/**
 * HTTP side of the core port (ADR 0044). A plugin lists its routes; the core
 * serves them below `/companies/:companyId/<plugin id>` while the plugin runs.
 * The core checks the access before it calls the plugin, so a plugin cannot
 * forget it. The plugin validates its own body.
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

/** Mounts the routes of the running plugins, and gives the core port its database and storage. */
export function pluginRoutes(db: Db, options: { storage?: StorageService | null } = {}): Router {
  database = db;
  attachCoreDatabase(db, options.storage ?? null);
  const router = Router();
  router.use("/companies/:companyId/:pluginId", (req, res, next) => {
    const entry = served.get(req.params.pluginId as string);
    if (entry) entry.router(req, res, next);
    else next();
  });
  return router;
}
