import { unprocessable } from "../../errors.js";
import { assertIssueReviewVerdictActorAllowed } from "../../services/issue-review-policy.js";
import { parsePullRequestReference } from "../../services/pr-ci-watch.js";
import { isClosedIssueStatus } from "./issue-status.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import { hasOtherFields, type IssueUpdateRequest } from "./issue-update-request.js";

const PULL_REQUEST_FORMAT =
  "pullRequestUrl must be https://github.com/{owner}/{repo}/pull/{number} or {owner}/{repo}#{number}";

/** Checks that the fields of the request go together. Returns null when the request is answered. */
export function readRequestOptions(update: IssueUpdateRequest) {
  const { req, res, body, existing, commentBody } = update;
  if (existing.conversationAgentId && req.actor.type === "board" && commentBody) {
    throw unprocessable("Send conversation messages through the comments endpoint with a clientRequestId");
  }
  const pullRequest = body.pullRequestUrl === undefined ? null : parsePullRequestReference(body.pullRequestUrl);
  const error = findRequestError(update, pullRequest !== null);
  if (!error) return { pullRequest };
  res.status(400).json({ error });
  return null;
}

function findRequestError({ body, commentBody, assigneeAgentId }: IssueUpdateRequest, hasPullRequest: boolean) {
  const handoffOnly =
    assigneeAgentId && !hasOtherFields(body, ["assigneeAgentId", "assigneeUserId", "deferWakeForGoal"]);
  if (body.deferWakeForGoal === true && !handoffOnly) {
    return "Deferring the goal wake requires an assignment-only agent handoff";
  }
  if (body.attachmentIds !== undefined && !commentBody) return "Attachment ids require a comment";
  return body.pullRequestUrl !== undefined && !hasPullRequest ? PULL_REQUEST_FORMAT : null;
}

/** Only the actors that the review policy names may decide a review or change the policy. */
export async function assertReviewDecisionAllowed({ db }: UpdateIssueRouteDeps, update: IssueUpdateRequest) {
  const { existing, body, fields, actor } = update;
  const { reviewPolicy } = existing;
  if (reviewPolicy == null || reviewPolicy === "anyone") return;
  const changesPolicy = body.reviewPolicy !== undefined && body.reviewPolicy !== reviewPolicy;
  const givesVerdict = existing.status === "in_review" && ["done", "cancelled"].includes(fields.status);
  if (!changesPolicy && !givesVerdict) return;
  await assertIssueReviewVerdictActorAllowed(db, {
    issue: existing,
    actor: { type: actor.actorType, id: actor.actorId },
    reviewPolicy,
  });
}

/** Checks the right to resume or reopen the task. Returns false when the request is answered. */
export async function assertResumeAllowed(deps: UpdateIssueRouteDeps, update: IssueUpdateRequest): Promise<boolean> {
  const { req, res, body, existing, commentBody, blockerIds } = update;
  const resumes = body.resume === true;
  const reopens = body.reopen === true;
  if (resumes && !commentBody) {
    res.status(400).json({ error: "Follow-up intent requires a comment" });
    return false;
  }
  const controlsTask = reopens || resumes || blockerIds !== null;
  if (controlsTask && (await deps.assertLowTrustControlPlaneDenied(req, res, existing.companyId, existing))) return false;
  if (resumes) return deps.assertExplicitResumeIntentAllowed(req, res, existing, { resumeIntent: true });
  if (reopens && req.actor.type === "agent") return deps.assertExplicitResumeIntentAllowed(req, res, existing);
  return true;
}

/** An agent needs the right to resume before it takes a task out of a blocked or closed status. */
export async function assertStatusRestartAllowed(
  deps: UpdateIssueRouteDeps,
  { req, res, body, existing, fields }: IssueUpdateRequest,
): Promise<boolean> {
  const { status } = fields;
  if (body.resume === true || req.actor.type !== "agent") return true;
  if (typeof status !== "string" || status === existing.status) return true;
  const restarts =
    existing.status === "blocked" || (isClosedIssueStatus(existing.status) && !isClosedIssueStatus(status));
  return !restarts || deps.assertExplicitResumeIntentAllowed(req, res, existing);
}

/** Checks the changes that an active recovery of the task limits. Returns that recovery, if any. */
export async function assertRecoveryAllowsUpdate(deps: UpdateIssueRouteDeps, update: IssueUpdateRequest) {
  const { req, existing } = update;
  if (!touchesRecovery(update)) return null;
  const recovery = await deps.recoveryActionsSvc.getActiveForIssue(existing.companyId, existing.id);
  await deps.requireRecoveryActionAuthority(req, existing, recovery, { source: "issue_update" });
  if (recovery != null && isRestrictedByRecovery(deps, update)) {
    await deps.requireRecoverySourceMutationAuthority(req, existing);
  }
  return recovery;
}

function touchesRecovery({ body, assigneeAgentId, blockerIds }: IssueUpdateRequest) {
  return (
    [body.status, assigneeAgentId, body.assigneeUserId, body.executionPolicy].some((value) => value !== undefined) ||
    blockerIds !== null ||
    Boolean(body.reopen) ||
    body.resume === true
  );
}

function isRestrictedByRecovery(
  { activeExecutionParticipantAgentId }: UpdateIssueRouteDeps,
  { body, existing, fields, assigneeAgentId }: IssueUpdateRequest,
) {
  const { status } = fields;
  if (status === "done" || status === "cancelled") return true;
  if (assigneeAgentId !== undefined || body.assigneeUserId !== undefined) return true;
  return (
    activeExecutionParticipantAgentId(existing) != null && typeof status === "string" && status !== existing.status
  );
}
