import { logger } from "../../middleware/logger.js";
import { logActivity } from "../../services/index.js";
import { shouldWakeAssigneeForIssueComment } from "../../services/issue-comment-wakeup.js";
import { ISSUE_BLOCKERS_RESOLVED_WAKE_REASON } from "../../services/issue-dependency-wakeups.js";
import { REVIEW_PATH_RECOVERY_INSTRUCTION } from "../../services/recovery/review-path-recovery.js";
import { addCompletionWakeups, type AddWakeup, type WakeupRequest } from "./comment-add-completion.js";
import { resumeDetails, type CommentPlan, type CommentState } from "./comment-add-context.js";
import type { AddedComment } from "./comment-add-deps.js";

type PlannedWakeup = { agentId: string; wakeup: WakeupRequest };

export type SavedCommentFacts = {
  comment: AddedComment;
  goalSteered: boolean;
  lostReviewPathRef: string | null;
  fromAssigneeRun: boolean;
};

/** Keeps one wakeup for each agent and issue, to avoid duplicate runs. */
function createWakeupPlan({ issue }: CommentPlan, { currentIssue }: CommentState) {
  const wakeups = new Map<string, PlannedWakeup>();
  const add: AddWakeup = (agentId, wakeup) => {
    const payloadIssueId = wakeup.payload?.issueId;
    const issueId = typeof payloadIssueId === "string" ? payloadIssueId : currentIssue.id;
    const key = `${agentId}:${issueId}`;
    if (wakeups.has(key)) return;
    if (issueId === currentIssue.id && issue.externalConversationState && currentIssue.identifier) {
      wakeup.contextSnapshot = { ...wakeup.contextSnapshot, taskKey: currentIssue.identifier };
    }
    wakeups.set(key, { agentId, wakeup });
  };
  return { add, wakeups };
}

function assigneeWakeup(plan: CommentPlan, state: CommentState, facts: SavedCommentFacts): WakeupRequest {
  const { actor } = plan;
  const { reopened, interruptedRunId } = state;
  const issueId = state.currentIssue.id;
  const commentId = facts.comment.id;
  const reason = reopened ? "issue_reopened_via_comment" : "issue_commented";
  const lostReviewPath = !reopened && facts.lostReviewPathRef
    ? {
      reviewPathLost: true,
      reviewPathConsumedRef: facts.lostReviewPathRef,
      reviewPathInstruction: REVIEW_PATH_RECOVERY_INSTRUCTION,
    }
    : {};
  const details = {
    ...(reopened ? { reopenedFrom: state.reopenFromStatus } : {}),
    ...resumeDetails(plan),
    ...(interruptedRunId ? { interruptedRunId } : {}),
    ...lostReviewPath,
  };
  return {
    source: "automation",
    triggerDetail: "system",
    reason,
    payload: { issueId, commentId, mutation: "comment", ...details },
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
    contextSnapshot: {
      issueId,
      taskId: issueId,
      commentId,
      wakeCommentId: commentId,
      ...(plan.swarmRequested ? { antigravitySwarmCommentId: commentId } : {}),
      source: reopened ? "issue.comment.reopen" : "issue.comment",
      wakeReason: reason,
      ...details,
    },
  };
}

/**
 * Reads the issue again immediately before the wake decision. A concurrent close or reassignment
 * would otherwise wake the wrong agent. The comment is already committed, so a failed read falls
 * back to the in-hand snapshot and does not stop the wakeups.
 */
async function readWakeSnapshot({ deps }: CommentPlan, { currentIssue }: CommentState) {
  const latest = await deps.svc.getById(currentIssue.id).catch((err) => {
    logger.warn(
      { err, issueId: currentIssue.id },
      "failed to re-fetch issue for comment wake decision; falling back to in-hand snapshot",
    );
    return null;
  });
  return latest ?? currentIssue;
}

async function addAssigneeWakeup(plan: CommentPlan, state: CommentState, facts: SavedCommentFacts, add: AddWakeup) {
  const snapshot = await readWakeSnapshot(plan, state);
  const assigneeId = snapshot.assigneeAgentId;
  const { actor } = plan;
  // The status comes from the snapshot after the change, so an approval (in_review -> done)
  // suppresses a stale `issue_commented` wake. An explicit resume from the run that still owns
  // this issue is redundant; one from a completed prior run remains a valid new turn.
  const wakes = shouldWakeAssigneeForIssueComment({
    selfComment: (actor.actorType === "agent" && actor.actorId === assigneeId) || facts.fromAssigneeRun,
    resumeRequested: plan.resumeRequested,
    commentCreatedByRunId: facts.comment.createdByRunId,
    issueAtCommentStart: plan.issue,
    reopened: state.reopened,
    currentStatus: snapshot.status,
  });
  if (assigneeId && !facts.goalSteered && wakes) add(assigneeId, assigneeWakeup(plan, state, facts));
}

async function logDependencyWake(
  { deps, actor }: CommentPlan,
  { currentIssue }: CommentState,
  { agentId, wakeup }: PlannedWakeup,
  wakeupRunId: string | null,
) {
  if (wakeup.reason !== ISSUE_BLOCKERS_RESOLVED_WAKE_REASON) return;
  const payload = wakeup.payload ?? {};
  await logActivity(deps.db, {
    companyId: currentIssue.companyId,
    actorType: "system",
    actorId: "issue_comment",
    agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    action: "issue.blockers_resolved_wake_emitted",
    entityType: "issue",
    entityId: typeof payload.issueId === "string" ? payload.issueId : currentIssue.id,
    details: {
      source: wakeup.contextSnapshot?.source ?? "issue.comment",
      wakeupRunId,
      idempotencyKey: wakeup.idempotencyKey ?? null,
      resolvedBlockerIssueId:
        typeof payload.resolvedBlockerIssueId === "string" ? payload.resolvedBlockerIssueId : null,
      blockerIssueIds: Array.isArray(payload.blockerIssueIds) ? payload.blockerIssueIds : [],
    },
  });
}

/** Wakes the agents that the comment concerns. The request does not wait for it. */
export async function wakeAgentsForComment(plan: CommentPlan, state: CommentState, facts: SavedCommentFacts) {
  const { add, wakeups } = createWakeupPlan(plan, state);
  if (state.stageWakeup) add(state.stageWakeup.agentId, state.stageWakeup.wakeup);
  await addAssigneeWakeup(plan, state, facts, add);
  await addCompletionWakeups(plan, state, add);
  for (const planned of wakeups.values()) {
    plan.deps.heartbeat
      .wakeup(planned.agentId, planned.wakeup)
      .then((run) => logDependencyWake(plan, state, planned, run?.id ?? null))
      .catch((err) => logger.warn(
        { err, issueId: state.currentIssue.id, agentId: planned.agentId },
        "failed to wake agent on issue comment",
      ));
  }
}
