import { Router, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  createProjectFutureMilestoneSchema,
  reorderProjectFutureMilestonesSchema,
  updateProjectFutureMilestoneSchema,
} from "@paperclipai/shared";
import { validate } from "../middleware/validate.js";
import {
  accessService,
  logActivity,
  projectFutureMilestoneService,
  projectService,
  requireProjectFutureMilestone,
} from "../services/index.js";
import { getAccessibleResource, getActorInfo } from "./authz.js";

// Same access guard shape as summary-slots.ts and projects.ts: read access
// gates visibility, project:write_workspace gates mutations. Routes are
// nested under a project so every milestone operation first resolves and
// authorizes the owning project.
export function projectFutureMilestoneRoutes(db: Db) {
  const router = Router();
  const svc = projectFutureMilestoneService(db);
  const projects = projectService(db);
  const access = accessService(db);

  async function assertReadAllowed(req: Request, res: Response, project: { id: string; companyId: string }) {
    const decision = await access.decide({
      actor: req.actor,
      action: "project:read",
      resource: { type: "project", companyId: project.companyId, projectId: project.id },
    });
    if (decision.allowed) return true;
    res.status(404).json({ error: "Project not found" });
    return false;
  }

  async function assertWriteAllowed(req: Request, res: Response, project: { id: string; companyId: string }) {
    const assigneeAgentId = req.actor.type === "agent" ? req.actor.agentId ?? null : null;
    const decision = await access.decide({
      actor: req.actor,
      action: "project:write_workspace",
      resource: { type: "issue", companyId: project.companyId, projectId: project.id, assigneeAgentId },
      scope: { projectId: project.id, assigneeAgentId },
    });
    if (decision.allowed) return true;
    res.status(403).json({ error: decision.explanation });
    return false;
  }

  async function loadAuthorizedProject(req: Request, res: Response, write: boolean) {
    const projectId = req.params.projectId as string;
    const project = await getAccessibleResource(req, res, projects.getById(projectId), "Project not found");
    if (!project) return null;
    if (!(await assertReadAllowed(req, res, project))) return null;
    if (write && !(await assertWriteAllowed(req, res, project))) return null;
    return project;
  }

  router.get("/projects/:projectId/future-milestones", async (req, res) => {
    const project = await loadAuthorizedProject(req, res, false);
    if (!project) return;
    res.json(await svc.list(project.companyId, project.id));
  });

  router.post(
    "/projects/:projectId/future-milestones",
    validate(createProjectFutureMilestoneSchema),
    async (req, res) => {
      const project = await loadAuthorizedProject(req, res, true);
      if (!project) return;
      const milestone = await svc.create(project.companyId, project.id, req.body);
      const actor = getActorInfo(req);
      await logActivity(db, {
        companyId: project.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "project_future_milestone.created",
        entityType: "project",
        entityId: project.id,
        details: { milestoneId: milestone.id },
      });
      res.status(201).json(milestone);
    },
  );

  router.patch(
    "/projects/:projectId/future-milestones/:id",
    validate(updateProjectFutureMilestoneSchema),
    async (req, res) => {
      const project = await loadAuthorizedProject(req, res, true);
      if (!project) return;
      const updated = requireProjectFutureMilestone(
        await svc.update(project.companyId, project.id, req.params.id as string, req.body),
      );
      const actor = getActorInfo(req);
      await logActivity(db, {
        companyId: project.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "project_future_milestone.updated",
        entityType: "project",
        entityId: project.id,
        details: { milestoneId: updated.id },
      });
      res.json(updated);
    },
  );

  router.delete("/projects/:projectId/future-milestones/:id", async (req, res) => {
    const project = await loadAuthorizedProject(req, res, true);
    if (!project) return;
    const removed = requireProjectFutureMilestone(
      await svc.remove(project.companyId, project.id, req.params.id as string),
    );
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: project.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "project_future_milestone.deleted",
      entityType: "project",
      entityId: project.id,
      details: { milestoneId: removed.id },
    });
    res.status(204).end();
  });

  router.put(
    "/projects/:projectId/future-milestones/reorder",
    validate(reorderProjectFutureMilestonesSchema),
    async (req, res) => {
      const project = await loadAuthorizedProject(req, res, true);
      if (!project) return;
      const reordered = await svc.reorder(project.companyId, project.id, req.body);
      const actor = getActorInfo(req);
      await logActivity(db, {
        companyId: project.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "project_future_milestone.reordered",
        entityType: "project",
        entityId: project.id,
        details: { orderedIds: req.body.orderedIds },
      });
      res.json(reordered);
    },
  );

  return router;
}
