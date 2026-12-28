import type { Request, Response, Router } from "express";
import { issueComments } from "@paperclipai/db";
import {
  acceptIssueThreadInteractionSchema,
  cancelIssueThreadInteractionSchema,
  createIssueThreadInteractionSchema,
  rejectIssueThreadInteractionSchema,
  resolveConfirmationFromCommentSchema,
  respondAnyIssueThreadInteractionSchema,
  skipIssueThreadInteractionSchema,
  submitIssueThreadInteractionVerdictsSchema,
  withdrawIssueThreadInteractionSchema,
} from "@paperclipai/shared";
import { and, eq } from "drizzle-orm";
import { forbidden } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { validate } from "../../middleware/validate.js";
import { recordDeclinedInteractionRead } from "../../services/chat-interaction-outcome-report.js";
import { resolveConfirmationFromComment } from "../../services/confirmation-comment-resolution.js";
import { issueThreadInteractionService } from "../../services/index.js";
import { getAccessibleResource, getActorInfo } from "../authz.js";
import { acceptInteraction } from "./interaction-accept.js";
import { interactionAccess } from "./interaction-access.js";
import { rejectInteraction, respondToInteraction, submitInteractionVerdicts } from "./interaction-answers.js";
import {
  cancelInteraction,
  dismissInteraction,
  skipInteraction,
  withdrawInteraction,
} from "./interaction-closing.js";
import { createInteraction } from "./interaction-create.js";
import type { IssueInteractionRouteDeps } from "./interaction-route-deps.js";

export function registerIssueInteractionRoutes(router: Router, deps: IssueInteractionRouteDeps) {
  router.get("/issues/:id/interactions", listInteractions(deps));
  router.post(
    "/issues/:id/interactions",
    validate(createIssueThreadInteractionSchema),
    createInteraction(deps),
  );
  router.post(
    "/issues/:id/interactions/:interactionId/resolve-from-comment",
    validate(resolveConfirmationFromCommentSchema),
    resolveFromComment(deps),
  );
  router.post(
    "/issues/:id/interactions/:interactionId/accept",
    validate(acceptIssueThreadInteractionSchema),
    acceptInteraction(deps),
  );
  router.post(
    "/issues/:id/interactions/:interactionId/reject",
    validate(rejectIssueThreadInteractionSchema),
    rejectInteraction(deps),
  );
  router.post(
    "/issues/:id/interactions/:interactionId/respond",
    validate(respondAnyIssueThreadInteractionSchema),
    respondToInteraction(deps),
  );
  router.post(
    "/issues/:id/interactions/:interactionId/verdicts",
    validate(submitIssueThreadInteractionVerdictsSchema),
    submitInteractionVerdicts(deps),
  );
  router.post(
    "/issues/:id/interactions/:interactionId/withdraw",
    validate(withdrawIssueThreadInteractionSchema),
    withdrawInteraction(deps),
  );
  router.post("/issues/:id/interactions/:interactionId/dismiss", dismissInteraction(deps));
  router.post(
    "/issues/:id/interactions/:interactionId/skip",
    validate(skipIssueThreadInteractionSchema),
    skipInteraction(deps),
  );
  router.post(
    "/issues/:id/interactions/:interactionId/cancel",
    validate(cancelIssueThreadInteractionSchema),
    cancelInteraction(deps),
  );
}

function listInteractions(deps: IssueInteractionRouteDeps) {
  const { db } = deps;

  return async (req: Request, res: Response) => {
    const issue = await getAccessibleResource(
      req,
      res,
      deps.getIssueById(req, req.params.id as string),
      "Issue not found",
    );
    if (!issue || !(await deps.assertIssueReadAllowed(req, res, issue))) return;
    const interactions = await issueThreadInteractionService(db).listForIssue(issue.id, issue);
    if (req.actor.type === "agent" && req.actor.agentId && req.actor.runId) {
      const { agentId, runId } = req.actor;
      await recordDeclinedInteractionRead(db, {
        companyId: issue.companyId,
        agentId,
        runId,
        issue,
        interactions: interactions as Parameters<typeof recordDeclinedInteractionRead>[1]["interactions"],
      }).catch((err) => logger.warn({ err, runId }, "could not record the declined actions a run read"));
    }
    res.json(interactions);
  };
}

function resolveFromComment(deps: IssueInteractionRouteDeps) {
  const { db } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    const issue = await access.findIssue(req, res);
    if (!issue) return;
    if (req.actor.type !== "agent") {
      throw forbidden("Conversational resolution requires the responding agent run");
    }
    const interactionId = req.params.interactionId as string;
    const [replyComment] = await db
      .select({ authorUserId: issueComments.authorUserId })
      .from(issueComments)
      .where(
        and(
          eq(issueComments.id, req.body.commentId),
          eq(issueComments.companyId, issue.companyId),
          eq(issueComments.issueId, issue.id),
          eq(issueComments.authorType, "user"),
        ),
      );
    const authorization = await deps.getIssueThreadInteractionResolutionAuthorization(
      req,
      res,
      issue,
      interactionId,
      replyComment?.authorUserId ?? null,
    );
    if (!authorization) return;
    const actor = getActorInfo(req);
    // The authenticated responding run already owns this turn. Do not enqueue
    // another self-wake or restart its session after it records the answer.
    res.json(
      await resolveConfirmationFromComment(db, {
        companyId: issue.companyId,
        issueId: issue.id,
        interactionId,
        input: req.body,
        actor: {
          agentId: actor.agentId!,
          runId: actor.runId!,
          resolverPolicyRestriction: authorization.resolutionAuthorization.resolverPolicyRestriction,
        },
      }),
    );
  };
}
