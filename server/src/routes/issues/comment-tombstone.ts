import type { Response } from "express";
import type { CommentIssue, IssueCommentRouteDeps, StoredComment } from "./comment-route-deps.js";
import { logIssueActivity, type RouteActor } from "./issue-activity.js";

type Tombstone = {
  deps: IssueCommentRouteDeps;
  issue: CommentIssue;
  comment: StoredComment;
  actor: RouteActor;
};
type AfterTombstone = NonNullable<
  NonNullable<Parameters<IssueCommentRouteDeps["svc"]["tombstoneComment"]>[2]>["afterTombstone"]
>;
type AnnotationCleanup = { deletedCommentIds: string[]; resolvedThreadIds: string[] };

/** Replaces the comment with a tombstone, and removes what other records keep of its text. */
export async function tombstoneComment(input: Tombstone, res: Response) {
  const { deps, issue, comment, actor } = input;
  let cleanup: AnnotationCleanup = { deletedCommentIds: [], resolvedThreadIds: [] };
  const deleted = await deps.svc.tombstoneComment(
    comment.id,
    { actorType: actor.actorType, agentId: actor.agentId, userId: actorUserId(actor), runId: actor.runId },
    {
      afterTombstone: async (deletedComment, tx) => {
        cleanup = await removeCommentTraces(input, deletedComment, tx);
      },
    },
  );
  if (!deleted) {
    res.status(404).json({ error: "Comment not found" });
    return;
  }
  await logIssueActivity(deps.db, issue, actor, "issue.comment_deleted", {
    commentId: deleted.id,
    identifier: issue.identifier,
    issueTitle: issue.title,
    source: "author_delete",
    deletedByType: actor.actorType,
    deletedByAgentId: actor.actorType === "agent" ? actor.agentId : null,
    deletedByUserId: actorUserId(actor),
    deletedByRunId: actor.runId,
    deletedAt: deleted.deletedAt,
    deletedAnnotationCommentIds: cleanup.deletedCommentIds,
    resolvedAnnotationThreadIds: cleanup.resolvedThreadIds,
  });
  res.json(deleted);
}

function actorUserId(actor: RouteActor) {
  return actor.actorType === "user" ? actor.actorId : null;
}

async function removeCommentTraces(
  { deps, issue, actor }: Tombstone,
  deletedComment: Parameters<AfterTombstone>[0],
  tx: Parameters<AfterTombstone>[1],
): Promise<AnnotationCleanup> {
  const { issueReferencesSvc, externalObjectsSvc, documentAnnotationsSvc, decisionTrainingSvc } = deps;
  await issueReferencesSvc.syncComment(deletedComment.id, tx);
  await externalObjectsSvc.syncCommentSafely(deletedComment.id, tx);
  const cleanup = await documentAnnotationsSvc.cleanupForIssueCommentDeletion(
    issue.id,
    deletedComment.id,
    {
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      userId: actorUserId(actor),
      runId: actor.runId,
    },
    tx,
  );
  await Promise.all(
    cleanup.deletedCommentIds.map((annotationCommentId) =>
      Promise.all([
        issueReferencesSvc.deleteCommentSource(annotationCommentId, tx),
        externalObjectsSvc.syncCommentSafely(annotationCommentId, tx),
      ]),
    ),
  );
  await decisionTrainingSvc.scrubDeletedComments(
    {
      companyId: issue.companyId,
      issueId: issue.id,
      commentIds: [deletedComment.id, ...cleanup.deletedCommentIds],
      deletedAt: deletedComment.deletedAt ?? new Date(),
    },
    tx,
  );
  return cleanup;
}
