import { and, eq } from "drizzle-orm";
import { issueThreadInteractions } from "@paperclipai/db";
import { isNativeWorkspaceExportRepairCause } from "@paperclipai/shared";
import { conflict } from "../../errors.js";
import { activeIssueInteractionCondition } from "../../services/issue-question-context.js";
import { NATIVE_CONTROLLER_HOST_UNVERIFIED } from "../../services/native-runtime/native-controller-host-recovery.js";
import { OWNER_UNPROVABLE_CAUSE } from "../../services/recovery/owner-gone-attestation.js";
import type { prepareRestrictedWorkspaceRetry } from "../../services/restricted-workspace-retry.js";
import type { RecoveryResolveContext } from "./recovery-resolve-context.js";
import type { ActiveRecoveryAction } from "./recovery-route-deps.js";

export type WorkspaceRetry = Awaited<ReturnType<typeof prepareRestrictedWorkspaceRetry>>;
type ResolveBody = RecoveryResolveContext["body"];

export function assertControllerHoldReviewed(active: ActiveRecoveryAction, decision: ResolveBody["executionReconciliation"]) {
  const unverifiedController = active.kind === "active_run_watchdog" && active.ownerType === "board"
    && active.cause === "native_restart_recovery_blocked"
    && active.evidence.reason === "controller_process_space_unverified";
  if (unverifiedController && (!decision?.controllerStopped || !decision.controllerAuthorityDigest))
    throw conflict("Confirm the original controller and provider stopped and review their action outcomes before resolving this hold.");
}

/** Some causes have their own recovery command. This route must not settle them. */
export function assertCauseAllowsOutcome({ cause }: ActiveRecoveryAction, outcome: ResolveBody["outcome"]) {
  const restored = outcome === "restored";
  if (restored && cause === "native_workspace_sync_out_unsafe_archive") {
    throw conflict("Unsafe workspace export recovers automatically without another provider turn.", { code: "workspace_export_automatic_recovery" });
  }
  if (restored || outcome === "false_positive") assertOwnerStopNotRequired(cause);
  if (restored && isNativeWorkspaceExportRepairCause(cause)) {
    throw conflict("Repair the retained sandbox, then use Retry workspace export to finish the accepted result without another provider turn.", { code: "workspace_export_retry_required" });
  }
}

function assertOwnerStopNotRequired(cause: string) {
  if (cause === OWNER_UNPROVABLE_CAUSE) {
    throw conflict("Confirm that the previous server stopped to release this resource.", { code: "ownership_owner_stop_required" });
  }
  if (cause === NATIVE_CONTROLLER_HOST_UNVERIFIED) {
    throw conflict("Confirm that the previous server stopped to resume this run.", { code: "native_controller_stop_required" });
  }
  if (cause === "native_workspace_finalization_owner_unverified") {
    throw conflict("Paperclip is still confirming that the previous server stopped. Saving resumes without repeating the agent's work.", { code: "workspace_owner_stop_required" });
  }
}

/**
 * Retrying an exhausted disposition repair is an explicit retry of the recorded
 * owner, never permission to reopen a stopped/completed task or silently retry a
 * new assignee from an old notice. All later admission gates still apply, even
 * for a board operator.
 */
export async function assertOwnerRetryAllowed(
  context: RecoveryResolveContext,
  active: ActiveRecoveryAction,
  workspaceRetry: WorkspaceRetry,
) {
  const { outcome, sourceIssueStatus, workspaceBaseRef } = context.body;
  if (outcome !== "restored" || sourceIssueStatus !== "todo") return;
  const repairsWorkspace = Boolean(workspaceBaseRef || workspaceRetry);
  if (active.kind !== "deliberate_wait_without_target" && !repairsWorkspace) return;
  assertNoticeMatchesTask(context, active, repairsWorkspace);
  await assertOwnerAvailable(context);
  await assertNothingPending(context);
}

function assertNoticeMatchesTask(
  { lockedIssue }: RecoveryResolveContext,
  active: ActiveRecoveryAction,
  repairsWorkspace: boolean,
) {
  if (
    lockedIssue.status !== "blocked" ||
    active.ownerType !== "board" ||
    (!repairsWorkspace && active.wakePolicy?.type !== "board_escalation") ||
    !active.returnOwnerAgentId ||
    lockedIssue.assigneeAgentId !== active.returnOwnerAgentId
  ) {
    throw conflict(
      "This recovery notice no longer matches the task. Refresh the task before choosing its next step.",
      { code: "disposition_recovery_retry_stale" },
    );
  }
}

async function assertOwnerAvailable({ deps, lockedIssue }: RecoveryResolveContext) {
  const owner = lockedIssue.assigneeAgentId ? await deps.agentsSvc.getById(lockedIssue.assigneeAgentId) : null;
  if (
    !owner ||
    owner.companyId !== lockedIssue.companyId ||
    owner.status === "paused" ||
    owner.status === "terminated"
  ) {
    throw conflict(
      "The assigned agent is unavailable. Resume or review the agent before retrying.",
      { code: "disposition_recovery_owner_unavailable" },
    );
  }
}

async function assertNothingPending({ deps, tx, lockedIssue }: RecoveryResolveContext) {
  const readiness = await deps.svc.getDependencyReadiness(lockedIssue.id, tx);
  if (readiness.unresolvedBlockerCount > 0) {
    throw conflict("Resolve the task’s blockers before retrying.", { code: "disposition_recovery_retry_blocked" });
  }
  // Interaction creation also locks the source issue. Check the durable
  // wait inside this transaction so retry cannot bypass a newer question
  // or confirmation after the notice was rendered.
  const [pendingInteraction] = await tx
    .select({ id: issueThreadInteractions.id })
    .from(issueThreadInteractions)
    .where(and(
      eq(issueThreadInteractions.companyId, lockedIssue.companyId),
      eq(issueThreadInteractions.issueId, lockedIssue.id),
      eq(issueThreadInteractions.status, "pending"),
      activeIssueInteractionCondition(),
    ))
    .limit(1);
  if (pendingInteraction) {
    throw conflict(
      "Respond to the pending question or confirmation before retrying.",
      { code: "disposition_recovery_interaction_pending" },
    );
  }
}
