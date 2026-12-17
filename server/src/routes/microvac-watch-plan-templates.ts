// Watch plan templates (ADR 0037 "Templates", MON-1769): per-project CRUD.
// Only the board writes a template directly; an agent may list and read
// (`monitor-plan --template` needs read access) but a write from an agent
// actor is refused — it proposes a template or a change through a decision
// card the human approves instead (ADR 0037's "the server acts" line on
// templates; the card flow is a follow-up ticket).
import { Router, type Request } from "express";
import { eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { projects } from "@paperclipai/db";
import { createWatchPlanTemplateRequestSchema, updateWatchPlanTemplateRequestSchema } from "@paperclipai/shared";
import { forbidden, notFound } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { activeWatchPlanPlugin } from "../microvac/watch-plan/port.js";
import { assertCompanyAccess, getActorInfo, hasCompanyAccess } from "./authz.js";
import {
  createWatchPlanTemplate,
  deleteWatchPlanTemplate,
  getWatchPlanTemplate,
  listWatchPlanTemplates,
  updateWatchPlanTemplate,
} from "../microvac/watch-plan/templates.js";

async function loadProject(db: Db, projectId: string) {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  return project ?? null;
}

export function microvacWatchPlanTemplateRoutes(db: Db) {
  const router = Router();
  router.use("/projects/:projectId/watch-plan-templates", (_req, _res, next) => {
    if (!activeWatchPlanPlugin()) return next(notFound("The watch plan plugin is not enabled"));
    next();
  });

  async function authorizeRead(req: Request, projectId: string) {
    const project = await loadProject(db, projectId);
    if (!project || !hasCompanyAccess(req, project.companyId)) throw notFound("Project not found");
    assertCompanyAccess(req, project.companyId);
    return project;
  }

  function assertUserActor(req: Request) {
    const actor = getActorInfo(req);
    if (actor.actorType === "agent") {
      throw forbidden(
        "Only the board edits watch plan templates directly. Propose a template or a change through a decision card instead.",
        { code: "watch_plan_template_board_only" },
      );
    }
  }

  router.get("/projects/:projectId/watch-plan-templates", async (req, res) => {
    const project = await authorizeRead(req, req.params.projectId as string);
    const templates = await listWatchPlanTemplates(db, { companyId: project.companyId, projectId: project.id });
    res.json({ templates });
  });

  router.get("/projects/:projectId/watch-plan-templates/:templateId", async (req, res) => {
    const project = await authorizeRead(req, req.params.projectId as string);
    const template = await getWatchPlanTemplate(db, {
      companyId: project.companyId, projectId: project.id, templateId: req.params.templateId as string,
    });
    res.json(template);
  });

  router.post(
    "/projects/:projectId/watch-plan-templates",
    validate(createWatchPlanTemplateRequestSchema),
    async (req, res) => {
      const project = await authorizeRead(req, req.params.projectId as string);
      assertUserActor(req);
      const template = await createWatchPlanTemplate(db, {
        companyId: project.companyId, projectId: project.id,
        name: req.body.name, checks: req.body.checks, isDefault: req.body.isDefault,
      });
      res.status(201).json(template);
    },
  );

  router.patch(
    "/projects/:projectId/watch-plan-templates/:templateId",
    validate(updateWatchPlanTemplateRequestSchema),
    async (req, res) => {
      const project = await authorizeRead(req, req.params.projectId as string);
      assertUserActor(req);
      const template = await updateWatchPlanTemplate(db, {
        companyId: project.companyId, projectId: project.id, templateId: req.params.templateId as string,
        name: req.body.name, checks: req.body.checks, isDefault: req.body.isDefault,
      });
      res.json(template);
    },
  );

  router.delete("/projects/:projectId/watch-plan-templates/:templateId", async (req, res) => {
    const project = await authorizeRead(req, req.params.projectId as string);
    assertUserActor(req);
    await deleteWatchPlanTemplate(db, { companyId: project.companyId, projectId: project.id, templateId: req.params.templateId as string });
    res.status(204).send();
  });

  return router;
}
