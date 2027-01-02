import type { Request } from "express";
import { parseObject } from "../../adapters/utils.js";
import { HttpError, conflict } from "../../errors.js";
import { recordNativeHumanSelfHandoff } from "../../services/native-runtime/native-human-self-handoff.js";
import type { ActiveIssueRun, CommentIssue } from "./comment-route-deps.js";
import type { RouteActor } from "./issue-activity.js";
import { isClosedIssueStatus } from "./issue-status.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";

type StopDeps = Pick<
  UpdateIssueRouteDeps,
  | "db"
  | "heartbeat"
  | "resolveActiveIssueRun"
  | "resolveQueuedOutgoingAssigneeRun"
  | "stopRunnerGoalForOwnershipChange"
>;

export type StopRunsInput = {
  req: Request;
  existing: CommentIssue;
  actor: RouteActor;
  requestedStatus: unknown;
  nextAssigneeAgentId: string | null;
  nextAssigneeUserId: string | null;
  assigneeWillChange: boolean;
  /** Only the request with this id may finish a change that stops its own run. */
  issueMutationStopId: string;
};
type OwnedInput = StopRunsInput & { agentId: string };

/**
 * Stops the run of the current assignee when the update takes the task away from it or closes the task.
 * Returns the id of the stopped run, if any.
 */
export async function stopRunsBeforeIssueUpdate(deps: StopDeps, input: StopRunsInput): Promise<string | null> {
  const { req, existing, requestedStatus } = input;
  const agentId = existing.assigneeAgentId;
  // An MCP client never stops a run.
  if (req.actor.source === "mcp_oauth" || !agentId) return null;
  if (input.assigneeWillChange) return stopBeforeReassignment(deps, { ...input, agentId });
  const closes =
    typeof requestedStatus === "string" &&
    requestedStatus !== existing.status &&
    isClosedIssueStatus(requestedStatus);
  return closes ? stopBeforeClosing(deps, { ...input, agentId }) : null;
}

async function stopBeforeReassignment(deps: StopDeps, input: OwnedInput) {
  const { existing, agentId, nextAssigneeUserId } = input;
  await deps.stopRunnerGoalForOwnershipChange({ companyId: existing.companyId, issueId: existing.id, agentId });
  const run = (await deps.resolveActiveIssueRun(existing)) ?? (await deps.resolveQueuedOutgoingAssigneeRun(existing));
  if (!run) return null;
  if (nextAssigneeUserId !== null && isHumanSelfHandoff(input, run)) {
    await recordSelfHandoff(deps, existing, run, nextAssigneeUserId);
    return null;
  }
  const cancelled = await cancelForReassignment(deps, input, run);
  if (cancelled?.status !== "cancelled") await assertRunWillStop(deps, run.id);
  return run.id;
}

/**
 * The run handing its own task to a person finishes its turn instead of
 * cancelling itself. Native and legacy alike: the reassignment clears
 * the execution lock, the native tool binding and finalizer stop acting
 * for a task the run no longer owns, and later REST mutations from the
 * outgoing run are rejected (assertHandedOffRunTaskOwnership).
 */
function isHumanSelfHandoff({ req, existing, nextAssigneeAgentId }: OwnedInput, run: ActiveIssueRun) {
  const isOwnAgent =
    req.actor.type === "agent" &&
    req.actor.source === "agent_jwt" &&
    nextAssigneeAgentId === null &&
    req.actor.agentId === existing.assigneeAgentId;
  return isOwnAgent && isRunOfActorOnIssue(req, existing, run);
}

function isRunOfActorOnIssue(req: Request, existing: CommentIssue, run: ActiveIssueRun) {
  return (
    (run.runtimeMode === "legacy" || run.runtimeMode === "native") &&
    run.id === req.actor.runId &&
    run.agentId === req.actor.agentId &&
    run.companyId === existing.companyId &&
    run.contextSnapshot?.issueId === existing.id
  );
}

/**
 * Record the native hand-off on the run before the task changes, so the
 * run's terminal fence accepts the task it gave away. A failed update
 * leaves the record unused: the fence also requires the person to own it.
 */
