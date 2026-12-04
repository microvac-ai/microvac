import { Router } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import { fulfilSecretRequestSchema, updateSecretAgentScopeSchema } from "@paperclipai/shared";
import { notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertBoard, assertCompanyAccess, getActorInfo } from "../../routes/authz.js";
import { queueResolvedInteractionContinuationWakeup } from "../../routes/issues.js";
import { logActivity } from "../../services/activity-log.js";
import { heartbeatService } from "../../services/heartbeat.js";
import type { PluginWorkerManager } from "../../services/plugin-worker-manager.js";
import { secretRequestIssue, secretRequestService } from "./service.js";

const refuseSchema = z.object({ reason: z.string().trim().max(1000).nullable().optional() });

/**
 * Secret request routes (ADR 0019). `fulfil` is the only request that carries
 * a secret value; its path is in the secret-sensitive HTTP log family, so no
 * body, error or echo of it is logged.
 */
export function microvacSecretRequestRoutes(db: Db, opts: { pluginWorkerManager?: PluginWorkerManager } = {}) {
  const router = Router();
  const svc = secretRequestService(db);
  const heartbeat = heartbeatService(db, { pluginWorkerManager: opts.pluginWorkerManager });

  async function boardIssue(req: Parameters<typeof assertBoard>[0], issueId: string) {
    assertBoard(req);
    const issue = await secretRequestIssue(db, issueId);
    if (!issue) throw notFound("Issue not found");
    assertCompanyAccess(req, issue.companyId);
    return issue;
  }

  router.post(
    "/microvac/issues/:issueId/secret-requests/:interactionId/fulfil",
    validate(fulfilSecretRequestSchema),
    async (req, res) => {
      const issue = await boardIssue(req, req.params.issueId as string);
      const actor = getActorInfo(req);
      const userId = req.actor.userId ?? "board";
      const card = await svc.fulfil(issue, req.params.interactionId as string, req.body, { userId });
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "issue.thread_interaction_answered",
        entityType: "issue",
        entityId: issue.id,
        details: { interactionId: card.id, interactionKind: card.kind, interactionStatus: card.status, secretId: card.result?.secretId ?? null },
      });
      await queueResolvedInteractionContinuationWakeup({
        db, heartbeat, issue, interaction: card, actor, source: "issue.interaction.secret_request",
      });
      res.json(card);
    },
  );

  router.post(
    "/microvac/issues/:issueId/secret-requests/:interactionId/refuse",
    validate(refuseSchema),
    async (req, res) => {
      const issue = await boardIssue(req, req.params.issueId as string);
      const actor = getActorInfo(req);
      const card = await svc.refuse(issue, req.params.interactionId as string, req.body.reason ?? null, {
        userId: req.actor.userId ?? "board",
      });
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "issue.thread_interaction_rejected",
        entityType: "issue",
        entityId: issue.id,
        details: { interactionId: card.id, interactionKind: card.kind, interactionStatus: card.status },
      });
      await queueResolvedInteractionContinuationWakeup({
        db, heartbeat, issue, interaction: card, actor, source: "issue.interaction.secret_request",
      });
      res.json(card);
    },
  );

  router.get("/microvac/companies/:companyId/secret-scopes", async (req, res) => {
    assertBoard(req);
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.listScopes(companyId));
  });

  router.put(
    "/microvac/companies/:companyId/secret-scopes/:secretId",
    validate(updateSecretAgentScopeSchema),
    async (req, res) => {
      assertBoard(req);
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      res.json(await svc.setScope(companyId, req.params.secretId as string, req.body, { userId: req.actor.userId ?? "board" }));
    },
  );

  return router;
}
