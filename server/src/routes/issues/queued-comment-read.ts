import type { Request, Response } from "express";
import { heldConversationComments } from "../../services/agent-conversations.js";
import { buildQueuedCommentQueueSnapshot } from "../../services/issue-queued-comment-queue.js";
import { getActorInfo } from "../authz.js";
import { findReadableIssue } from "./comment-read.js";
import type { IssueCommentRouteDeps } from "./comment-route-deps.js";
import type { RouteActor } from "./issue-activity.js";

type BoardQueue = Awaited<ReturnType<IssueCommentRouteDeps["queuedCommentQueue"]["readBoardQueue"]>>;
type HeldComments = NonNullable<Awaited<ReturnType<typeof heldConversationComments>>>;

export async function readQueuedComments(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  const { db, runRedactions, queuedCommentQueue, resolveActiveIssueRun } = deps;
  const issue = await findReadableIssue(deps, req, res);
  if (!issue) return;
  const actor = getActorInfo(req);
  const queue = await queuedCommentQueue.readBoardQueue({
    executor: db,
    issue,
    activeRun: await resolveActiveIssueRun(issue, { queueStateOnly: true }),
    actor,
  });
  // A chat message held by the agent's daily limit has no wake receipt yet:
  // show it as saved and waiting, with the reason, instead of as sent.
  const held = await heldConversationComments(db, issue);
  res.json(await runRedactions.redactForIssue(issue.companyId, issue.id,
    held ? addHeldComments(queue, held, issue.id, actor) : queue));
}

function addHeldComments(queue: BoardQueue, held: HeldComments, issueId: string, actor: RouteActor): BoardQueue {
  const executionWait = { reason: held.hold.reason, message: held.hold.message };
  const snapshotOf = (comments: HeldComments["comments"], wait?: typeof executionWait) => buildQueuedCommentQueueSnapshot({
    issueId, queueId: null, state: "deferred", activeRunId: null,
    protocol: queue.protocol, steeringDisposition: "unsupported", comments,
    ...(wait ? { executionWait: wait } : {}),
    actorType: actor.actorType, actorId: actor.actorId,
  });
  if (queue.state === null && queue.entries.length === 0) {
    // The outbox owns delivery; there is no queue to edit, send or discard.
    const snapshot = snapshotOf(held.comments, executionWait);
    return { ...snapshot, entries: snapshot.entries.map(entry => ({ ...entry, canEdit: false, canDiscard: false })) };
  }
  // Earlier queued work keeps its controls; held messages join it read-only.
  const queuedIds = new Set(queue.entries.map(entry => entry.comment.id));
  const { entries } = snapshotOf(held.comments.filter(comment => !queuedIds.has(comment.id)));
  return { ...queue, executionWait: queue.executionWait ?? executionWait,
    entries: [...queue.entries, ...entries.map((entry, index) => ({
      ...entry, position: queue.entries.length + index, canEdit: false, canDiscard: false }))] };
}
