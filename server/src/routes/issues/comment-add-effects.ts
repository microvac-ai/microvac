import { logger } from "../../middleware/logger.js";
import { issueThreadInteractionService, logActivity } from "../../services/index.js";
import { completeIssueCommentReceipt } from "../../services/issue-comment-receipt.js";
import {
  resumeDetails,
  supersededRetryDetails,
  userIdOf,
  type CommentPlan,
  type CommentState,
} from "./comment-add-context.js";
import type { AddedComment } from "./comment-add-deps.js";
import { referenceDiffDetails, type ReferenceDiff, type ReferenceSummary } from "./comment-add-references.js";
import { authenticatedActorResponsibleUserId } from "./comment-attribution.js";

function commentActivity(plan: CommentPlan, state: CommentState, comment: AddedComment, diff: ReferenceDiff) {
  const { deps, req, actor } = plan;
  const { currentIssue } = state;
  return {
    companyId: currentIssue.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    responsibleUserIdOverride: authenticatedActorResponsibleUserId(req),
    action: "issue.comment_added",
    entityType: "issue",
    entityId: currentIssue.id,
    details: {
      commentId: comment.id,
      bodySnippet: comment.body.slice(0, 120),
      identifier: currentIssue.identifier,
      issueTitle: currentIssue.title,
      authorizationReason: plan.authorizationReason,
      ...(deps.isDirectParentReportDecision(plan.access) ? { directParentReportGrant: true } : {}),
      ...resumeDetails(plan),
      ...(state.reopened ? { reopened: true, reopenedFrom: state.reopenFromStatus, source: "comment" } : {}),
      ...supersededRetryDetails(plan, state),
      ...(state.interruptedRunId ? { interruptedRunId: state.interruptedRunId } : {}),
      ...referenceDiffDetails(diff),
    },
  };
}

/** Records the comment. Returns true when the comment steered an active goal. */
export async function recordComment(
  plan: CommentPlan,
  state: CommentState,
  comment: AddedComment,
  referencesBefore: ReferenceSummary,
) {
  const { deps, req, actor } = plan;
  const { currentIssue } = state;
  const { issueReferencesSvc } = deps;
  const activity = (diff: ReferenceDiff) => commentActivity(plan, state, comment, diff);
  const keyed = req.actor.type === "board" && Boolean(req.actor.userId && req.body.clientRequestId);
  if (keyed) {
    await completeIssueCommentReceipt(deps.db, issueReferencesSvc, {
      companyId: currentIssue.companyId, issueId: currentIssue.id, commentId: comment.id,
      referenceSummaryBefore: referencesBefore, activity,
    });
  } else {
    await issueReferencesSvc.syncComment(comment.id);
  }
  await deps.externalObjectsSvc.syncCommentSafely(comment.id);
  const goalSteered = await deps.steerAutomaticGoalComment(currentIssue, actor, comment);
  if (actor.runId) {
    await deps.heartbeat.reportRunActivity(actor.runId).catch((err) =>
      logger.warn({ err, runId: actor.runId }, "failed to clear detached run warning after issue comment"));
  }
  if (!keyed) {
    const referencesAfter = await issueReferencesSvc.listIssueReferenceSummary(currentIssue.id);
    await logActivity(deps.db, activity(issueReferencesSvc.diffIssueReferenceSummary(referencesBefore, referencesAfter)));
  }
  return goalSteered;
}

/** Expires the questions that the comment supersedes. Returns their reference when the review lost its path. */
export async function expireSupersededQuestions(plan: CommentPlan, state: CommentState, comment: AddedComment) {
  const { deps, actor } = plan;
  const { currentIssue } = state;
  const interactions = await issueThreadInteractionService(deps.db).expireRequestConfirmationsSupersededByComment(
    currentIssue, comment, { agentId: actor.agentId, userId: userIdOf(actor) },
  );
  await deps.logExpiredRequestConfirmations({ issue: currentIssue, interactions, actor, source: "issue.comment" });
  if (currentIssue.status !== "in_review" || interactions.length === 0) return null;
  const attention = (await deps.svc.listReviewAttention(currentIssue.companyId, [currentIssue])).get(currentIssue.id);
  if (attention?.state !== "stalled") return null;
  const ids = interactions.map((interaction) => interaction.id).sort();
  return ids.length === 1 ? ids[0]! : `interactions:${ids.join(",")}`;
}

export async function revalidateRecovery({ deps, actor, resumeRequested }: CommentPlan, state: CommentState) {
  const { currentIssue, reopened } = state;
  await deps.revalidateActiveSourceRecoveryAfterCommittedWrite({
    issue: currentIssue,
    trigger: "comment",
    actor,
    statusChanged: reopened || state.retrySuperseded,
    resumeRequested,
    reopened,
    blockedToTodoRecovery: reopened && state.reopenFromStatus === "blocked" && currentIssue.status === "todo",
  });
}
