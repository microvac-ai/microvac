import { and, eq, inArray } from "drizzle-orm";
import { issueRecoveryActions } from "@paperclipai/db";
import { conflict, notFound } from "../../errors.js";
import { issueRecoveryActionReadModel } from "../../services/issue-recovery-actions.js";
import { notifyNativeRecoveryNotices } from "../../services/native-recovery-notice-notifications.js";
import { notifyUnsafeWorkspaceExportRecovery } from "../../services/unsafe-workspace-export-notifications.js";
import { assertBoard } from "../authz.js";
import type { RecoveryResolveContext } from "./recovery-resolve-context.js";
import type { ActiveRecoveryAction } from "./recovery-route-deps.js";

type SettledAction = typeof issueRecoveryActions.$inferSelect;
type SelectedAction =
  | { active: ActiveRecoveryAction; settled?: undefined }
  | { active?: undefined; settled: SettledAction };

/**
 * Finds the action that this request resolves. A request for an action that is
 * already settled returns it as `settled`: the answer is a replay.
 */
export async function selectRecoveryAction(context: RecoveryResolveContext): Promise<SelectedAction> {
  const { deps, req, tx, body: { actionId }, lockedIssue } = context;
  let active = await deps.recoveryActionsSvc.getActiveForIssue(lockedIssue.companyId, lockedIssue.id, tx);
  if (actionId && active?.id !== actionId) {
    const settled = await findSettledAction(context, actionId);
    if (settled) {
      await deps.requireRecoveryActionAuthority(req, lockedIssue, issueRecoveryActionReadModel(settled),
        { source: "recovery_action_resolution" });
      const automatic = settled.evidence.automaticRecovery as { replay?: string } | undefined;
      if (automatic?.replay !== "blocked" || !context.body.executionReconciliation) return { settled };
      active = await reopenBlockedReplay(context, settled, active);
    }
  }
  if (!active || (actionId && active.id !== actionId)) {
    throw notFound("Active recovery action not found");
  }
  await deps.requireRecoveryActionAuthority(req, lockedIssue, active, { source: "recovery_action_resolution" });
  return { active };
}

async function findSettledAction({ tx, lockedIssue }: RecoveryResolveContext, actionId: string) {
  const [settled] = await tx.select().from(issueRecoveryActions).where(and(
    eq(issueRecoveryActions.id, actionId),
    eq(issueRecoveryActions.companyId, lockedIssue.companyId),
    eq(issueRecoveryActions.sourceIssueId, lockedIssue.id),
    inArray(issueRecoveryActions.status, ["resolved", "cancelled"]),
  ));
  return settled;
}

/**
 * An automatic no-replay disposition is final until new evidence arrives. Keep
 * the supported evidence API usable without a dialog.
 */
async function reopenBlockedReplay(
  { req, tx, body, lockedIssue }: RecoveryResolveContext,
  settled: SettledAction,
  active: ActiveRecoveryAction | null,
) {
  assertBoard(req);
  if (active || body.sourceIssueStatus !== "todo" || body.outcome !== "restored") {
    throw conflict(
      "Verified outcomes must restore this source recovery without replacing another active recovery action.",
    );
  }
  await notifyUnsafeWorkspaceExportRecovery(tx, { companyId: lockedIssue.companyId, issueId: lockedIssue.id });
  await notifyNativeRecoveryNotices(tx, { companyId: lockedIssue.companyId, issueId: lockedIssue.id });
  const [reopened] = await tx
    .update(issueRecoveryActions)
    .set({ status: "active", outcome: null, resolvedAt: null })
    .where(eq(issueRecoveryActions.id, settled.id))
    .returning();
  return issueRecoveryActionReadModel(reopened!);
}
