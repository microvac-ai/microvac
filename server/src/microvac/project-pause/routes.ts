import { Router, type Request } from "express";
import type { Db } from "@paperclipai/db";
import { pauseProjectSchema, projectReopenRequestSchema, resumeProjectSchema, snoozeProjectSchema } from "@paperclipai/shared";
import { conflict, forbidden, notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertCompanyAccess, getActorInfo, hasCompanyAccess } from "../../routes/authz.js";
import { accessService } from "../../services/access.js";
import { logActivity } from "../../services/activity-log.js";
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

  async function authorizeRead(req: Request, projectId: string) {
    const project = await svc.load(projectId).catch(() => null);
    if (!project || !hasCompanyAccess(req, project.companyId)) throw notFound("Project not found");
    assertCompanyAccess(req, project.companyId);
    const resource = { type: "project" as const, companyId: project.companyId, projectId: project.id };
    const read = await access.decide({ actor: req.actor, action: "project:read", resource });
    if (!read.allowed) throw notFound("Project not found");
    return { project, resource };
  }

  async function authorize(req: Request, projectId: string): Promise<ProjectPauseActor> {
    const { resource } = await authorizeRead(req, projectId);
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

  /**
   * Reopen request: an agent cannot lift a pause a person set, so it asks.
   * Any actor who can see the project may ask; one pending card per project.
   */
  router.post("/projects/:id/reopen-request", validate(projectReopenRequestSchema), async (req, res) => {
    const { project } = await authorizeRead(req, req.params.id as string);
    if (project.pauseReason !== "manual" || !project.pausedAt) throw conflict("This project is not paused.");
    const actor = getActorInfo(req);
    const agentId = actor.actorType === "agent" ? actor.agentId ?? actor.actorId : null;
    const approval = await svc.askToResume(project.id, req.body.reason, agentId);
    if (approval && !agentId) {
      await logActivity(db, {
        companyId: project.companyId, actorType: "user", actorId: actor.actorId,
        action: "project.reopen_requested", entityType: "project", entityId: project.id,
        details: { name: project.name, reason: req.body.reason, approvalId: approval.id },
      });
    }
    res.status(approval ? 201 : 200).json({ approval, alreadyPending: approval === null });
  });

  return router;
}
