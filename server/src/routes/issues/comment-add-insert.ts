import type { Db } from "@paperclipai/db";
import { userIdOf, type CommentPlan, type CommentState } from "./comment-add-context.js";
import { authenticatedActorResponsibleUserId } from "./comment-attribution.js";

export async function readCommentOptions(plan: CommentPlan, state: CommentState) {
  const { deps, req, actor } = plan;
  const fromUser = actor.actorType === "user";
  return {
    authorType: req.body.authorType ?? (actor.actorType === "agent" ? "agent" : "user"),
    presentation: plan.presentation,
    metadata: req.body.metadata ?? null,
    attachmentIds: req.body.attachmentIds,
    clientRequestId: fromUser ? req.body.clientRequestId : undefined,
    mirrorToSlack: fromUser,
    authorizationReason: plan.authorizationReason,
    sourceTrust: await deps.sourceTrustForActorWrite(state.currentIssue, actor),
  };
}

export function insertComment(
  { deps, req, id, actor }: CommentPlan,
  options: Awaited<ReturnType<typeof readCommentOptions>>,
  dbOrTx: Db,
) {
  const author = {
    agentId: actor.agentId ?? undefined,
    userId: userIdOf(actor) ?? undefined,
    runId: actor.runId,
    onBehalfOfUserId: authenticatedActorResponsibleUserId(req),
  };
  return deps.svc.addComment(id, req.body.body, author, options, dbOrTx);
}
