import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { PlannedUpdate } from "./issue-update-plan.js";
import { saveIssueUpdate, type SaveIssueUpdateInput } from "./issue-update-save.js";
import type { UpdatedIssue } from "./issue-update-wakeup-queue.js";

/** Opens the workspace again when needed, then saves the update. Returns null when the request is answered. */
export async function commitIssueUpdate(deps: UpdateIssueRouteDeps, plan: PlannedUpdate) {
  const { req, res, existing } = plan.update;
  const reopened = await reopenWorkspace(deps, plan);
  if (!reopened) return null;
  const result: { issue: UpdatedIssue | null } = { issue: null };
  // Clear the reopen-pending flag if this update leaves the issue terminal, so
  // the rebuilt worktree does not leak. The guard reads the saved task when the
  // response ends, so it also covers a null return and a thrown error. It clears
  // only the fence this request installed, keyed by its generation.
  deps.guardReopenedWorkspaceConsumption({
    req,
    res,
    issue: existing,
    ...reopened,
    finalIssueStatus: () => result.issue?.status,
  });
  const { issue, ...effects } = await saveIssueUpdate(deps, saveInput(plan));
  result.issue = issue;
  if (issue) return { issue, ...effects };
  res.status(404).json({ error: "Issue not found" });
  return null;
}

/**
 * Reopen the closed isolated workspace only after every access, validation,
 * and policy gate passes, and just before the update persists. A rejected
 * update must not rebuild and republish the workspace as active, because the
 * issue stays terminal and the reaper then skips the leaked workspace.
 */
async function reopenWorkspace(deps: UpdateIssueRouteDeps, { update, closedWorkspace, agentWork }: PlannedUpdate) {
  const { req, res, existing, commentBody } = update;
  const untouched = { workspace: null, generation: null };
  if (!closedWorkspace || !(commentBody || agentWork)) return untouched;
  const reopen = await deps.reopenClosedIssueExecutionWorkspaceOrRespond(req, res, existing, closedWorkspace, {
    deferForOtherTask: true,
  });
  if (reopen === null) return null;
  // Install the guard only when this request set the reopen-pending flag. A
  // concurrent request that found the workspace already open must not clear
  // the flag that the actual reopener still owns.
  return reopen.outcome === "reopened" ? { workspace: closedWorkspace, generation: reopen.generation } : untouched;
}

function saveInput(plan: PlannedUpdate): SaveIssueUpdateInput {
  const { id, req, existing, actor, authorizationReason, body, commentBody, fields, assigneeAgentId } = plan.update;
  return {
    id,
    req,
    existing,
    actor,
    authorizationReason,
    data: columnsToSave(plan),
    nextStatus: fields.status,
    comment: commentBody
      ? {
          body: commentBody,
          clientRequestId: body.commentClientRequestId,
          attachmentIds: body.attachmentIds,
          withAdapterOverrides: fields.assigneeAdapterOverrides !== undefined,
        }
      : null,
    decision: plan.stage.decision,
    relayStop: plan.relaysStop,
    reviewGuard: reviewGuard(plan),
    reviewActivity: plan.logsWithSave ? reviewActivity(plan) : null,
    requestedAssignee: { assigneeAgentId, assigneeUserId: body.assigneeUserId },
  };
}

function columnsToSave(plan: PlannedUpdate): SaveIssueUpdateInput["data"] {
  const { update, placement, assignment, interruptedRunId, stopId } = plan;
  const { req, actor, body, fields } = update;
  return {
    ...fields,
    ...(fields.parentId !== undefined ? { parentDepthPolicy: placement.depthPolicy } : {}),
    ...(placement.expectedParentId !== undefined ? { expectedParentId: placement.expectedParentId } : {}),
    workspaceSelectionActor: req.actor,
    expectedExecutionPolicy: body.expectedExecutionPolicy,
    expectedStatusVersion: body.expectedStatusVersion,
    ...(assignment.executionLock ? { expectedExecutionLock: assignment.executionLock } : {}),
    actorAgentId: actor.agentId ?? null,
    actorRunId: actor.agentId ? actor.runId : null,
    actorRunStopId: actor.agentId && interruptedRunId === actor.runId ? stopId : null,
    actorUserId: actor.actorType === "user" ? actor.actorId : null,
  };
}

function reviewGuard({ update, stage, touchesReview }: PlannedUpdate): SaveIssueUpdateInput["reviewGuard"] {
  if (!touchesReview) return null;
  const { body, fields, mcpParticipationChange } = update;
  return {
    fromMcp: mcpParticipationChange,
    requestedPolicy: body.reviewPolicy,
    // A deferred native approval is still a review verdict even though
    // its status write is left to the run's finish report.
    decidesReview: ["done", "cancelled"].includes(fields.status) || stage.deferredApproval,
  };
}

function reviewActivity({ update, placement, reviewInteractionId, interruptedRunId }: PlannedUpdate) {
  return {
    ...update.fields,
    ...placement.activityDetails,
    ...(reviewInteractionId ? { reviewInteractionId } : {}),
    ...(update.commentBody ? { source: "comment" } : {}),
    ...(update.body.resume === true ? { resumeIntent: true, followUpRequested: true } : {}),
    ...(interruptedRunId ? { interruptedRunId } : {}),
  };
}
