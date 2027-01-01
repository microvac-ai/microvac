import type { Request, Response } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import { agentWakeupRequests } from "@paperclipai/db";
import { queuedCommentIdsFromWakePayload } from "../../services/issue-queued-comment-queue.js";
import { getAccessibleResource, getActorInfo } from "../authz.js";
import type { ActiveIssueRun, CommentIssue, IssueCommentRouteDeps, StoredComment } from "./comment-route-deps.js";
import { tombstoneComment } from "./comment-tombstone.js";
import { logIssueActivity, type RouteActor } from "./issue-activity.js";
import { readObject } from "./json-values.js";
import {
  buildQueuedCommentIssueContext,
  queuedCommentDiscardDenial,
  runQueuedCommentMutation,
} from "./queued-comment-command.js";

type QueueWake = typeof agentWakeupRequests.$inferSelect;
type Deletion = {
  deps: IssueCommentRouteDeps;
  issue: CommentIssue;
  comment: StoredComment;
  actor: RouteActor;
};
type QueueState = {
  activeRun: ActiveIssueRun | null;
  /** The wake that a cancellation removes the comment from. */
  wake: QueueWake | null;
  /** The comment waits for the active run, but no wake names it. */
  isLegacyQueued: boolean;
};

/** Deletes a comment. A comment that still waits in the queue is cancelled instead. */
export async function deleteComment(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  const issue = await getAccessibleResource(req, res, deps.svc.getById(req.params.id as string), "Issue not found");
  if (!issue) return;
  if (!(await deps.assertAgentIssueMutationAllowed(req, res, issue))) return;
  const comment = await deps.svc.getComment(req.params.commentId as string);
  if (!comment || comment.issueId !== req.params.id) {
    res.status(404).json({ error: "Comment not found" });
    return;
  }

  const deletion: Deletion = { deps, issue, comment, actor: getActorInfo(req) };
  const cancelRequested = req.query.mode === "cancel";
  const queueState = await readQueueState(deletion, cancelRequested);
  const cancels = cancelRequested || queueState.wake !== null || queueState.isLegacyQueued;
  if (!ownsComment(deletion)) {
    if (cancels && !(await deps.assertIssueReadAllowed(req, res, issue))) return;
    const error = cancels ? queuedCommentDiscardDenial(issue, comment) : "Only the comment author can delete comments";
    res.status(403).json({ error });
    return;
  }
  if (cancels) await cancelQueuedComment(deletion, queueState, res);
  else if (comment.deletedAt) res.json(comment);
  else await tombstoneComment(deletion, res);
}

function ownsComment({ actor, comment }: Deletion) {
  return actor.actorType === "agent"
    ? comment.authorAgentId === actor.agentId
    : comment.authorUserId === actor.actorId;
}

async function readQueueState(deletion: Deletion, cancelRequested: boolean): Promise<QueueState> {
  const { deps, issue, comment } = deletion;
  const wake = await findQueueWake(deletion);
  const activeRun = await deps.resolveActiveIssueRun(issue);
  const isPending = wake !== null && ["deferred_issue_execution", "queued"].includes(wake.status);
  return {
    activeRun,
    wake: cancelRequested || isPending ? wake : null,
    isLegacyQueued: activeRun !== null && isQueuedForActiveRun(comment, activeRun),
  };
}

/** Finds the newest wake of the assignee that carries this comment. */
async function findQueueWake({ deps, issue, comment }: Deletion): Promise<QueueWake | null> {
  if (!issue.assigneeAgentId) return null;
  const wakes = await deps.db
    .select()
    .from(agentWakeupRequests)
    .where(
      and(
        eq(agentWakeupRequests.companyId, issue.companyId),
        eq(agentWakeupRequests.agentId, issue.assigneeAgentId),
        inArray(agentWakeupRequests.status, [
          "deferred_issue_execution",
          "queued",
          "claimed",
          "succeeded",
          "failed",
        ]),
      ),
    )
    .orderBy(desc(agentWakeupRequests.requestedAt));
  return wakes.find((wake) =>
    readObject(wake.payload).issueId === issue.id
      && queuedCommentIdsFromWakePayload(wake.payload).includes(comment.id)) ?? null;
}

function isQueuedForActiveRun(comment: StoredComment, activeRun: ActiveIssueRun) {
  const runStartedAt = toValidTimestamp(activeRun.startedAt) ?? toValidTimestamp(activeRun.createdAt);
  const commentCreatedAt = toValidTimestamp(comment.createdAt);
  if (runStartedAt === null || commentCreatedAt === null) return false;
  if (comment.authorAgentId && comment.authorAgentId === activeRun.agentId) return false;
  return commentCreatedAt >= runStartedAt;
}

function toValidTimestamp(value: Date | string | null | undefined) {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

async function cancelQueuedComment(deletion: Deletion, queueState: QueueState, res: Response) {
  const { deps, issue, actor } = deletion;
  const { activeRun, wake } = queueState;
  const removed = await removeQueuedComment(deletion, queueState);
  if (!removed) {
    res.status(409).json({
      error: activeRun ? "Only queued comments can be canceled" : "Queued comment can no longer be canceled",
    });
    return;
  }
  await logIssueActivity(deps.db, issue, actor, "issue.comment_cancelled", {
    commentId: removed.id,
    bodySnippet: removed.body.slice(0, 120),
    identifier: issue.identifier,
    issueTitle: issue.title,
    source: "queue_cancel",
    queueId: wake?.id ?? null,
    queueTargetRunId: activeRun?.id ?? wake?.runId ?? null,
  });
  res.json(removed);
}

async function removeQueuedComment({ deps, issue, comment, actor }: Deletion, { wake, isLegacyQueued }: QueueState) {
  if (!wake) return isLegacyQueued ? deps.svc.removeComment(comment.id) : null;
  const { deleted } = await runQueuedCommentMutation(() =>
    deps.queuedCommentQueue.discardQueuedComment({
      issue: buildQueuedCommentIssueContext(issue),
      actor,
      commentId: comment.id,
      queueId: wake.id,
      now: new Date(),
    }),
  );
  return deleted;
}
