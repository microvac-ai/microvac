import { getExecutionBlocker } from "../../services/execution-blocker.js";
import { logActivity } from "../../services/index.js";
import {
  isAssigneeSelfCommentOnTerminalIssue,
  shouldHumanCommentResumeInProgressScheduledRetry,
  shouldImplicitlyMoveCommentedIssueToTodo,
} from "./comment-reopen-rules.js";
import { isClosedIssueStatus } from "./issue-status.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { IssueUpdateRequest } from "./issue-update-request.js";

type ScheduledRetry = Awaited<ReturnType<UpdateIssueRouteDeps["svc"]["getCurrentScheduledRetry"]>>;

export type ResumePlan = {
  scheduledRetry: ScheduledRetry | null;
  /** The comment replaces the scheduled retry of the task. */
  resumesRetry: boolean;
  /** The request, or its comment, sends the task back to work. */
  movesToTodo: boolean;
  hasUnresolvedBlockers: boolean;
  cancelledRetryRunId: string | null;
};

/** The agent that owns the task when the update names nobody else. */
function requestedAssignee({ assigneeAgentId, existing }: IssueUpdateRequest) {
  return assigneeAgentId === undefined ? existing.assigneeAgentId : assigneeAgentId;
}

/** Decides whether the request or its comment sends the task back to work. */
export async function planResume(deps: UpdateIssueRouteDeps, update: IssueUpdateRequest): Promise<ResumePlan> {
  const { existing, commentBody, actor } = update;
  const assigneeAgentId = requestedAssignee(update);
  const commentMayResumeRetry = shouldHumanCommentResumeInProgressScheduledRetry({
    hasComment: !!commentBody,
    issueStatus: existing.status,
    assigneeAgentId,
    actorType: actor.actorType,
  });
  const scheduledRetry = commentMayResumeRetry ? await deps.svc.getCurrentScheduledRetry(existing.id) : null;
  const resumesRetry = scheduledRetry?.status === "scheduled_retry" && scheduledRetry.agentId === assigneeAgentId;
  return {
    scheduledRetry,
    resumesRetry,
    movesToTodo: await shouldMoveToTodo(deps, update, resumesRetry),
    hasUnresolvedBlockers: false,
    cancelledRetryRunId: null,
  };
}

async function shouldMoveToTodo({ db }: UpdateIssueRouteDeps, update: IssueUpdateRequest, resumesRetry: boolean) {
  const { existing, commentBody, body, actor } = update;
  const assigneeSelfComment = isAssigneeSelfCommentOnTerminalIssue({
    hasCommentBody: !!commentBody,
    resumeRequested: body.resume === true,
    issueStatus: existing.status,
    assigneeAgentId: existing.assigneeAgentId,
    actorType: actor.actorType,
    actorId: actor.actorId,
  });
  if (assigneeSelfComment) return false;
  if (existing.status === "blocked" && commentBody) {
    const blocker = await getExecutionBlocker(db, existing.companyId, existing.id);
    if (blocker?.workspaceRepairRequired) return false;
  }
  return Boolean(body.reopen) || body.resume === true || commentMovesToTodo(update) || resumesRetry;
}

function commentMovesToTodo(update: IssueUpdateRequest) {
  const { existing, commentBody, blockerIds, actor } = update;
  if (!commentBody) return false;
  return shouldImplicitlyMoveCommentedIssueToTodo({
    issueStatus: existing.status,
    assigneeAgentId: requestedAssignee(update),
    actorType: actor.actorType,
    actorId: actor.actorId,
    actorRunId: actor.runId,
    checkoutRunId: existing.checkoutRunId,
    executionRunId: existing.executionRunId,
    requestAddsExplicitBlockers: blockerIds !== null && blockerIds.length > 0,
  });
}

/** Reads the blockers of a blocked task that goes back to work. Returns false when the request is answered. */
export async function assertBlockersAllowResume(
  { svc }: UpdateIssueRouteDeps,
  { res, body, existing }: IssueUpdateRequest,
  plan: ResumePlan,
): Promise<boolean> {
  if (existing.status !== "blocked" || !plan.movesToTodo) return true;
  plan.hasUnresolvedBlockers = (await svc.getDependencyReadiness(existing.id)).unresolvedBlockerCount > 0;
  if (body.resume !== true || !plan.hasUnresolvedBlockers) return true;
  res.status(409).json({ error: "Issue follow-up blocked by unresolved blockers" });
  return false;
}

/** True when an agent changes more than the comments of the task. */
export function isAgentWork({ req, body, fields }: IssueUpdateRequest) {
  return (
    req.actor.type === "agent" &&
    (Object.keys(fields).length > 0 || body.reviewRequest !== undefined || body.hiddenAt !== undefined)
  );
}

/** Limits how many other tasks one run may change. Returns false when the request is answered. */
export async function assertWithinRunCap(
  { assertCrossIssueInfluenceWithinRunCap: withinCap }: UpdateIssueRouteDeps,
  { req, res, existing, commentBody }: IssueUpdateRequest,
  agentWork: boolean,
): Promise<boolean> {
  if (agentWork && !(await withinCap(req, res, existing, "update"))) return false;
  return !commentBody || withinCap(req, res, existing, "comment");
}

/** Stops the active run when the comment asks for it. Returns null when the request is answered. */
export async function interruptActiveRun(
  deps: UpdateIssueRouteDeps,
  { req, res, body, existing, commentBody, actor }: IssueUpdateRequest,
): Promise<{ runId: string | null } | null> {
  if (!body.interrupt) return { runId: null };
  if (!commentBody) {
    res.status(400).json({ error: "Interrupt is only supported when posting a comment" });
    return null;
  }
  if (req.actor.type !== "board") {
    res.status(403).json({ error: "Only board users can interrupt active runs from issue comments" });
    return null;
  }
  const run = await deps.resolveActiveIssueRun(existing);
  const cancelled = run
    ? await deps.heartbeat.cancelRun(
        run.id,
        "Interrupted by board comment",
        deps.operatorInterruptCancelOptions({ issueId: existing.id, actor }),
      )
    : null;
  if (!cancelled) return { runId: null };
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
    issueId: existing.id,
    details: {
      agentId: cancelled.agentId,
      source: "issue_comment_interrupt",
      issueId: existing.id,
      cancellationKind: "operator_interrupted",
      operatorInterrupted: true,
    },
  });
  return { runId: cancelled.id };
}

/** True when the task was closed, or was blocked by something that is now resolved. */
export function canReopen({ existing }: IssueUpdateRequest, plan: ResumePlan) {
  return isClosedIssueStatus(existing.status) || (existing.status === "blocked" && !plan.hasUnresolvedBlockers);
}

/** Sends the task back to work when the plan says so, and cancels the retry that the comment replaces. */
export async function applyResume(deps: UpdateIssueRouteDeps, update: IssueUpdateRequest, plan: ResumePlan) {
  const { body, existing, commentBody, fields, actor } = update;
  if (!commentBody) return;
  const reopens = plan.movesToTodo && (canReopen(update, plan) || plan.resumesRetry);
  if (reopens && fields.status === undefined) fields.status = "todo";
  if (!plan.resumesRetry || fields.status !== "todo") return;
  plan.cancelledRetryRunId = await deps.cancelScheduledRetrySupersededByComment({
    scheduledRetryRunId: plan.scheduledRetry?.runId,
    issue: existing,
    actor,
  });
  if (plan.cancelledRetryRunId) return;
  plan.resumesRetry = false;
  const askedForTodo = body.reopen || body.resume === true || body.status !== undefined;
  if (!askedForTodo) delete fields.status;
}
