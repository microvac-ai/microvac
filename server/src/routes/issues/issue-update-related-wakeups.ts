import { logger } from "../../middleware/logger.js";
import { issueThreadInteractionService, logActivity } from "../../services/index.js";
import { ISSUE_BLOCKERS_RESOLVED_WAKE_REASON, buildIssueBlockersResolvedWakeStateKey, findExistingIssueBlockersResolvedWakeForReadyState, shouldWakeOnRestoredBlockedDependency } from "../../services/issue-dependency-wakeups.js";
import { isClosedIssueStatus } from "./issue-status.js";
import type {
  IssueUpdateWakeupDeps,
  IssueUpdateWakeupInput,
  IssueUpdateWakeupQueue,
} from "./issue-update-wakeup-queue.js";

type ResolvedDependency = {
  agentId: string;
  dependentIssueId: string;
  resolvedBlockerIssueId: string;
  blockerIssueIds: string[];
  blockedTransitionAt?: Date | string | null;
  source: string;
  mutation: string;
};

async function queueDependencyResolved(
  { db }: IssueUpdateWakeupDeps,
  queue: IssueUpdateWakeupQueue,
  { issue, actor }: IssueUpdateWakeupInput,
  dependency: ResolvedDependency,
) {
  const { dependentIssueId, resolvedBlockerIssueId, blockerIssueIds, blockedTransitionAt } = dependency;
  const readyState = { dependentIssueId, blockerIssueIds, blockedTransitionAt };
  const idempotencyKey = buildIssueBlockersResolvedWakeStateKey(readyState);
  try {
    const existingWake = await findExistingIssueBlockersResolvedWakeForReadyState(db, {
      companyId: issue.companyId,
      ...readyState,
    });
    if (existingWake) return;
  } catch (err) {
    logger.warn(
      { err, issueId: dependentIssueId, idempotencyKey },
      "failed to check existing dependency wake before issue update wake",
    );
  }
  queue.add(dependency.agentId, {
    source: "automation",
    triggerDetail: "system",
    reason: ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
    payload: { issueId: dependentIssueId, resolvedBlockerIssueId, blockerIssueIds, mutation: dependency.mutation },
    idempotencyKey,
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
    contextSnapshot: {
      issueId: dependentIssueId,
      taskId: dependentIssueId,
      wakeReason: ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
      source: dependency.source,
      resolvedBlockerIssueId,
      blockerIssueIds,
    },
  });
}

/** A task that becomes done releases the tasks it was blocking. */
export async function queueResolvedDependents(
  deps: IssueUpdateWakeupDeps,
  queue: IssueUpdateWakeupQueue,
  input: IssueUpdateWakeupInput,
) {
  const { svc } = deps;
  const { issue, existing } = input;
  if (existing.status === "done" || issue.status !== "done") return;
  const dependents = await svc.listWakeableBlockedDependents(issue.id);
  await svc.unblockReadyDependentsWithoutAssignee(issue.id);
  for (const dependent of dependents) {
    await queueDependencyResolved(deps, queue, input, {
      agentId: dependent.assigneeAgentId,
      dependentIssueId: dependent.id,
      resolvedBlockerIssueId: issue.id,
      blockerIssueIds: dependent.blockerIssueIds,
      blockedTransitionAt: dependent.blockedTransitionAt,
      source: "issue.blockers_resolved",
      mutation: "blocker_done",
    });
  }
}

/** A task put back to blocked whose blockers are all resolved can start at once. */
export async function queueRestoredDependency(
  deps: IssueUpdateWakeupDeps,
  queue: IssueUpdateWakeupQueue,
  input: IssueUpdateWakeupInput,
) {
  const { issue, existing, actor } = input;
  const svc: { getDependencyReadiness?: IssueUpdateWakeupDeps["svc"]["getDependencyReadiness"] } = deps.svc;
  const restored = shouldWakeOnRestoredBlockedDependency({
    previousStatus: existing.status,
    nextStatus: issue.status,
    previousAssigneeAgentId: existing.assigneeAgentId ?? null,
    nextAssigneeAgentId: issue.assigneeAgentId ?? null,
    blockerSetEdited: input.blockerSetEdited,
    actorType: actor.actorType,
    actorAgentId: actor.agentId ?? null,
  });
  if (!restored || typeof svc.getDependencyReadiness !== "function") return;
  const readiness = await svc.getDependencyReadiness(issue.id);
  const resolvedBlockerIssueId = readiness.blockerIssueIds[0] ?? null;
  if (!resolvedBlockerIssueId || !readiness.isDependencyReady) return;
  await queueDependencyResolved(deps, queue, input, {
    agentId: issue.assigneeAgentId!,
    dependentIssueId: issue.id,
    resolvedBlockerIssueId,
    blockerIssueIds: readiness.blockerIssueIds,
    blockedTransitionAt: issue.blockedTransitionAt,
    source: "issue.blockers_restored",
    mutation: "blocked_dependency_restored",
  });
}

