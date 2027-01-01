import { isConversation } from "../../services/agent-conversations.js";
import { getExecutionBlocker } from "../../services/execution-blocker.js";
import { getActorInfo } from "../authz.js";
import type { AddCommentRequest, CommentPlan, PermittedComment } from "./comment-add-context.js";
import { auditAgentIssueCommentAttributionSpoof, issueWriteAuthorizationReason } from "./comment-attribution.js";
import {
  isAssigneeSelfCommentOnTerminalIssue,
  shouldHumanCommentResumeInProgressScheduledRetry,
  shouldImplicitlyMoveCommentedIssueToTodo,
} from "./comment-reopen-rules.js";
import type { RouteActor } from "./issue-activity.js";
import { isClosedIssueStatus } from "./issue-status.js";
import { readNonEmptyString } from "./json-values.js";

type FollowUpIntent = { reopen: boolean; resume: boolean };

/** Returns null when the request got a refusal. */
export async function permitComment(request: AddCommentRequest): Promise<PermittedComment | null> {
  const { deps, req, res, issue } = request;
  if (req.actor.type === "agent" && req.body.onBehalfOfUserId != null) {
    await auditAgentIssueCommentAttributionSpoof({
      db: deps.db, req, issue, surface: "issue.comment.create",
      requestedValue: readNonEmptyString(req.body.onBehalfOfUserId),
    });
    await deps.denyIssueWrite(req, res, issue, "issue_write_attribution_spoof_rejected");
    return null;
  }
  const access = await deps.assertAgentIssueCommentAllowed(req, res, issue);
  if (!access) return null;
  const authorizationReason = issueWriteAuthorizationReason(req, access);
  const { presentation, metadata } = req.body;
  if (!deps.assertStructuredCommentFieldsAllowed(req, res, { presentation, metadata })) return null;
  return { ...request, access, authorizationReason };
}

function isOtherAgentsIssue({ req, issue }: PermittedComment) {
  return req.actor.type === "agent" && issue.assigneeAgentId !== null && issue.assigneeAgentId !== req.actor.agentId;
}

/** A grant that permits a comment on a closed issue, but not a change to that issue. */
function permitsOnlyTheComment(comment: PermittedComment, requested: FollowUpIntent) {
  const { deps, issue, access } = comment;
  if (!isClosedIssueStatus(issue.status)) return false;
  if (deps.isDirectParentReportDecision(access)) return true;
  if (!isOtherAgentsIssue(comment) || requested.reopen || requested.resume) return false;
  return deps.isIssueMentionGrantDecision(access) || deps.isDefaultOpenIssueWriteDecision(access);
}

async function followUpAllowed(comment: PermittedComment, commentOnly: boolean, intent: FollowUpIntent) {
  const { deps, req, res, issue } = comment;
  if (isClosedIssueStatus(issue.status) && isOtherAgentsIssue(comment) && !commentOnly) {
    if (!(await deps.assertAgentIssueMutationAllowed(req, res, issue, { allowVisibleIssueWrite: true }))) return false;
  }
  if (intent.resume) return deps.assertExplicitResumeIntentAllowed(req, res, issue, { resumeIntent: true });
  if (intent.reopen && req.actor.type === "agent") return deps.assertExplicitResumeIntentAllowed(req, res, issue);
  return true;
}

async function readScheduledRetry({ deps, issue }: PermittedComment, actor: RouteActor) {
  const mayResume = shouldHumanCommentResumeInProgressScheduledRetry({
    hasComment: true,
    issueStatus: issue.status,
    assigneeAgentId: issue.assigneeAgentId,
    actorType: actor.actorType,
  });
  const retry = mayResume ? await deps.svc.getCurrentScheduledRetry(issue.id) : null;
  return {
    scheduledRetryRunId: retry?.runId ?? null,
    resumesScheduledRetry: retry?.status === "scheduled_retry" && retry.agentId === issue.assigneeAgentId,
  };
}

