import { Router, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { writeProjectHermesSummarySchema } from "@paperclipai/shared";
import { validate } from "../middleware/validate.js";
import {
  accessService,
  logActivity,
  projectHermesSummaryService,
  projectService,
} from "../services/index.js";
import { getAccessibleResource, getActorInfo } from "./authz.js";

// D023 (MON-1248/MON-1253): a Hermes agent is `forbidden` from writing to the
// native `summary-slots` channel (see services/summary-slots.ts). This is the
// distinct channel it writes to instead — the GET/generate routes share the
// same project read/write access guard shape as project-future-milestones.ts
// and summary-slots.ts; the PUT write route additionally requires the caller
// to be the project's lead Hermes agent (services/project-hermes-summaries.ts
// assertHermesSummaryWriter), never the built-in summarizer.
export function projectHermesSummaryRoutes(db: Db) {
  const router = Router();
  const svc = projectHermesSummaryService(db);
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

  router.get("/projects/:projectId/hermes-summary", async (req, res) => {
    const project = await loadAuthorizedProject(req, res, false);
    if (!project) return;
    res.json(await svc.get(project.companyId, project.id));
  });

  router.post("/projects/:projectId/hermes-summary/generate", async (req, res) => {
    const project = await loadAuthorizedProject(req, res, true);
    if (!project) return;
    const actor = getActorInfo(req);
    const result = await svc.generate(
      { id: project.id, companyId: project.companyId, leadAgentId: project.leadAgentId ?? null },
      { agentId: actor.agentId, userId: actor.actorType === "user" ? actor.actorId : null, runId: actor.runId },
    );
    await logActivity(db, {
      companyId: project.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "project_hermes_summary.generate_requested",
      entityType: "project",
      entityId: project.id,
      details: { generatingIssueId: result.generatingIssue.id },
    });
    res.status(202).json(result);
  });

  // Write is gated inside the service to the project's lead Hermes agent
  // running the active generation task (never the native built-in
  // summarizer) — the route-level `project:read` check above only confirms
  // the caller can see the project at all.
  router.put(
    "/projects/:projectId/hermes-summary",
    validate(writeProjectHermesSummarySchema),
    async (req, res) => {
      const project = await loadAuthorizedProject(req, res, false);
      if (!project) return;
      const actor = getActorInfo(req);
      const summary = await svc.write(
        { id: project.id, companyId: project.companyId, leadAgentId: project.leadAgentId ?? null },
        req.body,
        { agentId: actor.agentId, runId: actor.runId },
      );
      await logActivity(db, {
        companyId: project.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "project_hermes_summary.written",
        entityType: "project",
        entityId: project.id,
        details: {},
      });
      res.json(summary);
    },
  );

  return router;
}
