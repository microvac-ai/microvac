import type { Request, Response } from "express";
import { conflict, forbidden } from "../../errors.js";
import { emitAgentTaskRunById } from "../../services/agent-task-run-telemetry.js";
import { type ActivityPublication, publishActivity } from "../../services/index.js";
import { getAccessibleResource, getActorInfo } from "../authz.js";
import type { IssueCommentRouteDeps } from "./comment-route-deps.js";
import { logIssueActivity } from "./issue-activity.js";
import {
  assertCommentAllowed,
  buildQueuedCommentIssueContext,
  findBoardUserIssue,
  queuedCommentDiscardDenial,
  runQueuedCommentMutation,
} from "./queued-comment-command.js";

export async function editQueuedComment(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  const issue = await findBoardUserIssue(deps, req, res);
  if (!issue) return;
  const { queue, activityPublication } = await runQueuedCommentMutation(() =>
    deps.queuedCommentQueue.editQueuedComment({
      issue: buildQueuedCommentIssueContext(issue),
      actor: getActorInfo(req),
      commentId: req.params.commentId as string,
      queueId: req.body.queueId,
      revision: req.body.revision,
      body: req.body.body,
      now: new Date(),
    }),
  );
  publishActivity(activityPublication as ActivityPublication);
  res.json(await deps.runRedactions.redactForIssue(issue.companyId, issue.id, queue));
}

export async function reorderQueuedComments(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  const issue = await findBoardUserIssue(deps, req, res);
  if (!issue) return;
  const { queue, activityPublication } = await runQueuedCommentMutation(() =>
    deps.queuedCommentQueue.reorderQueuedComments({
      issue: buildQueuedCommentIssueContext(issue),
      actor: getActorInfo(req),
      queueId: req.body.queueId,
      revision: req.body.revision,
      orderedCommentIds: req.body.orderedCommentIds as string[],
      now: new Date(),
    }),
  );
  publishActivity(activityPublication as ActivityPublication);
  res.json(await deps.runRedactions.redactForIssue(issue.companyId, issue.id, queue));
}

export async function steerQueuedComment(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  const issue = await findBoardUserIssue(deps, req, res);
  if (!issue) return;
  if (issue.conversationAgentId) throw conflict("Conversation messages are processed in order at turn boundaries");
  await assertCommentAllowed(deps, req, issue);
  const actor = getActorInfo(req);
  const commentId = req.params.commentId as string;
  const { queueId, revision, targetRunId } = req.body;
  const { queue, turnId, duplicate } = await runQueuedCommentMutation(() =>
    deps.queuedCommentQueue.steerQueuedComment({ issue, actor, commentId, queueId, revision, targetRunId }),
  );
  await logIssueActivity(deps.db, issue, actor, "issue.queued_comment_steered", { commentId, targetRunId, turnId, duplicate });
  res.json(await deps.runRedactions.redactForIssue(issue.companyId, issue.id, queue));
}

export async function discardQueuedComment(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  if (req.actor.type === "agent") {
    await refuseAgentDiscard(deps, req, res);
    return;
  }
  const issue = await findBoardUserIssue(deps, req, res);
  if (!issue) return;
  if (!(await deps.assertIssueReadAllowed(req, res, issue))) return;
  const result = await runQueuedCommentMutation(() =>
    deps.queuedCommentQueue.discardQueuedComment({
      issue: buildQueuedCommentIssueContext(issue),
      actor: getActorInfo(req),
      commentId: req.params.commentId as string,
      queueId: req.body.queueId,
      revision: req.body.revision,
      now: new Date(),
      logActivity: true,
    }),
  );
  publishActivity(result.activityPublication as ActivityPublication);
  // Telemetry is best-effort background work; it must not delay the
  // response with a slow lookup, so fire it and do not await it.
  if (result.cancelledRun) {
    void emitAgentTaskRunById(deps.db, { runId: result.cancelledRun.id, companyId: issue.companyId });
  }
  res.json(await deps.runRedactions.redactForIssue(issue.companyId, issue.id, result.queue));
}

/**
 * Agents never use this board route. Check visibility first so a denial
 * never confirms a task the agent cannot read. Sends the answer or throws the denial.
 */
async function refuseAgentDiscard(
  { svc, assertIssueReadAllowed }: IssueCommentRouteDeps,
  req: Request,
  res: Response,
) {
  const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
  if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
  const comment = await svc.getComment(req.params.commentId as string);
  if (!comment || comment.issueId !== issue.id) {
    res.status(404).json({ error: "Comment not found" });
    return;
  }
  if (comment.authorAgentId && comment.authorAgentId === req.actor.agentId) {
    throw forbidden(
      "Agents discard their own queued comments with "
        + `DELETE /api/issues/${issue.id}/comments/${comment.id}?mode=cancel, not this board route.`,
    );
  }
  throw forbidden(queuedCommentDiscardDenial(issue, comment));
}
