import { Router, type Request } from "express";
import type { Db } from "@paperclipai/db";
import { pauseProjectSchema, resumeProjectSchema, snoozeProjectSchema } from "@paperclipai/shared";
import { forbidden, notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertCompanyAccess, getActorInfo, hasCompanyAccess } from "../../routes/authz.js";
import { accessService } from "../../services/access.js";
import { heartbeatService } from "../../services/heartbeat.js";
import type { PluginWorkerManager } from "../../services/plugin-worker-manager.js";
import { projectPauseService, type ProjectPauseActor } from "./service.js";

/**
 * Manual project pause and snooze (Microvac ADR 0030). The board may always
 * pause, snooze or resume a project it can see; an agent needs
 * `projects:pause` (the CEO holds it by default), and only lifts a pause
 * another agent set.
 */
export function microvacProjectPauseRoutes(db: Db, opts: { pluginWorkerManager?: PluginWorkerManager } = {}) {
  const router = Router();
  const access = accessService(db);
  const heartbeat = heartbeatService(db, { pluginWorkerManager: opts.pluginWorkerManager });
  const svc = projectPauseService(db, { cancelRun: (runId, reason) => heartbeat.cancelRun(runId, reason) });

  async function authorize(req: Request, projectId: string): Promise<ProjectPauseActor> {
    const project = await svc.load(projectId).catch(() => null);
    if (!project || !hasCompanyAccess(req, project.companyId)) throw notFound("Project not found");
    assertCompanyAccess(req, project.companyId);
    const resource = { type: "project" as const, companyId: project.companyId, projectId: project.id };
    const read = await access.decide({ actor: req.actor, action: "project:read", resource });
    if (!read.allowed) throw notFound("Project not found");
    const actor = getActorInfo(req);
    if (actor.actorType === "agent") {
      const decision = await access.decide({ actor: req.actor, action: "projects:pause", resource });
      if (!decision.allowed) {
        throw forbidden("Pausing a project needs the projects:pause permission (the CEO holds it by default).", {
          code: "permission_denied", permission: "projects:pause",
        });
      }
      return { type: "agent", id: actor.agentId ?? actor.actorId, runId: actor.runId };
    }
    return { type: "user", id: actor.actorId };
  }

  router.post("/projects/:id/pause", validate(pauseProjectSchema), async (req, res) => {
    const actor = await authorize(req, req.params.id as string);
    const { project, stoppedRunIds } = await svc.pause(req.params.id as string, actor, req.body);
    res.json({ project, stoppedRunIds });
  });

  router.post("/projects/:id/snooze", validate(snoozeProjectSchema), async (req, res) => {
    const actor = await authorize(req, req.params.id as string);
    const { project, stoppedRunIds } = await svc.snooze(req.params.id as string, actor, req.body);
    res.json({ project, stoppedRunIds });
  });

  router.post("/projects/:id/resume", validate(resumeProjectSchema), async (req, res) => {
    const actor = await authorize(req, req.params.id as string);
    const project = await svc.resume(req.params.id as string, actor);
    res.json({ project });
  });

  return router;
}
