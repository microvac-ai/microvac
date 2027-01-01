import { retainBacklogHumanAssignment } from "../../services/human-directed-work.js";
import { publishActivity } from "../../services/index.js";
import { parseIssueExecutionState } from "../../services/issue-execution-policy.js";
import { buildExecutionStageWakeup } from "./execution-stage-wakeup.js";
import { isClosedIssueStatus } from "./issue-status.js";
import { logIssueUpdated, type IssueUpdateOutcome } from "./issue-update-activity.js";
import { changesText } from "./issue-update-admission.js";
import {
  cancelRunOfCancelledIssue,
  describeWorkspaceChange,
  notifyUnblockOwner,
  readUpdatedBlockers,
  reportActorRunActivity,
  syncIssueReferences,
} from "./issue-update-after-save.js";
import { addIssueUpdateComment, visibleReferences } from "./issue-update-comment.js";
import type { commitIssueUpdate } from "./issue-update-commit.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import { recordIssueUpdateFollowUps } from "./issue-update-follow-ups.js";
import type { PlannedUpdate } from "./issue-update-plan.js";
import type { IssueUpdateRequest } from "./issue-update-request.js";
import { sendUpdatedIssue, watchPullRequestCi } from "./issue-update-response.js";
import { canReopen } from "./issue-update-resume.js";
import type { UpdatedIssue } from "./issue-update-wakeup-queue.js";
import { wakeAgentsAfterIssueUpdate } from "./issue-update-wakeups.js";

type Saved = NonNullable<Awaited<ReturnType<typeof commitIssueUpdate>>>;
type CommentResult = Awaited<ReturnType<typeof addIssueUpdateComment>>;

/** Does the work that follows a saved update, then answers the request. */
export async function finishIssueUpdate(deps: UpdateIssueRouteDeps, plan: PlannedUpdate, saved: Saved) {
  const { update, placement, recovery } = plan;
  const { id, req, res, body, actor, commentBody } = update;
  const settled = await settleSavedIssue(deps, plan, saved);
  const { issue, references, blockers } = settled;
  const previous = Object.fromEntries(Object.entries(issue.changes ?? {}).map(([key, change]) => [key, change.from]));
  const workspaceChange = await describeWorkspaceChange(deps, update.existing, issue, previous);
  const outcome = describeOutcome(plan, issue, previous);
  const activeRecovery = await revalidateRecovery(deps, plan, outcome);
  if (!plan.logsWithSave) {
    await logIssueUpdated(deps, outcome, {
      hasComment: Boolean(commentBody),
      fields: { ...update.fields, ...placement.activityDetails },
      previous,
      reviewInteractionId: plan.reviewInteractionId,
      cancelledStatusRunId: settled.cancelledRunId,
      workspaceChange,
      referenceDiff: references?.diff ?? null,
    });
  }
  await recordFollowUps(deps, plan, issue, blockers?.relations ?? null);
  const referencesBefore = references?.after ?? null;
  const commentResult = commentBody
    ? await addIssueUpdateComment(deps, outcome, {
        id,
        body: commentBody,
        clientRequestId: body.commentClientRequestId,
        saved: saved.comment,
        referencesBefore,
      })
    : null;
  const shownReferences =
    commentResult?.references ??
    (referencesBefore ? await visibleReferences(deps, req, issue.companyId, referencesBefore) : {});
  const comment = commentResult?.comment ?? saved.comment;
  await wakeAgents(deps, plan, outcome, { comment, commentResult, stopRelay: saved.stopRelay });
  await deps.queueTaskWatchdogEvaluation(issue, actor.runId);
  const prCiWatch = await watchPullRequestCi(deps, issue, actor, plan.pullRequest);
  const response = {
    ...issue,
    ...blockers?.response,
    ...(recovery && !activeRecovery ? { activeRecoveryAction: null } : {}),
    ...shownReferences,
  };
  sendUpdatedIssue(req, res, response, comment, {
    ...(placement.adjusted ? { parentAdjusted: placement.adjusted } : {}),
    ...prCiWatch,
  });
}

/** Publishes what the save collected and brings the linked records up to date. */
async function settleSavedIssue(deps: UpdateIssueRouteDeps, plan: PlannedUpdate, saved: Saved) {
  const { update, runToCancel } = plan;
  const { req, body, existing, actor, blockerIds } = update;
  for (const publication of saved.publications) publishActivity(publication);
  await deps.flushIssuePostCommitActions(saved.actions);
  const issue = plan.entersBlocked ? await notifyUnblockOwner(deps, saved.issue) : saved.issue;
  const cancelledRunId =
    runToCancel && runToCancel.id !== plan.interruptedRunId
      ? await cancelRunOfCancelledIssue(deps, existing, actor, runToCancel)
      : null;
  if (body.assigneeAgentId !== undefined) await retainBacklogHumanAssignment(deps.db, issue, actor);
  const references = changesText(update) ? await syncIssueReferences(deps, issue.id, plan.referencesBefore) : null;
  const blockers = blockerIds ? await readUpdatedBlockers(deps, req, issue, blockerIds) : null;
  await deps.routinesSvc.syncRunStatusForIssue(issue.id);
  await reportActorRunActivity(deps, actor.runId);
  return { issue, cancelledRunId, references, blockers };
}

