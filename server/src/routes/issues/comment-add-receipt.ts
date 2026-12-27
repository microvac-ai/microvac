import { issueComments, type Db } from "@paperclipai/db";
import { and, eq } from "drizzle-orm";
import { withAntigravitySwarmMarkers } from "../../services/antigravity-swarm.js";
import { completeIssueCommentReceipt } from "../../services/issue-comment-receipt.js";
import type { PermittedComment } from "./comment-add-context.js";
import type { CommentIssue, AddedComment } from "./comment-add-deps.js";
import { referenceDiffDetails } from "./comment-add-references.js";

/** Finds the comment that an earlier send of the same request saved. */
export async function findAcceptedComment(db: Db, issue: CommentIssue, userId: string, clientRequestId: string) {
  const [accepted] = await db.select({ id: issueComments.id }).from(issueComments).where(and(
    eq(issueComments.companyId, issue.companyId), eq(issueComments.issueId, issue.id),
    eq(issueComments.authorUserId, userId), eq(issueComments.clientRequestId, clientRequestId),
  ));
  return accepted ?? null;
}

async function completeReceipt(comment: PermittedComment, receipt: AddedComment, userId: string) {
  const { deps, issue, authorizationReason } = comment;
  await completeIssueCommentReceipt(deps.db, deps.issueReferencesSvc, {
    companyId: issue.companyId, issueId: issue.id, commentId: receipt.id,
    activity: diff => ({
      companyId: issue.companyId, actorType: "user", actorId: userId,
      runId: receipt.createdByRunId,
      responsibleUserIdOverride: receipt.onBehalfOfUserId ?? userId,
      action: "issue.comment_added", entityType: "issue", entityId: issue.id,
      details: {
        commentId: receipt.id, bodySnippet: receipt.body.slice(0, 120),
        identifier: issue.identifier, issueTitle: issue.title,
        authorizationReason, source: "comment_receipt_recovery",
        ...referenceDiffDetails(diff),
      },
    }),
  });
}

/** Answers a resent request with its first comment. Returns false when the request is new. */
export async function answerResentComment(comment: PermittedComment): Promise<boolean> {
  const { deps, req, res, issue } = comment;
  const { clientRequestId, attachmentIds, body } = req.body;
  if (req.actor.type !== "board" || !req.actor.userId || !clientRequestId) return false;
  const userId = req.actor.userId;
  if (!(await findAcceptedComment(deps.db, issue, userId, clientRequestId))) return false;
  const receipt = await deps.svc.addComment(issue.id, body, { userId }, {
    clientRequestId, attachmentIds, authorType: "user",
  });
  await completeReceipt(comment, receipt, userId);
  await deps.externalObjectsSvc.syncCommentSafely(receipt.id);
  // A resent /swarm request answers with the same marker as its first send.
  const [marked] = await withAntigravitySwarmMarkers(deps.db, issue.companyId, issue.id, [receipt]);
  res.status(201).json(marked);
  return true;
}
