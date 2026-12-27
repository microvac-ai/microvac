import type { Db } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { enqueueFastResponse } from "../../services/fast-responses.js";
import { normalizeStoredIssueExecutionPolicy, parseIssueExecutionState } from "../../services/issue-execution-policy.js";
import { saveApprovingComment } from "./comment-add-approval.js";
import type { CommentPlan, CommentState } from "./comment-add-context.js";
import type { AddedComment } from "./comment-add-deps.js";
import { insertComment, readCommentOptions } from "./comment-add-insert.js";
import { recordSwarmRequest } from "./comment-add-swarm.js";
import { actorMatchesExecutionParticipant, isApprovalReviewComment } from "./comment-review-approval.js";

/** The agent that must answer a user fast, or null. */
function fastResponseAgentId({ actor }: CommentPlan, { currentIssue }: CommentState) {
  if (actor.actorType !== "user" || ["done", "cancelled", "backlog"].includes(currentIssue.status)) return null;
  return currentIssue.assigneeAgentId || null;
}

function requestFastResponse(tx: Db, plan: CommentPlan, state: CommentState, agentId: string, comment: AddedComment) {
  return enqueueFastResponse(tx, {
    companyId: state.currentIssue.companyId, issueId: state.currentIssue.id, agentId,
    responsibleUserId: plan.actor.actorId, sourceCommentId: comment.id, sourceKey: `comment:${comment.id}`,
    acceptedAt: new Date(comment.createdAt),
  });
}

async function savePlainComment(plan: CommentPlan, state: CommentState): Promise<AddedComment> {
  const { db } = plan.deps;
  const options = await readCommentOptions(plan, state);
  const agentId = fastResponseAgentId(plan, state);
  if (!agentId && !plan.swarmRequested) return insertComment(plan, options, db);
  return db.transaction(async (transaction) => {
    const tx = transaction as unknown as Db;
    const saved = await insertComment(plan, options, tx);
    await recordSwarmRequest(tx, plan, state, saved.id);
    if (agentId) await requestFastResponse(tx, plan, state, agentId, saved);
    return saved;
  });
}

/** Saves the comment. Returns null when the issue does not exist any more. */
export async function saveComment(plan: CommentPlan, state: CommentState): Promise<AddedComment | null> {
  const { currentIssue } = state;
  const executionState = parseIssueExecutionState(currentIssue.executionState);
  const policy = normalizeStoredIssueExecutionPolicy(currentIssue.executionPolicy ?? null);
  const approves =
    currentIssue.status === "in_review" &&
    executionState?.status === "pending" &&
    actorMatchesExecutionParticipant(plan.actor, executionState.currentParticipant ?? null) &&
    isApprovalReviewComment(plan.req.body.body);
  if (!approves) return savePlainComment(plan, state);

  const comment = await saveApprovingComment(plan, state, { executionState, policy });
  const agentId = comment && fastResponseAgentId(plan, state);
  if (agentId) {
    await plan.deps.db
      .transaction((tx) => requestFastResponse(tx as unknown as Db, plan, state, agentId, comment))
      .catch(() => logger.warn({ issueId: state.currentIssue.id }, "fast response admission unavailable"));
  }
  return comment;
}