/**
 * Use the service's row-lock-backed receipt as the activity source of truth.
 * Requested fields alone miss server-side effects such as cleared run locks,
 * status timestamps, goal fallback, and normalized relation arrays.
 */
function describeOutcome(
  { update, resume, interruptedRunId }: PlannedUpdate,
  issue: UpdatedIssue,
  previous: Record<string, unknown>,
): IssueUpdateOutcome {
  const { req, body, existing, actor, authorizationReason, commentBody } = update;
  const returnsToTodo = previous.status !== undefined && issue.status === "todo";
  const reopened = Boolean(commentBody) && resume.movesToTodo && canReopen(update, resume) && returnsToTodo;
  const supersedesRetry = resume.resumesRetry && existing.status === "in_progress" && returnsToTodo;
  return {
    req,
    issue,
    actor,
    authorizationReason,
    resumeRequested: body.resume === true,
    reopened,
    reopenFromStatus: reopened ? existing.status : null,
    supersededRetry: supersedesRetry
      ? { runId: resume.scheduledRetry?.runId ?? null, cancelledRunId: resume.cancelledRetryRunId }
      : null,
    interruptedRunId,
  };
}

function ownerChanged(existing: IssueUpdateRequest["existing"], issue: UpdatedIssue) {
  return existing.assigneeAgentId !== issue.assigneeAgentId || existing.assigneeUserId !== issue.assigneeUserId;
}

function leavesBlocked({ body, existing }: IssueUpdateRequest, { issue, reopened }: IssueUpdateOutcome) {
  return existing.status === "blocked" && issue.status === "todo" && (body.status !== undefined || reopened);
}

function revalidateRecovery(deps: UpdateIssueRouteDeps, plan: PlannedUpdate, outcome: IssueUpdateOutcome) {
  const { body, existing, actor, blockerIds } = plan.update;
  const { issue, reopened, resumeRequested } = outcome;
  return deps.revalidateActiveSourceRecoveryAfterCommittedWrite({
    issue,
    trigger: "issue_update",
    actor,
    activeRecoveryAction: plan.recovery ?? undefined,
    statusChanged: existing.status !== issue.status,
    assigneeChanged: ownerChanged(existing, issue),
    blockersChanged: blockerIds !== null,
    executionPolicyChanged: body.executionPolicy !== undefined,
    monitorChanged: plan.policy.monitorChanged,
    resumeRequested,
    reopened,
    blockedToTodoRecovery: leavesBlocked(plan.update, outcome),
  });
}

function recordFollowUps(
  deps: UpdateIssueRouteDeps,
  { update, policy }: PlannedUpdate,
  issue: UpdatedIssue,
  nextRelations: Parameters<typeof recordIssueUpdateFollowUps>[1]["nextRelations"],
) {
  const { req, existing, actor, blockerIds, previousRelations } = update;
  return recordIssueUpdateFollowUps(deps, {
    existing,
    issue,
    actor,
    runOwnerUserId: req.actor.type === "agent" ? req.actor.onBehalfOfUserId : null,
    requestedBlockerIds: blockerIds,
    previousRelations,
    nextRelations,
    previousExecutionPolicy: policy.previous,
    nextExecutionPolicy: policy.next,
  });
}

/** True when the requested status sends a waiting, closed or reviewed task back to work. */
function statusRestartsWork(update: IssueUpdateRequest, outcome: IssueUpdateOutcome) {
  if (leavesBlocked(update, outcome)) return true;
  const { body, existing, actor } = update;
  const { status } = outcome.issue;
  if (body.status === undefined) return false;
  if (existing.status === "backlog") return status !== "backlog";
  const resumesReview = actor.actorType === "user" && existing.status === "in_review";
  return status === "todo" && (isClosedIssueStatus(existing.status) || resumesReview);
}

/** Starts the wakeups. The answer does not wait for them. */
async function wakeAgents(
  deps: UpdateIssueRouteDeps,
  { update }: PlannedUpdate,
  outcome: IssueUpdateOutcome,
  { comment, commentResult, stopRelay }: Pick<Saved, "comment" | "stopRelay"> & { commentResult: CommentResult | null },
) {
  const { id, body, existing, actor, blockerIds } = update;
  const { issue, interruptedRunId, resumeRequested, reopened, reopenFromStatus } = outcome;
  const commentIsFromAssigneeRun = comment
    ? await deps.commentWasCreatedByAssigneeRun(comment, issue.assigneeAgentId)
    : false;
  const executionStageWakeup = buildExecutionStageWakeup({
    issueId: issue.id,
    previousState: parseIssueExecutionState(existing.executionState),
    nextState: parseIssueExecutionState(issue.executionState),
    interruptedRunId,
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
  });
  void wakeAgentsAfterIssueUpdate(deps, {
    id,
    existing,
    issue,
    actor,
    comment,
    commentIsFromAssigneeRun,
    goalCommentSteered: commentResult?.goalCommentSteered ?? false,
    executionStageWakeup,
    assigneeChanged: ownerChanged(existing, issue),
    statusRestartsWork: statusRestartsWork(update, outcome),
    blockerSetEdited: blockerIds !== null,
    deferWakeForGoal: body.deferWakeForGoal === true,
    resumeRequested,
    reopened,
    reopenFromStatus,
    interruptedRunId,
    lostReviewPathRef: commentResult?.lostReviewPathRef ?? null,
    stopRelay,
  });
}
