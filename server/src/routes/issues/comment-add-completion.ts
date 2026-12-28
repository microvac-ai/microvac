import { logger } from "../../middleware/logger.js";
import { issueThreadInteractionService } from "../../services/index.js";
import {
  ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
  buildIssueBlockersResolvedWakeStateKey,
  findExistingIssueBlockersResolvedWakeForReadyState,
} from "../../services/issue-dependency-wakeups.js";
import { userIdOf, type CommentPlan, type CommentState } from "./comment-add-context.js";
import type { AddCommentRouteDeps } from "./comment-add-deps.js";
import { isClosedIssueStatus } from "./issue-status.js";

export type WakeupRequest = NonNullable<Parameters<AddCommentRouteDeps["heartbeat"]["wakeup"]>[1]>;
export type AddWakeup = (agentId: string, wakeup: WakeupRequest) => void;
type Dependent = Awaited<ReturnType<AddCommentRouteDeps["svc"]["listWakeableBlockedDependents"]>>[number];

async function addDependentWakeup(plan: CommentPlan, state: CommentState, dependent: Dependent, add: AddWakeup) {
  const { deps, actor } = plan;
  const { currentIssue } = state;
  const readyState = {
    dependentIssueId: dependent.id,
    blockerIssueIds: dependent.blockerIssueIds,
    blockedTransitionAt: dependent.blockedTransitionAt,
  };
  const idempotencyKey = buildIssueBlockersResolvedWakeStateKey(readyState);
  try {
    const existing = await findExistingIssueBlockersResolvedWakeForReadyState(deps.db, {
      companyId: currentIssue.companyId, ...readyState,
    });
    if (existing) return;
  } catch (err) {
    logger.warn(
      { err, issueId: dependent.id, idempotencyKey },
      "failed to check existing dependency wake before issue comment wake",
    );
  }
  const blockers = { resolvedBlockerIssueId: currentIssue.id, blockerIssueIds: dependent.blockerIssueIds };
  add(dependent.assigneeAgentId, {
    source: "automation",
    triggerDetail: "system",
    reason: ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
    payload: { issueId: dependent.id, ...blockers, mutation: "comment" },
    idempotencyKey,
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
    contextSnapshot: {
      issueId: dependent.id,
      taskId: dependent.id,
      wakeReason: ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
      source: "issue.blockers_resolved",
      ...blockers,
    },
  });
}

async function addParentWakeup({ deps, actor }: CommentPlan, { currentIssue }: CommentState, add: AddWakeup) {
  if (!currentIssue.parentId) return;
  const parent = await deps.svc.getWakeableParentAfterChildCompletion(currentIssue.parentId);
  if (!parent) return;
  const children = {
    completedChildIssueId: currentIssue.id,
    childIssueIds: parent.childIssueIds,
    childIssueSummaries: parent.childIssueSummaries,
    onboardingCompletion: parent.onboardingCompletion,
    childIssueSummaryTruncated: parent.childIssueSummaryTruncated,
  };
  add(parent.assigneeAgentId, {
    source: "automation",
    triggerDetail: "system",
    reason: "issue_children_completed",
    payload: { issueId: parent.id, ...children },
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
    contextSnapshot: {
      issueId: parent.id,
      taskId: parent.id,
      wakeReason: "issue_children_completed",
      source: "issue.children_completed",
      ...children,
    },
  });
}

async function closeIssueWork({ deps, actor }: CommentPlan, { currentIssue }: CommentState) {
  const interactions = await issueThreadInteractionService(deps.db).expirePendingInteractionsForTerminalIssue(
    currentIssue, { agentId: actor.agentId, userId: userIdOf(actor) },
  );
  await deps.logExpiredRequestConfirmations({
    issue: currentIssue, interactions, actor, source: "issue.status_transition.issue_closed",
  });
  await deps.destroyReusableSandboxLeasesForTerminalIssue(currentIssue);
}

/** Does the work that follows when the comment completes the issue. */
export async function addCompletionWakeups(plan: CommentPlan, state: CommentState, add: AddWakeup) {
  const { svc } = plan.deps;
  const { currentIssue, issueBeforeDecision } = state;
  if (issueBeforeDecision.status !== "done" && currentIssue.status === "done") {
    const dependents = await svc.listWakeableBlockedDependents(currentIssue.id);
    await svc.unblockReadyDependentsWithoutAssignee(currentIssue.id);
    for (const dependent of dependents) await addDependentWakeup(plan, state, dependent, add);
  }
  if (isClosedIssueStatus(issueBeforeDecision.status) || !isClosedIssueStatus(currentIssue.status)) return;
  await closeIssueWork(plan, state);
  await addParentWakeup(plan, state, add);
}
