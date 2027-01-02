import { randomUUID } from "node:crypto";
import { parseIssueExecutionState } from "../../services/issue-execution-policy.js";
import type { AdmittedUpdate } from "./issue-update-admission.js";
import { orExisting, planAssignment, type Assignment } from "./issue-update-assignment.js";
import { assertBlockedHasWayOut, assertUnblockOwnerAllowed } from "./issue-update-blocked.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import { applyStageTransition, planPolicyChange, type PolicyChange, type StageOutcome } from "./issue-update-policy.js";
import type { IssueUpdateRequest } from "./issue-update-request.js";
import { stopRunsBeforeIssueUpdate } from "./issue-update-stop-runs.js";

/** An update that is ready to save: every check passed and the runs it replaces are stopped. */
export type PlannedUpdate = AdmittedUpdate & {
  policy: PolicyChange;
  stage: StageOutcome;
  entersBlocked: boolean;
  reviewInteractionId: Awaited<ReturnType<UpdateIssueRouteDeps["assertInReviewReviewPath"]>>;
  /** The activity must commit with the task when it enters review. */
  logsWithSave: boolean;
  assignment: Assignment;
  /** Only the request with this id may finish a change that stops its own run. */
  stopId: string;
  relaysStop: boolean;
};

/** Computes the columns to write and checks the result. Returns null when the request is answered. */
export async function planIssueUpdate(
  deps: UpdateIssueRouteDeps,
  admitted: AdmittedUpdate,
): Promise<PlannedUpdate | null> {
  const { update, placement } = admitted;
  const { req, existing, actor, fields } = update;
  const policy = await planPolicyChange(deps, update);
  const stage = applyStageTransition(deps, update, policy);
  const entersBlocked = existing.status !== "blocked" && fields.status === "blocked";
  if (!(await assertBlockedStatusAllowed(deps, update, entersBlocked))) return null;
  if (!stage.changesExecutionState && !applyReviewRequest(update)) return null;
  const reviewInteractionId = await readReviewPath(deps, update);
  const entersReview = existing.status !== "in_review" && fields.status === "in_review";
  const assignment = await planAssignment(deps, update, placement.plannedParentId, stage.controlsAssignment);
  // Only this request may finish a mutation that intentionally stops its
  // own run (for example handing work to a signoff reviewer).
  const stopId = randomUUID();
  const stoppedRunId = await stopRunsBeforeIssueUpdate(deps, {
    req,
    existing,
    actor,
    requestedStatus: fields.status,
    nextAssigneeAgentId: assignment.agentId,
    nextAssigneeUserId: assignment.userId,
    assigneeWillChange: assignment.changes,
    issueMutationStopId: stopId,
  });
  return {
    ...admitted,
    policy,
    stage,
    entersBlocked,
    reviewInteractionId,
    logsWithSave: entersReview || Boolean(reviewInteractionId),
    assignment,
    stopId,
    interruptedRunId: stoppedRunId ?? admitted.interruptedRunId,
    relaysStop: await shouldRelayStop(deps, admitted, assignment),
  };
}

async function assertBlockedStatusAllowed(
  deps: UpdateIssueRouteDeps,
  { req, res, existing, fields, blockerIds }: IssueUpdateRequest,
  entersBlocked: boolean,
) {
  const nextStatus = fields.status ?? existing.status;
  if (!(await deps.assertAgentMayLeaveBlocked(req, res, existing, nextStatus))) return false;
  await assertUnblockOwnerAllowed(deps, req, existing.companyId, fields.unblockDescriptor, nextStatus);
  return (
    !entersBlocked || assertBlockedHasWayOut(deps, res, existing, blockerIds, Boolean(fields.unblockDescriptor))
  );
}

/** Adds the review request to the pending stage. Returns false when the request is answered. */
function applyReviewRequest({ res, body, existing, fields }: IssueUpdateRequest) {
  const { reviewRequest } = body;
  if (reviewRequest === undefined) return true;
  const state = parseIssueExecutionState(existing.executionState);
  if (state?.status === "pending") {
    fields.executionState = { ...state, reviewRequest };
    return true;
  }
  if (reviewRequest === null) return true;
  res.status(422).json({ error: "reviewRequest requires an active review or approval stage" });
  return false;
}

function readReviewPath(deps: UpdateIssueRouteDeps, { body, existing, fields, actor }: IssueUpdateRequest) {
  return deps.assertInReviewReviewPath({
    existing,
    updateFields: fields,
    actorType: actor.actorType,
    actorId: actor.actorId,
    actorAgentId: actor.agentId,
    actorRunId: actor.runId,
    reviewInteractionId: body.reviewInteractionId,
  });
}

/** The parent task is told about the stop when nothing else reports it. */
async function shouldRelayStop(
  { directParentReportDisabledForIssue }: UpdateIssueRouteDeps,
  { update, placement }: AdmittedUpdate,
  assignment: Assignment,
) {
  const { existing, fields } = update;
  const stops = fields.status !== existing.status && ["blocked", "cancelled"].includes(fields.status);
  if (!stops || !orExisting(placement.plannedParentId, existing.parentId)) return false;
  return directParentReportDisabledForIssue({
    companyId: existing.companyId,
    projectId: orExisting(fields.projectId, existing.projectId),
    executionPolicy: orExisting(fields.executionPolicy, existing.executionPolicy),
    assigneeAgentId: assignment.agentId,
    checkoutRunId: existing.checkoutRunId,
    executionRunId: existing.executionRunId,
  });
}
