// Watch plan template proposal routes (ADR 0037 "Templates", MON-1816): the
// agent on an issue proposes a template or a change through a
// `request_confirmation` card; only a board user can accept or decline it,
// and accepting is the only moment the template table is written — by the
// board, through `template-proposals.ts`'s service, never by the agent.
import { Router, type Request } from "express";
import type { Db } from "@paperclipai/db";
import { issues } from "@paperclipai/db";
import { eq, or } from "drizzle-orm";
import { isUuidLike, proposeWatchPlanTemplateRequestSchema } from "@paperclipai/shared";
import { forbidden, notFound } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { activeWatchPlanPlugin } from "./port.js";
import { assertBoard, assertCompanyAccess, getActorInfo, hasCompanyAccess } from "../../routes/authz.js";
import { logActivity } from "../../services/index.js";
import {
  acceptWatchPlanTemplateProposal,
  declineWatchPlanTemplateProposal,
  proposeWatchPlanTemplate,
} from "./template-proposals.js";

// Same id-or-identifier lookup as routes/cases.ts's loadIssueByIdOrIdentifier:
// the CLI and every other issue route accept a human identifier (e.g.
// "MON-1819"), not just the UUID primary key.
async function loadIssue(db: Db, req: Request, idOrIdentifier: string) {
  const trimmed = idOrIdentifier.trim();
  const identityWhere = isUuidLike(trimmed)
    ? or(eq(issues.id, trimmed), eq(issues.identifier, trimmed.toUpperCase()))
    : eq(issues.identifier, trimmed.toUpperCase());
  const [issue] = await db.select({ id: issues.id, companyId: issues.companyId }).from(issues).where(identityWhere);
  if (!issue || !hasCompanyAccess(req, issue.companyId)) throw notFound("Issue not found");
  assertCompanyAccess(req, issue.companyId);
  return issue;
}

export function microvacWatchPlanTemplateProposalRoutes(db: Db) {
  const router = Router();
  router.use("/issues/:id/watch-plan-template-proposals", (_req, _res, next) => {
    if (!activeWatchPlanPlugin()) return next(notFound("The watch plan plugin is not enabled"));
    next();
  });

  router.post("/issues/:id/watch-plan-template-proposals", validate(proposeWatchPlanTemplateRequestSchema), async (req, res) => {
    const issue = await loadIssue(db, req, req.params.id as string);
    if (req.actor.type !== "agent" || !req.actor.agentId) {
      throw forbidden("Only the issue's assignee agent can propose a watch plan template on it");
    }
    const row = await proposeWatchPlanTemplate(db, issue, { agentId: req.actor.agentId, runId: req.actor.runId ?? null }, req.body);
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
      agentId: actor.agentId, runId: actor.runId, agentApiKeyId: actor.agentApiKeyId,
      action: "issue.thread_interaction_created", entityType: "issue", entityId: issue.id,
      details: { interactionId: row.id, interactionKind: row.kind, title: row.title },
    });
    res.status(201).json(row);
  });

  router.post("/issues/:id/watch-plan-template-proposals/:interactionId/accept", async (req, res) => {
    const issue = await loadIssue(db, req, req.params.id as string);
    assertBoard(req);
    const actor = getActorInfo(req);
    const { row, template } = await acceptWatchPlanTemplateProposal(
      db, issue, req.params.interactionId as string, { userId: actor.actorId },
    );
    await logActivity(db, {
      companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
      agentId: actor.agentId, runId: actor.runId, agentApiKeyId: actor.agentApiKeyId,
      action: "issue.thread_interaction_accepted", entityType: "issue", entityId: issue.id,
      details: { interactionId: row.id, templateId: template.id, projectId: template.projectId },
    });
    res.json({ interaction: row, template });
  });

  router.post("/issues/:id/watch-plan-template-proposals/:interactionId/decline", async (req, res) => {
    const issue = await loadIssue(db, req, req.params.id as string);
    assertBoard(req);
    const actor = getActorInfo(req);
    const row = await declineWatchPlanTemplateProposal(
      db, issue, req.params.interactionId as string, { userId: actor.actorId }, req.body?.reason,
    );
    await logActivity(db, {
      companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
      agentId: actor.agentId, runId: actor.runId, agentApiKeyId: actor.agentApiKeyId,
      action: "issue.thread_interaction_rejected", entityType: "issue", entityId: issue.id,
      details: { interactionId: row.id },
    });
    res.json(row);
  });

  return router;
}