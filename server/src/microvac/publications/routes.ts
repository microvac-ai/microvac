import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { forbidden, notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertCompanyAccess, getActorInfo } from "../../routes/authz.js";
import { publicationsActive, publicationsService, type PublicationMutationActor } from "./port.js";
import {
  approvePublicationPhaseSchema,
  bulkCreatePublicationsSchema,
  bulkDecidePublicationsSchema,
  createPublicationSchema,
  expectedVersionBodySchema,
  recordPublicationOutcomeSchema,
  requestPublicationReworkSchema,
  setScheduledDateSchema,
  updatePublicationContentSchema,
} from "./schemas.js";

/**
 * Publications V1 REST routes (MON-1676, plan of MON-1545; gated behind the
 * `publications` plugin since MON-1838). Company-scoped under
 * /companies/:companyId/publications, following the mutation pattern of
 * decision-queues.ts / decision-retention.ts: `assertCompanyAccess` gates
 * every route (including the viewer-is-read-only check on non-safe methods),
 * and every state-changing field is derived server-side by publicationsService
 * from packages/shared/src/microvac/publications.ts — never accepted from the
 * client. Every route answers 404 while the plugin is not running
 * (`publicationsActive()`), the same gate the sales routes apply.
 */
function mutationActor(req: Parameters<typeof getActorInfo>[0]): PublicationMutationActor {
  const actor = getActorInfo(req);
  return {
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    userId: actor.actorType === "user" ? actor.actorId : null,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    responsibleUserId: req.actor.onBehalfOfUserId ?? (actor.actorType === "user" ? actor.actorId : null),
    isHuman: req.actor.type === "board",
  };
}

export function publicationsRoutes(db: Db) {
  const router = Router();
  const svc = publicationsService(db);

  router.use("/companies/:companyId/publications", (_req, _res, next) => {
    if (!publicationsActive()) throw notFound("The publications plugin is not enabled");
    next();
  });

  router.get("/companies/:companyId/publications", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.list(companyId));
  });

  // Rattrapage d'échéance manquée (MON-1650): liste des publications dont la
  // date programmée est passée, lue par le mécanisme de réveil d'agent.
  // Registered before the generic GET /:id route below, or ":id" would match "due".
  router.get("/companies/:companyId/publications/due", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.listDue(companyId));
  });

  router.get("/companies/:companyId/publications/:id", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const publication = await svc.get(companyId, req.params.id as string);
    if (!publication) throw notFound("Publication not found");
    res.json(publication);
  });

  // Read-only verdict log (ADR 0042 "Verdicts", MON-2103): MON-2104 is the
  // writer (one row per approve/rework/reject/reopen), this route only
  // relays it.
  router.get("/companies/:companyId/publications/:id/verdicts", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const publication = await svc.get(companyId, req.params.id as string);
    if (!publication) throw notFound("Publication not found");
    res.json(await svc.listVerdicts(companyId, req.params.id as string));
  });

  router.post("/companies/:companyId/publications", validate(createPublicationSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const created = await svc.create({ companyId, type: req.body.type, content: req.body.content, actor: mutationActor(req) });
    res.status(201).json(created);
  });

  router.post("/companies/:companyId/publications/bulk", validate(bulkCreatePublicationsSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const results = await svc.bulkCreate({ companyId, items: req.body.items, actor: mutationActor(req) });
    res.status(207).json({ results });
  });

  router.post("/companies/:companyId/publications/:id/start-validation", validate(expectedVersionBodySchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.startValidation({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, actor: mutationActor(req),
    }));
  });

  router.post("/companies/:companyId/publications/:id/approve-phase", validate(approvePublicationPhaseSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.approvePhase({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, phase: req.body.phase, actor: mutationActor(req),
    }));
  });

  router.post("/companies/:companyId/publications/:id/request-rework", validate(requestPublicationReworkSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.requestRework({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, affectedPhases: req.body.affectedPhases, actor: mutationActor(req),
    }));
  });

  router.post("/companies/:companyId/publications/:id/mark-content-changed", validate(expectedVersionBodySchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.markContentChanged({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, actor: mutationActor(req),
    }));
  });

  // Direct-edit retouche mode (plan decision 5): replaces content; status
  // follows the same markContentChanged guard mark-content-changed uses.
  router.patch("/companies/:companyId/publications/:id/content", validate(updatePublicationContentSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.updateContent({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, content: req.body.content, actor: mutationActor(req),
    }));
  });

  // Reserved to a human (board) actor: ticket requirement, enforced in the
  // service (not just here) so no other call path can bypass it.
  router.post("/companies/:companyId/publications/:id/authorize-send", validate(expectedVersionBodySchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const actor = mutationActor(req);
    if (!actor.isHuman) throw forbidden("Send authorization is reserved to a human actor", { code: "publication_send_authorization_requires_human" });
    res.json(await svc.authorizeSend({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, actor,
    }));
  });

  router.post("/companies/:companyId/publications/:id/record-outcome", validate(recordPublicationOutcomeSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.recordOutcome({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, outcome: req.body.outcome, link: req.body.link ?? null, actor: mutationActor(req),
    }));
  });

  // Fil/calendrier (MON-1650): date de programmation proposée par l'agent,
  // modifiable par tout acteur tant que l'envoi est déjà autorisé.
  router.patch("/companies/:companyId/publications/:id/schedule", validate(setScheduledDateSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.setScheduledDate({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, scheduledAt: new Date(req.body.scheduledAt), actor: mutationActor(req),
    }));
  });

  router.post("/companies/:companyId/publications/decisions", validate(bulkDecidePublicationsSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const results = await svc.bulkDecide({ companyId, decisions: req.body.decisions, actor: mutationActor(req) });
    res.status(207).json({ results });
  });

  return router;
}