async function recordSelfHandoff({ db }: StopDeps, existing: CommentIssue, run: ActiveIssueRun, assigneeUserId: string) {
  if (run.runtimeMode !== "native") return;
  const recorded = await recordNativeHumanSelfHandoff(db, {
    companyId: existing.companyId,
    runId: run.id,
    agentId: run.agentId,
    issueId: existing.id,
    assigneeUserId,
  });
  if (recorded) return;
  // The run is no longer the running native run of this task: do not
  // save an assignment its own terminal fence would then refuse.
  throw conflict("The run handing off this task is no longer running it. Read the task again and retry.", {
    code: "native_self_handoff_run_changed",
    runId: run.id,
  });
}

async function cancelForReassignment({ heartbeat }: StopDeps, input: OwnedInput, run: ActiveIssueRun) {
  try {
    return await heartbeat.cancelRun(run.id, "Cancelled before issue reassignment", {
      errorCode: "issue_reassigned",
      suppressImmediateRecovery: true,
      resultJson: { reassignmentStopConfirmed: true, issueMutationStopId: input.issueMutationStopId },
      eventMessage: "run cancelled before issue reassignment",
      eventPayload: { issueId: input.existing.id },
    });
  } catch (error) {
    // The durable Stop intent is committed; only its remote owner's
    // acknowledgement is outstanding. Settle it like any pending Stop.
    if (error instanceof HttpError && parseObject(error.details).code === "native_stop_pending") return null;
    throw error;
  }
}

/**
 * A native Stop can outlast this request. Once its durable fence is
 * committed the stop will complete, so apply the reassignment now:
 * the new assignee's wake defers behind the stopping run and is
 * promoted when it releases the issue. Refusing here would stop the
 * work but drop the reassignment. A run that already finished on its
 * own needs no stop. A failed native run may still own a same-run
 * retry, so it keeps requiring a confirmed stop.
 */
async function assertRunWillStop({ heartbeat }: StopDeps, runId: string) {
  // Read the server-owned Stop fence through the bounded evidence projection,
  // which is available even where the presentation projection hides resultJson.
  const current = await heartbeat.getRun(runId, { includeExecutionEvidence: true });
  if (current && (finishedWithoutRetry(current) || stopDurablyRequested(current))) return;
  throw conflict("The active agent run could not be stopped before reassignment", {
    code: "runner_goal_reassignment_stop_unconfirmed",
    runId,
  });
}

type StoredRun = { status: string; runtimeMode?: string | null; resultJson?: unknown };

function finishedWithoutRetry({ status, runtimeMode }: StoredRun) {
  return (
    ["succeeded", "cancelled", "timed_out", "interrupted"].includes(status) ||
    (status === "failed" && runtimeMode !== "native")
  );
}

function stopDurablyRequested({ status, runtimeMode, resultJson }: StoredRun) {
  return (
    runtimeMode === "native" &&
    ["running", "queued"].includes(status) &&
    parseObject(resultJson).reassignmentStopRequested === true
  );
}

async function stopBeforeClosing(deps: StopDeps, input: OwnedInput) {
  const { req, existing, actor, agentId } = input;
  const goalStopAction = await deps.stopRunnerGoalForOwnershipChange({
    companyId: existing.companyId,
    issueId: existing.id,
    agentId,
  });
  const isBoard = req.actor.type === "board";
  if (!goalStopAction && !(isBoard && existing.executionRunId)) return null;
  const run = await deps.resolveActiveIssueRun(existing);
  // Closing a native task revokes its tool binding. Retire the board's
  // active executor before releasing that binding, even without a goal.
  const mustStop = goalStopAction || (isBoard && run?.runtimeMode === "native");
  if (!run || !mustStop) return null;
  const cancelled = await deps.heartbeat.cancelRun(run.id, "Cancelled before issue terminalization", {
    errorCode: "issue_terminalized",
    resultJson: {
      terminalizationStopConfirmed: true,
      issueMutationStopId: input.issueMutationStopId,
      ...(actor.actorType === "user" ? { cancelledByActorType: "user", cancelledByUserId: actor.actorId } : {}),
    },
    eventMessage: "run cancelled before issue terminalization",
    eventPayload: { issueId: existing.id, status: input.requestedStatus },
  });
  if (cancelled?.status === "cancelled") return cancelled.id;
  throw conflict("The active agent run could not be stopped before terminalizing the issue", {
    code: "runner_goal_terminalization_stop_unconfirmed",
    runId: run.id,
  });
}
