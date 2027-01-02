import { shouldWakeAssigneeForIssueComment } from "../../services/issue-comment-wakeup.js";
import { REVIEW_PATH_RECOVERY_INSTRUCTION } from "../../services/recovery/review-path-recovery.js";
import { isClosedIssueStatus } from "./issue-status.js";
import type {
  IssueUpdateWakeupDeps,
  IssueUpdateWakeupInput,
  SavedComment,
  WakeupRequest,
} from "./issue-update-wakeup-queue.js";
import { IssueUpdateWakeupQueue } from "./issue-update-wakeup-queue.js";
import {
  closeTerminalIssueWork,
  queueParentWakeup,
  queueResolvedDependents,
  queueRestoredDependency,
  queueStopRelay,
} from "./issue-update-related-wakeups.js";

/** Wakes every agent that a committed task update concerns. */
export async function wakeAgentsAfterIssueUpdate(deps: IssueUpdateWakeupDeps, input: IssueUpdateWakeupInput) {
  const queue = new IssueUpdateWakeupQueue(input.issue);
  queueAssignment(queue, input);
  queueStatusChange(queue, input);
  queueComment(queue, input);
  await queueResolvedDependents(deps, queue, input);
  await queueRestoredDependency(deps, queue, input);
  await queueStopRelay(deps, queue, input);
  await closeTerminalIssueWork(deps, input);
  await queueParentWakeup(deps, queue, input);
  queue.send(deps, input.actor);
}

/** The follow-up and interruption facts that each wakeup of the assignee carries. */
function followUpDetails({ resumeRequested, interruptedRunId }: IssueUpdateWakeupInput) {
  return {
    ...(resumeRequested ? { resumeIntent: true, followUpRequested: true } : {}),
    ...(interruptedRunId ? { interruptedRunId } : {}),
  };
}

function queueAssignment(queue: IssueUpdateWakeupQueue, input: IssueUpdateWakeupInput) {
  const { issue, executionStageWakeup } = input;
  if (input.deferWakeForGoal) return;
  if (executionStageWakeup) {
    queue.add(executionStageWakeup.agentId, executionStageWakeup.wakeup);
    return;
  }
  // Restoring an assignee on completed work is not a reopen request.
  // Explicit reopen/resume transitions are already reflected in issue.status.
  if (
    !input.assigneeChanged ||
    !issue.assigneeAgentId ||
    issue.status === "backlog" ||
    isClosedIssueStatus(issue.status)
  ) return;
  queue.add(issue.assigneeAgentId, assignmentWakeup(input));
}

function assignmentWakeup(input: IssueUpdateWakeupInput): WakeupRequest {
  const { issue, comment, actor } = input;
  return {
    source: "assignment",
    triggerDetail: "system",
    reason: "issue_assigned",
    payload: {
      issueId: issue.id,
      ...(comment ? { commentId: comment.id } : {}),
      mutation: "update",
      ...followUpDetails(input),
    },
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
    contextSnapshot: {
      issueId: issue.id,
      ...(comment ? { taskId: issue.id, commentId: comment.id, wakeCommentId: comment.id } : {}),
      source: "issue.update",
      ...followUpDetails(input),
    },
  };
}

function queueStatusChange(queue: IssueUpdateWakeupQueue, input: IssueUpdateWakeupInput) {
  const { issue, actor } = input;
  if (input.assigneeChanged || !input.statusRestartsWork || !issue.assigneeAgentId) return;
  queue.add(issue.assigneeAgentId, {
    source: "automation",
    triggerDetail: "system",
    reason: "issue_status_changed",
    payload: { issueId: issue.id, mutation: "update", ...followUpDetails(input) },
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
    contextSnapshot: { issueId: issue.id, source: "issue.status_change", ...followUpDetails(input) },
  });
}

function queueComment(queue: IssueUpdateWakeupQueue, input: IssueUpdateWakeupInput) {
  const { issue, comment, actor } = input;
  const assigneeId = issue.assigneeAgentId;
  if (!comment || !assigneeId || input.assigneeChanged || input.goalCommentSteered) return;
  // Re-derive closed-ness from the post-update issue so a status change
  // like in_progress -> done with a closure comment does not enqueue a
  // stale issue_commented wake for an already-completed issue.
  // A completed prior run may explicitly resume, but the run that still
  // owns this issue is already executing the comment's work.
  const shouldWake = shouldWakeAssigneeForIssueComment({
    selfComment: (actor.actorType === "agent" && actor.actorId === assigneeId) || input.commentIsFromAssigneeRun,
    resumeRequested: input.resumeRequested,
    commentCreatedByRunId: comment.createdByRunId,
    issueAtCommentStart: input.existing,
    reopened: input.reopened,
    currentStatus: issue.status,
  });
  if (shouldWake) queue.add(assigneeId, commentWakeup(input, comment));
}

function commentWakeup(input: IssueUpdateWakeupInput, comment: SavedComment): WakeupRequest {
  const { id, actor, reopened, lostReviewPathRef } = input;
  const reason = reopened ? "issue_reopened_via_comment" : "issue_commented";
  const details = {
    ...(reopened ? { reopenedFrom: input.reopenFromStatus } : {}),
    ...followUpDetails(input),
    ...(lostReviewPathRef
      ? {
          reviewPathLost: true,
          reviewPathConsumedRef: lostReviewPathRef,
          reviewPathInstruction: REVIEW_PATH_RECOVERY_INSTRUCTION,
        }
      : {}),
  };
  return {
    source: "automation",
    triggerDetail: "system",
    reason,
    payload: { issueId: id, commentId: comment.id, mutation: "comment", ...details },
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
    contextSnapshot: {
      issueId: id,
      taskId: id,
      commentId: comment.id,
      wakeCommentId: comment.id,
      source: reopened ? "issue.comment.reopen" : "issue.comment",
      wakeReason: reason,
      ...details,
    },
  };
}