async function shouldMoveToTodo(
  { deps, issue }: PermittedComment,
  actor: RouteActor,
  input: { resumeRequested: boolean; explicit: boolean; resumesScheduledRetry: boolean },
) {
  const selfCommentOnClosedIssue = isAssigneeSelfCommentOnTerminalIssue({
    hasCommentBody: true,
    resumeRequested: input.resumeRequested,
    issueStatus: issue.status,
    assigneeAgentId: issue.assigneeAgentId,
    actorType: actor.actorType,
    actorId: actor.actorId,
  });
  if (selfCommentOnClosedIssue) return false;
  if (issue.status === "blocked") {
    const blocker = await getExecutionBlocker(deps.db, issue.companyId, issue.id);
    if (blocker?.workspaceRepairRequired) return false;
  }
  if (input.explicit || input.resumesScheduledRetry) return true;
  return shouldImplicitlyMoveCommentedIssueToTodo({
    issueStatus: issue.status,
    assigneeAgentId: issue.assigneeAgentId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    actorRunId: actor.runId,
    checkoutRunId: issue.checkoutRunId,
    executionRunId: issue.executionRunId,
  });
}

async function moveAllowed(
  { deps, req, res, issue }: PermittedComment,
  input: { resumeRequested: boolean; movesToTodo: boolean; hasUnresolvedBlockers: boolean },
) {
  if (input.resumeRequested && input.hasUnresolvedBlockers) {
    res.status(409).json({ error: "Issue follow-up blocked by unresolved blockers" });
    return false;
  }
  if (input.movesToTodo && !input.hasUnresolvedBlockers) {
    if (!(await deps.assertAgentMayLeaveBlocked(req, res, issue, "todo"))) return false;
  }
  return deps.assertCrossIssueInfluenceWithinRunCap(req, res, issue, "comment");
}

async function readUnresolvedBlockers({ deps, issue }: PermittedComment, movesToTodo: boolean) {
  if (issue.status !== "blocked" || !movesToTodo) return false;
  return (await deps.svc.getDependencyReadiness(issue.id)).unresolvedBlockerCount > 0;
}

/** Refuses before any write, so a refused comment does not reopen the issue. */
function interruptionAllowed({ req, res }: PermittedComment) {
  if (req.body.interrupt !== true || req.actor.type === "board") return true;
  res.status(403).json({ error: "Only board users can interrupt active runs from issue comments" });
  return false;
}

/** Runs all the gates and decides what the comment does. Returns null when the request got a refusal. */
export async function planComment(comment: PermittedComment): Promise<CommentPlan | null> {
  const { deps, req, res, issue } = comment;
  if (!(await deps.assertBoardCommentNotPaused(req, res, issue))) return null;
  const closedWorkspace = await deps.getClosedIssueExecutionWorkspace(issue);
  const actor = getActorInfo(req);
  const presentation = req.body.presentation
    ?? (await deps.deriveRecoveryCommentPresentation(req, issue.companyId, req.body.body));
  const requested = {
    reopen: req.body.reopen === true && !isConversation(issue),
    resume: req.body.resume === true && !isConversation(issue),
  };
  const commentOnly = permitsOnlyTheComment(comment, requested);
  const intent = commentOnly ? { reopen: false, resume: false } : requested;
  if (!(await followUpAllowed(comment, commentOnly, intent))) return null;
  const retry = await readScheduledRetry(comment, actor);
  const movesToTodo = await shouldMoveToTodo(comment, actor, {
    resumeRequested: requested.resume,
    explicit: intent.reopen || intent.resume,
    resumesScheduledRetry: retry.resumesScheduledRetry,
  });
  const outcome = {
    resumeRequested: requested.resume,
    movesToTodo,
    hasUnresolvedBlockers: await readUnresolvedBlockers(comment, movesToTodo),
  };
  if (!(await moveAllowed(comment, outcome))) return null;
  if (!interruptionAllowed(comment)) return null;
  return { ...comment, ...retry, ...outcome, actor, presentation, closedWorkspace };
}