/** Records the stop notice left on the parent task, and wakes its agent. */
export async function queueStopRelay(
  { db }: IssueUpdateWakeupDeps,
  queue: IssueUpdateWakeupQueue,
  { issue, actor, stopRelay }: IssueUpdateWakeupInput,
) {
  if (!stopRelay) return;
  const { parent, comment } = stopRelay;
  await logActivity(db, {
    companyId: issue.companyId,
    actorType: "system",
    actorId: "issue_stop_relay",
    agentId: null,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    action: "issue.comment_added",
    entityType: "issue",
    entityId: parent.id,
    details: {
      commentId: comment.id,
      source: "child_stop_relay",
      childIssueId: issue.id,
      childIdentifier: issue.identifier,
      childStatus: issue.status,
    },
  });
  if (!parent.assigneeAgentId || isClosedIssueStatus(parent.status)) return;
  queue.add(parent.assigneeAgentId, {
    source: "automation",
    triggerDetail: "system",
    reason: "issue_commented",
    payload: { issueId: parent.id, commentId: comment.id, mutation: "comment" },
    requestedByActorType: "system",
    requestedByActorId: "issue_stop_relay",
    contextSnapshot: {
      issueId: parent.id,
      taskId: parent.id,
      commentId: comment.id,
      wakeCommentId: comment.id,
      source: "issue.stop_relay",
      wakeReason: "issue_commented",
      childIssueId: issue.id,
      childStatus: issue.status,
    },
  });
}

function becameTerminal({ existing, issue }: IssueUpdateWakeupInput) {
  return !["done", "cancelled"].includes(existing.status) && ["done", "cancelled"].includes(issue.status);
}

/** Expires the open questions and releases the sandboxes of a closed task. */
export async function closeTerminalIssueWork(deps: IssueUpdateWakeupDeps, input: IssueUpdateWakeupInput) {
  const { issue, actor } = input;
  if (!becameTerminal(input)) return;
  const interactions = await issueThreadInteractionService(deps.db).expirePendingInteractionsForTerminalIssue(issue, {
    agentId: actor.agentId,
    userId: actor.actorType === "user" ? actor.actorId : null,
  });
  await deps.logExpiredRequestConfirmations({
    issue,
    interactions,
    actor,
    source: "issue.status_transition.issue_closed",
  });
  await deps.destroyReusableSandboxLeasesForTerminalIssue(issue);
}

/** Wakes the parent's agent when the last child closes. */
export async function queueParentWakeup(
  { svc }: IssueUpdateWakeupDeps,
  queue: IssueUpdateWakeupQueue,
  input: IssueUpdateWakeupInput,
) {
  const { issue, actor } = input;
  if (!becameTerminal(input) || !issue.parentId) return;
  const parent = await svc.getWakeableParentAfterChildCompletion(issue.parentId);
  if (!parent) return;
  const children = {
    issueId: parent.id,
    completedChildIssueId: issue.id,
    childIssueIds: parent.childIssueIds,
    childIssueSummaries: parent.childIssueSummaries,
    onboardingCompletion: parent.onboardingCompletion,
    childIssueSummaryTruncated: parent.childIssueSummaryTruncated,
  };
  queue.add(parent.assigneeAgentId, {
    source: "automation",
    triggerDetail: "system",
    reason: "issue_children_completed",
    payload: children,
    requestedByActorType: actor.actorType,
    requestedByActorId: actor.actorId,
    contextSnapshot: {
      ...children,
      taskId: parent.id,
      wakeReason: "issue_children_completed",
      source: "issue.children_completed",
    },
  });
}
