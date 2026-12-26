import { and, eq, inArray } from "drizzle-orm";
import { issueRecoveryActions, type Db } from "@paperclipai/db";
import { conflict } from "../../errors.js";
import { DELIVERY_QUEUES, notifyDeliveryWork } from "../../services/delivery-work-notifications.js";
import {
  markExecutionReconciliation,
  validateExecutionReconciliation,
} from "../../services/execution-recovery-resolution.js";
import { issueRecoveryActionReadModel } from "../../services/issue-recovery-actions.js";
import { notifyUnsafeWorkspaceExportRecovery } from "../../services/unsafe-workspace-export-notifications.js";
import { hasRequiredWorkspaceRecovery } from "../../services/workspace-restore-recovery-state.js";
import { assertBoard } from "../authz.js";
import type { RecoveryResolveContext } from "./recovery-resolve-context.js";

/**
 * Retained files are a source-scoped obligation, independent of the current
 * task owner/generation and any newer active recovery incident. Repair records
 * evidence only: it must not reopen or replay old work.
 * Returns null when the action does not require a workspace repair.
 */
export async function recordWorkspaceRepair(context: RecoveryResolveContext) {
  const { deps, req, tx, body, actor, lockedIssue } = context;
  const { actionId, outcome, sourceIssueStatus, resolutionNote, executionReconciliation } = body;
  const [action] = await tx.select().from(issueRecoveryActions).where(and(
    eq(issueRecoveryActions.companyId, lockedIssue.companyId),
    eq(issueRecoveryActions.sourceIssueId, lockedIssue.id),
    actionId ? eq(issueRecoveryActions.id, actionId) : inArray(issueRecoveryActions.status, ["active", "escalated"]),
  )).limit(1).for("update");
  if (!action || !hasRequiredWorkspaceRecovery(action.evidence)) return null;
  assertBoard(req);
  await deps.requireRecoveryActionAuthority(req, lockedIssue, issueRecoveryActionReadModel(action),
    { source: "recovery_action_resolution" });
  if (outcome !== "restored" || sourceIssueStatus !== lockedIssue.status) {
    throw conflict("Record workspace repair without changing the current task status or requesting a retry.");
  }
  await validateExecutionReconciliation({ db: tx as unknown as Db,
    companyId: lockedIssue.companyId, issueId: lockedIssue.id, agentId: lockedIssue.assigneeAgentId,
    sourceRunId: action.evidence.runId, decision: executionReconciliation,
    workspaceRepairOnly: true,
  });
  if (action.evidence.executionReconciliation) {
    return { issue: lockedIssue, recoveryAction: action, replayed: true, workspaceRepairOnly: true };
  }
  await markExecutionReconciliation(tx as unknown as Db, action,
    executionReconciliation!, actor.actorId, undefined, { workspaceRepairOnly: true });
  await notifyUnsafeWorkspaceExportRecovery(tx, { companyId: lockedIssue.companyId, issueId: lockedIssue.id });
  if (lockedIssue.monitorNextCheckAt) {
    await notifyDeliveryWork(tx, DELIVERY_QUEUES.issueMonitors);
  }
  const [recoveryAction] = await tx.update(issueRecoveryActions).set({ status: "resolved", outcome: "restored",
    resolutionNote: resolutionNote ?? null, resolvedAt: new Date(), updatedAt: new Date(),
  }).where(eq(issueRecoveryActions.id, action.id)).returning();
  return { issue: lockedIssue, recoveryAction, chatRetry: null, workspaceRepairOnly: true };
}
