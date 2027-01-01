import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { forbidden, notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertCompanyAccess, getActorInfo } from "../../routes/authz.js";
import { publicationsActive, publicationsService, type PublicationMutationActor } from "./port.js";
import type { PublicationAuthorTaskWakeDeps } from "./author-task.js";
import {
  bulkCreatePublicationsSchema,
  bulkDecidePublicationsSchema,
  createPublicationSchema,
  expectedVersionBodySchema,
  planPublicationSendSchema,
  proposePublicationDateSchema,
  recordPublicationOutcomeSchema,
  recordPublicationVerdictSchema,
  setScheduledDateSchema,
  updatePublicationContentSchema,
} from "./schemas.js";

/**
 * Publications REST routes (MON-1676, plan of MON-1545; cut over to the ADR
 * 0042 content-stage model in MON-2104; gated behind the `publications`
 * plugin since MON-1838). Company-scoped under
 * /companies/:companyId/publications, following the mutation pattern of
 * decision-queues.ts / decision-retention.ts: `assertCompanyAccess` gates
 * every route (including the viewer-is-read-only check on non-safe methods),
 * and every state-changing field is derived server-side by
 * publicationsService from
 * packages/shared/src/microvac/publication-content-stages.ts — never
 * accepted from the client. Every route answers 404 while the plugin is not
 * running (`publicationsActive()`), the same gate the sales routes apply.
 *
 * Verdicts (approve/rework/reject/reopen) and planning a send
 * (`/plan`) are reserved to a human (board) actor: both checked here, before
 * the service call, and again in the service (port.ts) so no other call
 * path — including bulk-decide — can bypass it.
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

export function publicationsRoutes(db: Db, deps: { authorTaskWake?: PublicationAuthorTaskWakeDeps } = {}) {
  const router = Router();
  const svc = publicationsService(db, { authorTaskWake: deps.authorTaskWake });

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

  // Verdicts (ADR 0042): approve/rework/reject/reopen replace Publications
  // V1's approve-phase/request-rework. Reserved to a human actor — same
  // guard the old authorize-send route applied. A comment is required for
  // rework/reject (refused by the service otherwise), optional for approve
  // and reopen.
  function registerVerdictRoute(decision: "approve" | "rework" | "reject" | "reopen") {
    router.post(`/companies/:companyId/publications/:id/${decision}`, validate(recordPublicationVerdictSchema), async (req, res) => {
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      const actor = mutationActor(req);
      if (!actor.isHuman) {
        throw forbidden("Publication verdicts are reserved to a human actor, distinct from an agent's own work", { code: "publication_verdict_requires_human" });
      }
      res.json(await svc[decision]({
        companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, comment: req.body.comment ?? null, actor,
      }));
    });
  }
  registerVerdictRoute("approve");
  registerVerdictRoute("rework");
  registerVerdictRoute("reject");
  registerVerdictRoute("reopen");

  // Direct-edit retouche mode: merges content (never drops a field the write
  // does not name); writing the field of the current stage keeps earlier
  // approvals, writing the field of an already-approved stage resets that
  // stage and the later ones (ADR 0042, applyStagedContentWrite).
  router.patch("/companies/:companyId/publications/:id/content", validate(updatePublicationContentSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.updateContent({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, content: req.body.content, actor: mutationActor(req),
    }));
  });

  // Plans the send (ADR 0042): the one human action that authorizes sending
  // and stores its date, atomically — replaces Publications V1's two-step
  // authorize-send then schedule. Reserved to a human (board) actor.
  router.post("/companies/:companyId/publications/:id/plan", validate(planPublicationSendSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const actor = mutationActor(req);
    if (!actor.isHuman) throw forbidden("Planning a send is reserved to a human actor, distinct from stage review", { code: "publication_plan_requires_human" });
    res.json(await svc.plan({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, scheduledAt: new Date(req.body.scheduledAt), actor,
    }));
  });

  for (const action of ["cancel", "restore"] as const) {
    router.post(`/companies/:companyId/publications/:id/${action}`, validate(expectedVersionBodySchema), async (req, res) => {
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      res.json(await svc.changeCancellation({
        companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion,
        actor: mutationActor(req), cancel: action === "cancel",
      }));
    });
  }

  router.post("/companies/:companyId/publications/:id/propose-date", validate(proposePublicationDateSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.proposeDate({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion,
      proposedAt: new Date(req.body.proposedAt), actor: mutationActor(req),
    }));
  });

  for (const decision of ["accept", "decline"] as const) {
    router.post(`/companies/:companyId/publications/:id/${decision}-advance`, validate(expectedVersionBodySchema), async (req, res) => {
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      res.json(await svc.decideAdvance({
        companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion,
        actor: mutationActor(req), accept: decision === "accept",
      }));
    });
  }

  router.post("/companies/:companyId/publications/:id/record-outcome", validate(recordPublicationOutcomeSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.recordOutcome({
      companyId, id: req.params.id as string, expectedVersion: req.body.expectedVersion, outcome: req.body.outcome, link: req.body.link ?? null, actor: mutationActor(req),
    }));
  });

  // Agents may postpone a planned date; advances require human acceptance.
  // Only valid once the send is already planned (`status === "scheduled"`).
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
    const actor = mutationActor(req);
    if (!actor.isHuman) throw forbidden("Publication verdicts are reserved to a human actor, distinct from an agent's own work", { code: "publication_verdict_requires_human" });
    const results = await svc.bulkDecide({ companyId, decisions: req.body.decisions, actor });
    res.status(207).json({ results });
  });

  return router;
}
