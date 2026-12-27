import { logActivity } from "../../services/index.js";
import {
  resumeDetails,
  supersededRetryDetails,
  type CommentPlan,
  type CommentState,
} from "./comment-add-context.js";
import { logIssueActivity } from "./issue-activity.js";
import { isClosedIssueStatus } from "./issue-status.js";

/**
 * Reopens the closed isolated workspace, only after every access, resume-intent, blocker, and
 * run-cap gate passes. A rejected comment must not rebuild and republish the workspace as active,
 * because the issue stays terminal and the reaper then skips the leaked workspace.
 * Returns null when the request got a refusal.
 */
export async function openCommentWorkspace(plan: CommentPlan): Promise<CommentState | null> {
  const { deps, req, res, issue, closedWorkspace } = plan;
  const outcome = closedWorkspace
    ? await deps.reopenClosedIssueExecutionWorkspaceOrRespond(
      req, res, issue, closedWorkspace, { deferForOtherTask: true },
    )
    : null;
  if (closedWorkspace && !outcome) return null;
  // Install the guard only when this request set the reopen-pending flag. A concurrent request
  // that found the workspace already open must not clear the flag that the actual reopener owns.
  const reopenedHere = outcome?.outcome === "reopened";
  const state: CommentState = {
    currentIssue: issue,
    issueBeforeDecision: issue,
    reopened: false,
    reopenFromStatus: null,
    retrySuperseded: false,
    cancelledRetryRunId: null,
    interruptedRunId: null,
    stageWakeup: null,
  };
  // Clear the reopen-pending flag if this comment leaves the issue terminal, so the rebuilt
  // worktree does not leak. The guard reads the issue when the response ends, so it covers a
  // rejected move, a thrown error, and a comment that keeps the issue terminal. It clears only
  // the fence this request installed, keyed by its generation.
  deps.guardReopenedWorkspaceConsumption({
    req,
    res,
    issue,
    workspace: reopenedHere ? closedWorkspace : null,
    generation: reopenedHere ? outcome.generation : null,
    finalIssueStatus: () => state.currentIssue.status,
  });
  return state;
}

async function cancelSupersededRetry(plan: CommentPlan, state: CommentState) {
  if (!plan.movesToTodo || !plan.resumesScheduledRetry) return false;
  state.cancelledRetryRunId = await plan.deps.cancelScheduledRetrySupersededByComment({
    scheduledRetryRunId: plan.scheduledRetryRunId,
    issue: plan.issue,
    actor: plan.actor,
  });
  return state.cancelledRetryRunId !== null;
}

/** Returns false when the issue does not exist any more. */
export async function moveCommentedIssueToTodo(plan: CommentPlan, state: CommentState): Promise<boolean> {
  const { deps, res, id, issue, actor } = plan;
  const resumesRetry = await cancelSupersededRetry(plan, state);
  const reopens = isClosedIssueStatus(issue.status) || (issue.status === "blocked" && !plan.hasUnresolvedBlockers);
  if (!plan.movesToTodo || (!reopens && !resumesRetry)) return true;
  const moved = await deps.svc.update(id, { status: "todo" });
  if (!moved) {
    res.status(404).json({ error: "Issue not found" });
    return false;
  }
  state.retrySuperseded = resumesRetry && issue.status === "in_progress";
  state.reopened = reopens;
  state.reopenFromStatus = reopens ? issue.status : null;
  state.currentIssue = moved;
  await logIssueActivity(deps.db, moved, actor, "issue.updated", {
    status: "todo",
    ...(reopens ? { reopened: true, reopenedFrom: state.reopenFromStatus } : {}),
    ...supersededRetryDetails(plan, state),
    source: "comment",
    ...resumeDetails(plan),
    identifier: moved.identifier,
  });
  return true;
}

/** Returns false when the request got a refusal. */
export async function interruptCommentedRun(plan: CommentPlan, state: CommentState): Promise<boolean> {
  const { deps, req, res, actor } = plan;
  if (req.body.interrupt !== true) return true;
  if (req.actor.type !== "board") {
    res.status(403).json({ error: "Only board users can interrupt active runs from issue comments" });
    return false;
  }
  const issueId = state.currentIssue.id;
  const run = await deps.resolveActiveIssueRun(state.currentIssue);
  if (!run) return true;
  const cancelled = await deps.heartbeat.cancelRun(
    run.id, "Interrupted by board comment", deps.operatorInterruptCancelOptions({ issueId, actor }),
  );
  if (!cancelled) return true;
  state.interruptedRunId = cancelled.id;
  await logActivity(deps.db, {
    companyId: cancelled.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    action: "heartbeat.cancelled",
    entityType: "heartbeat_run",
    entityId: cancelled.id,
    issueId,
    details: {
      agentId: cancelled.agentId,
      source: "issue_comment_interrupt",
      issueId,
      cancellationKind: "operator_interrupted",
      operatorInterrupted: true,
    },
  });
  return true;
}
