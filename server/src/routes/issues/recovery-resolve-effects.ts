import type { issueRecoveryActions } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { logActivity, publishActivity } from "../../services/index.js";
import type { RecoveryResolveContext } from "./recovery-resolve-context.js";
import type { LockedIssue, RecoveryIssue } from "./recovery-route-deps.js";
import type { PostCommitWork } from "./recovery-source-status.js";

export type RecoveryResolution = {
  issue: LockedIssue;
  recoveryAction: Pick<typeof issueRecoveryActions.$inferSelect, "id" | "status" | "outcome" | "resolutionNote">;
  /** The action was settled before this request. */
  replayed?: boolean;
  workspaceRepairOnly?: boolean;
  chatRetry?: { actionId: string } | null;
};

type EffectsInput = Pick<RecoveryResolveContext, "deps" | "body" | "actor"> & {
  /** The issue as it was before the transaction. */
  existing: RecoveryIssue;
  result: RecoveryResolution;
};

/** Publishes, logs and wakes after the resolution is committed. */
export async function runResolutionEffects(input: EffectsInput, postCommit: PostCommitWork) {
  const { deps, result } = input;
  for (const publication of postCommit.publications) publishActivity(publication);
  await deps.flushIssuePostCommitActions(postCommit.issueActions);
  await deps.routinesSvc.syncRunStatusForIssue(result.issue.id);
  await logResolution(input);
  if (result.chatRetry) await dispatchChatRetry(input, result.chatRetry.actionId);
  else await wakeRestoredOwner(input);
}

async function logResolution({ deps, body, actor, existing, result }: EffectsInput) {
  const { issue, recoveryAction } = result;
  const entry = {
    companyId: issue.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    entityType: "issue",
    entityId: issue.id,
  };
  if (body.sourceIssueStatus && existing.status !== issue.status) {
    await logActivity(deps.db, {
      ...entry,
      action: "issue.updated",
      details: {
        identifier: issue.identifier,
        status: issue.status,
        source: "recovery_action_resolution",
        recoveryActionId: recoveryAction.id,
        _previous: { status: existing.status },
      },
    });
  }
  await logActivity(deps.db, {
    ...entry,
    action: "issue.recovery_action_resolved",
    details: {
      identifier: issue.identifier,
      recoveryActionId: recoveryAction.id,
      recoveryActionStatus: recoveryAction.status,
      outcome: recoveryAction.outcome,
      sourceIssueStatus: body.sourceIssueStatus ?? null,
      resolutionNote: recoveryAction.resolutionNote,
      ...(body.workspaceBaseRef ? { workspaceBaseRef: body.workspaceBaseRef } : {}),
    },
  });
}

/**
 * The intent is committed with recovery resolution. A lost immediate dispatch
 * response cannot erase it; the durable sweep will continue.
 */
async function dispatchChatRetry({ deps }: EffectsInput, retryActionId: string) {
  try {
    await deps.opts.chatRunRetries!.processFailedChatRunRetry(retryActionId);
  } catch {
    logger.warn({ retryActionId }, "chat recovery retry dispatch deferred to durable worker");
  }
}

async function wakeRestoredOwner({ deps, body, actor, existing, result }: EffectsInput) {
  const { issue, recoveryAction } = result;
  if (body.executionReconciliation || body.sourceIssueStatus !== "todo" || !issue.assigneeAgentId) return;
  if (existing.status === issue.status && existing.assigneeAgentId === issue.assigneeAgentId) return;
  try {
    await deps.enqueueRecoveryActionWakeup(issue.assigneeAgentId, {
      source: "automation",
      triggerDetail: "system",
      reason: "issue_recovery_action_restored",
      payload: {
        issueId: issue.id,
        recoveryActionId: recoveryAction.id,
        mutation: "recovery_action_resolution",
      },
      requestedByActorType: actor.actorType,
      requestedByActorId: actor.actorId,
      contextSnapshot: {
        issueId: issue.id,
        taskId: issue.id,
        wakeReason: "issue_recovery_action_restored",
        source: "issue.recovery_action_resolution",
        recoveryActionId: recoveryAction.id,
      },
    });
  } catch (err) {
    logger.warn(
      { err, issueId: issue.id, agentId: issue.assigneeAgentId },
      "failed to wake agent after recovery action restored issue",
    );
  }
}
