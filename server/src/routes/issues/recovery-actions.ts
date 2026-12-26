import type { Router } from "express";
import { DELIVERY_QUEUES, notifyDeliveryWork } from "../../services/delivery-work-notifications.js";
import { notifyNativeRecoveryNotices } from "../../services/native-recovery-notice-notifications.js";
import { notifyUnsafeWorkspaceExportRecovery } from "../../services/unsafe-workspace-export-notifications.js";
import {
  taskInterruptionPresentation,
  taskRetryRefusal,
} from "../../services/task-interruption-presentation.js";
import { parseObject } from "../../adapters/utils.js";
import { prepareRestrictedWorkspaceRetry } from "../../services/restricted-workspace-retry.js";
import {
  hasRequiredWorkspaceRecovery,
  LEGACY_WORKSPACE_RECOVERY_SCHEMA,
} from "../../services/workspace-restore-recovery-state.js";
import { activeIssueInteractionCondition } from "../../services/issue-question-context.js";
import {
  isNativeWorkspaceExportRepairCause,
  reconstructWorkspaceSchema,
  EXECUTION_RECONCILIATION_CAUSES,
  requiresExecutionReconciliation,
  resolveIssueRecoveryActionSchema,
  retryWorkspaceExportSchema,
  recoverWorkspaceSchema,
  taskRetrySchema,
  resumeWorkspaceFinalizationSchema,
  confirmNativeControllerStoppedSchema,
  confirmRunStoppedSchema,
  confirmOwnerGoneSchema,
  isUuidLike,
} from "@paperclipai/shared";
import {
  resumeNativeWorkspaceAfterOwnerStop,
} from "../../services/native-runtime/native-workspace-owner-recovery.js";
import {
  confirmNativeControllerStopped,
  NATIVE_CONTROLLER_HOST_UNVERIFIED,
} from "../../services/native-runtime/native-controller-host-recovery.js";
import { confirmOwnerGone, OWNER_UNPROVABLE_CAUSE } from "../../services/recovery/owner-gone-attestation.js";
import { OWNABLE_KINDS } from "../../services/recovery/ownership-registry.js";
import { retryNativeWorkspaceExport } from "../../services/native-runtime/native-workspace-export-retry.js";
import {
  reconstructNativeWorkspace,
  unreconciledNativeExportPredicate,
} from "../../services/native-runtime/native-workspace-reconstruction.js";
import { issueRecoveryActionReadModel } from "../../services/issue-recovery-actions.js";
import { inspectWorkspaceSource } from "../../services/workspace-source-inspection.js";
import {
  validateExecutionReconciliation,
  markExecutionReconciliation,
} from "../../services/execution-recovery-resolution.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentWakeupRequests,
  chatConversations,
  chatEndpoints,
  heartbeatRuns,
  issueExecutionDecisions,
  issueRelations,
  issueRecoveryActions,
  issueThreadInteractions,
  issues as issueRows,
} from "@paperclipai/db";
import { validate } from "../../middleware/validate.js";
import { type ActivityPublication, logActivity, publishActivity } from "../../services/index.js";
import { logger } from "../../middleware/logger.js";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../../errors.js";
import { assertBoard, getAccessibleResource, getActorInfo } from "../authz.js";
import {
  executionWorkspaceService as executionWorkspaceServiceDirect,
} from "../../services/execution-workspaces.js";
import { type IssuePostCommitAction } from "../../services/issues.js";
import { authorizationDeniedDetails } from "../../services/authorization.js";
import {
  applyIssueExecutionPolicyTransition,
  normalizeStoredIssueExecutionPolicy,
} from "../../services/issue-execution-policy.js";
import {
  buildExecutionWorkspaceAdapterConfig,
  parseProjectExecutionWorkspacePolicy,
  parseIssueExecutionWorkspaceSettings,
} from "../../services/execution-workspace-policy.js";
import { assertIssueReviewVerdictActorAllowed } from "../../services/issue-review-policy.js";
import type { IssueRecoveryRouteDeps } from "./recovery-route-deps.js";

/** How long a Retry answer waits for admission before it reports the saved request as accepted. */
const TASK_RETRY_ANSWER_ADMISSION_WAIT_MS = 5_000;

export function registerIssueRecoveryRoutes(router: Router, deps: IssueRecoveryRouteDeps) {
  const {
    db,
    svc,
    opts,
    access,
    heartbeat,
    agentsSvc,
    projectsSvc,
    recoveryActionsSvc,
    routinesSvc,
    environmentRuntime,
    enqueueRecoveryActionWakeup,
    flushIssuePostCommitActions,
    getIssueById,
    revalidateActiveSourceRecoveryForRead,
    decideIssueAccess,
    assertIssueReadAllowed,
    assertLowTrustControlPlaneDenied,
    assertCrossIssueInfluenceWithinRunCap,
    issueWriteDenialCodeForDecision,
    denyIssueWrite,
    requireAgentRunId,
    requireRecoveryActionAuthority,
    requireRecoverySourceMutationAuthority,
    assertSafeRecoveryHandBackGates,
    assertInReviewReviewPath,
    assertNativeRunKeepsOwnExecutionLock,
    assertAgentStatusChangeKeepsLiveRunBound,
  } = deps;

  router.get("/issues/:id/recovery-actions", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      getIssueById(req, id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertIssueReadAllowed(req, res, issue))) return;
    if (req.query.inspectSourceRunId !== undefined || req.query.inspectSourceActionId !== undefined) {
      const selected = z.object({ inspectSourceRunId: z.string().uuid(), inspectSourceActionId: z.string().uuid().optional() })
        .safeParse(req.query);
      if (!selected.success) throw badRequest("A valid source run and optional recovery action are required.");
      const { inspectSourceRunId: runId, inspectSourceActionId: actionId } = selected.data;
      const rows = await db.select().from(issueRecoveryActions).where(and(
        eq(issueRecoveryActions.companyId, issue.companyId), eq(issueRecoveryActions.sourceIssueId, issue.id),
        sql`${issueRecoveryActions.evidence}->>'runId' = ${runId}`,
        actionId ? eq(issueRecoveryActions.id, actionId) : undefined,
      )).orderBy(desc(issueRecoveryActions.createdAt)).limit(actionId ? 1 : 20);
      if (actionId && !rows[0]) throw notFound("Recovery source not found.");
      const actions = rows.map(issueRecoveryActionReadModel);
      const sourceInspection = actionId ? await inspectWorkspaceSource(db, {
        companyId: issue.companyId, issueId: issue.id, runId, actionId,
      }) : undefined;
      res.json({ active: actions.find(action => ["active", "escalated"].includes(action.status)) ?? null,
        actions, ...(sourceInspection ? { sourceInspection } : {}) });
      return;
    }
    const active = await revalidateActiveSourceRecoveryForRead({
      issue,
      trigger: "read_projection",
      actor: getActorInfo(req),
    });
    const retainedHolds = await db.select().from(issueRecoveryActions).where(and(
      eq(issueRecoveryActions.companyId, issue.companyId), eq(issueRecoveryActions.sourceIssueId, issue.id),
      or(unreconciledNativeExportPredicate(), and(
        sql`${issueRecoveryActions.evidence}->'automaticRecovery'->>'replay' = 'blocked'`, or(
        sql`${issueRecoveryActions.evidence}->'workspaceRestoreRecovery'->>'schema' = ${LEGACY_WORKSPACE_RECOVERY_SCHEMA}`,
        inArray(issueRecoveryActions.cause, [...EXECUTION_RECONCILIATION_CAUSES]),
      ))),
    )).orderBy(desc(issueRecoveryActions.createdAt));
    res.json({
      active,
      actions: [...(active ? [active] : []), ...retainedHolds
        .filter(action => action.id !== active?.id).map(issueRecoveryActionReadModel)],
    });
  });

  router.post("/issues/:id/retry", validate(taskRetrySchema), async (req, res) => {
    // An agent holding a board user's tasks:retry grant presses Retry as that
    // person, so the person's gates apply, within a per-task daily cap.
    let agentRetry: { companyId: string; agentId: string; runId: string } | null = null;
    if (req.actor.type === "agent" && req.actor.agentId && req.actor.companyId) {
      const { agentOwnsRun, agentTaskRetryActor } = await import("../../services/agent-task-retry.js");
      const grantor = await agentTaskRetryActor(db, { companyId: req.actor.companyId, agentId: req.actor.agentId,
        runId: req.actor.runId });
      if (grantor) {
        // The agent's own limits apply first: scoped keys never use the grant,
        // the run must be the agent's, and the agent's own issue:read and
        // issue:mutate checks (trust boundary, company policy, interaction
        // rules, and responsible-user ceiling) must pass. The grant lifts only
        // the board-only gate and task-assignee ownership rule.
        if (req.actor.keyScope && req.actor.keyScope.kind !== "standard")
          throw forbidden("Scoped credentials cannot use the Retry grant");
        const runId = requireAgentRunId(req, res);
        if (!runId) return;
        if (!(await agentOwnsRun(db, { companyId: req.actor.companyId, agentId: req.actor.agentId, runId })))
          throw forbidden("Run does not belong to this agent");
        const own = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
        if (!own || !(await assertIssueReadAllowed(req, res, own))) return;
        const ownWrite = await decideIssueAccess(req, own, "issue:mutate");
        if (!ownWrite.allowed)
          throw forbidden(ownWrite.explanation, authorizationDeniedDetails(ownWrite));
        agentRetry = { companyId: req.actor.companyId, agentId: req.actor.agentId, runId };
        req.actor = grantor;
      }
    }
    assertBoard(req);
    const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
    if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
    if (agentRetry && issue.companyId !== agentRetry.companyId) throw notFound("Issue not found");
    const decision = await decideIssueAccess(req, issue, "issue:mutate");
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
    if (agentRetry) {
      if (issue.conversationAgentId) throw forbidden("Only the conversation owner can retry a chat run");
      const { recordAgentTaskRetry } = await import("../../services/agent-task-retry.js");
      await recordAgentTaskRetry(db, { issueId: issue.id, ...agentRetry, grantedByUserId: req.actor.userId!,
        idempotencyKey: req.body.idempotencyKey });
    }
    if (issue.conversationAgentId) {
      if (!req.actor.userId || req.actor.userId !== issue.conversationUserId)
        throw forbidden("Only the conversation owner can retry a chat run");
    }
    const { requestTaskRetry } = await import("../../services/task-retry.js");
    const receipt = await requestTaskRetry({ db, companyId: issue.companyId, issueId: issue.id,
      ...req.body, actorId: getActorInfo(req).actorId, actorSource: req.actor.source,
      prepareChatRetry: opts.chatRunRetries?.prepareFailedChatRunRetry });
    const actor = getActorInfo(req);
    const scheduledRetryRunId = "scheduledRetryRunId" in receipt ? receipt.scheduledRetryRunId : undefined;
    const scheduledRetry = scheduledRetryRunId
      ? await heartbeat.retryScheduledRetryNow({ issueId: issue.id, actor: { actorType: actor.actorType, actorId: actor.actorId } })
      : null;
    if (scheduledRetry) {
      await logActivity(db, { companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
        action: "issue.scheduled_retry_retry_now", entityType: "issue", entityId: issue.id,
        agentId: scheduledRetry.scheduledRetry?.agentId ?? issue.assigneeAgentId ?? null,
        runId: scheduledRetry.scheduledRetry?.runId ?? scheduledRetryRunId ?? null,
        details: { outcome: scheduledRetry.outcome, message: scheduledRetry.message, source: "task_retry" } });
    }
    const chatActionId = "chatActionId" in receipt ? receipt.chatActionId : undefined;
    const finalizeRunId = "finalizeRunId" in receipt ? receipt.finalizeRunId : undefined;
    // Admit a plain Retry before answering, so the answer never reports as
    // accepted a request that admission refused for a reason another click
    // cannot change. The receipt is already committed. Admission that waits
    // (for example on the agent's start lock) keeps running after the answer,
    // which then stays "accepted"; maintenance redelivers it after a crash.
    let refused: { reason: string; message: string } | null = null;
    let admissionSettled: string | null = null;
    if (receipt.accepted && receipt.requestId && !finalizeRunId && !chatActionId) {
      const requestId = receipt.requestId;
      const admitted = heartbeat.resumeTaskRetry(issue.companyId, requestId).then(() => true, err => {
        logger.warn({ err, issueId: issue.id }, "Task Retry remains queued");
        return false;
      });
      let timer: NodeJS.Timeout | undefined;
      const answeredInTime = await Promise.race([admitted, new Promise<false>(resolve => {
        timer = setTimeout(() => resolve(false), TASK_RETRY_ANSWER_ADMISSION_WAIT_MS);
        timer.unref?.();
      })]);
      if (timer) clearTimeout(timer);
      if (answeredInTime) admissionSettled = requestId;
    }
    const presentation = await taskInterruptionPresentation(db, issue);
    if (admissionSettled) refused = await Promise.resolve()
      .then(() => taskRetryRefusal(db, issue.companyId, admissionSettled!, presentation)).catch(err => {
        logger.warn({ err, issueId: issue.id }, "Task Retry admission state could not be read");
        return null;
      });
    res.status(receipt.accepted && !refused ? 202 : 200).json({ ...receipt,
      ...(refused ? { accepted: false, refused } : {}),
      ...(scheduledRetry ? { scheduledRetry: { outcome: scheduledRetry.outcome, message: scheduledRetry.message } } : {}),
      presentation });
    if (finalizeRunId) {
      // The saved result is applied again; no provider run starts. The
      // result-commit worker repeats this if the process stops first.
      const { refinalizeSavedNativeResult } = await import("../../services/native-runtime/exhausted-finalization-retry.js");
      void refinalizeSavedNativeResult(db, { companyId: issue.companyId, runId: finalizeRunId }).catch(err =>
        logger.warn({ err, issueId: issue.id, runId: finalizeRunId }, "Saved result finalization remains queued"));
    } else if (chatActionId) void opts.chatRunRetries?.processFailedChatRunRetry(chatActionId).catch(err =>
      logger.warn({ err, issueId: issue.id }, "Connected task Retry remains queued"));
  });

  router.post("/issues/:id/recovery-actions/recover-workspace", validate(recoverWorkspaceSchema), async (req, res) => {
    assertBoard(req);
    const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
    if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
    const decision = await decideIssueAccess(req, issue, "issue:mutate");
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
    const { requestWorkspaceRecovery } = await import("../../services/workspace-recovery.js");
    const receipt = await requestWorkspaceRecovery({ db, companyId: issue.companyId, issueId: issue.id,
      ...req.body, actorId: getActorInfo(req).actorId });
    res.status(202).json(receipt);
  });

  router.post("/issues/:id/recovery-actions/resume-workspace-finalization", validate(resumeWorkspaceFinalizationSchema), async (req, res) => {
    assertBoard(req);
    const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
    if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
    const decision = await access.decide({ actor: req.actor, action: "runtime:confirm_owner_stop", resource: { type: "company", companyId: issue.companyId } });
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
    const receipt = await resumeNativeWorkspaceAfterOwnerStop({ db, companyId: issue.companyId, issueId: issue.id,
      ...req.body, actorId: getActorInfo(req).actorId });
    res.status(202).json(receipt);
  });

  router.post("/issues/:id/recovery-actions/confirm-run-stopped", validate(confirmRunStoppedSchema), async (req, res) => {
    assertBoard(req);
    const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
    if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
    const decision = await access.decide({ actor: req.actor, action: "runtime:confirm_owner_stop", resource: { type: "company", companyId: issue.companyId } });
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
    const { confirmUnidentifiedLocalRunnerStopped, UnidentifiedRunnerStopRefusedError } = await import("../../services/native-local-process-stop.js");
    const actor = getActorInfo(req);
    let receipt: Awaited<ReturnType<typeof confirmUnidentifiedLocalRunnerStopped>>;
    try {
      receipt = await confirmUnidentifiedLocalRunnerStopped(db, { companyId: issue.companyId, issueId: issue.id,
        runId: req.body.runId, actorId: actor.actorId });
    } catch (error) {
      if (error instanceof UnidentifiedRunnerStopRefusedError) throw conflict(error.message, { code: error.code });
      throw error;
    }
    await logActivity(db, { companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
      action: "issue.run_stop_confirmed", entityType: "issue", entityId: issue.id, runId: receipt.runId,
      details: { runId: receipt.runId, alreadyStopped: receipt.alreadyStopped, stopEvidence: req.body.stopEvidence } });
    const { promoteDeferredWorkIntents } = await import("../../services/work-intent-outbox.js");
    await db.transaction(tx => promoteDeferredWorkIntents(tx, { companyId: issue.companyId, trigger: "lock_released", issueId: issue.id }));
    const parked = await db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests).where(and(
      eq(agentWakeupRequests.companyId, issue.companyId), eq(agentWakeupRequests.status, "deferred_issue_execution"),
      eq(agentWakeupRequests.reason, "task_retry"), sql`${agentWakeupRequests.payload}->>'issueId' = ${issue.id}`));
    for (const wake of parked) {
      await heartbeat.resumeTaskRetry(issue.companyId, wake.id).catch(err =>
        logger.warn({ err, issueId: issue.id, requestId: wake.id }, "Task Retry remains queued after the stop was confirmed"));
    }
    res.json({ ...receipt, presentation: await taskInterruptionPresentation(db, issue) });
  });

  router.post("/issues/:id/recovery-actions/confirm-controller-stopped", validate(confirmNativeControllerStoppedSchema), async (req, res) => {
    assertBoard(req);
    const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
    if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
    const decision = await access.decide({ actor: req.actor, action: "runtime:confirm_owner_stop", resource: { type: "company", companyId: issue.companyId } });
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
    const receipt = await confirmNativeControllerStopped({ db, companyId: issue.companyId, issueId: issue.id,
      ...req.body, actorId: getActorInfo(req).actorId });
    res.status(202).json(receipt);
  });

  router.post("/issues/:id/recovery-actions/confirm-owner-gone", validate(confirmOwnerGoneSchema), async (req, res) => {
    assertBoard(req);
    const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
    if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
    const decision = await access.decide({ actor: req.actor, action: "runtime:confirm_owner_stop", resource: { type: "company", companyId: issue.companyId } });
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
    const receipt = await confirmOwnerGone({ db, kinds: OWNABLE_KINDS, companyId: issue.companyId, issueId: issue.id,
      ...req.body, actorId: getActorInfo(req).actorId });
    res.status(202).json(receipt);
  });

  router.post("/issues/:id/recovery-actions/retry-workspace-export", validate(retryWorkspaceExportSchema), async (req, res) => {
    assertBoard(req);
    const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
    if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
    const decision = await access.decide({ actor: req.actor, action: "runtime:manage", resource: { type: "company", companyId: issue.companyId } });
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
    const receipt = await retryNativeWorkspaceExport({ db, companyId: issue.companyId, issueId: issue.id,
      actionId: req.body.actionId, runId: req.body.runId, repairNote: req.body.repairNote,
      actorId: getActorInfo(req).actorId, environmentRuntime });
    res.status(202).json(receipt);
  });

  router.post("/issues/:id/recovery-actions/reconstruct-workspace", validate(reconstructWorkspaceSchema), async (req, res) => {
    assertBoard(req);
    const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
    if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
    const decision = await access.decide({ actor: req.actor, action: "runtime:manage", resource: { type: "company", companyId: issue.companyId } });
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
    const receipt = await reconstructNativeWorkspace({ db, companyId: issue.companyId, issueId: issue.id,
      actorId: getActorInfo(req).actorId, request: req.body });
    res.status(202).json(receipt);
  });

  router.post(
    "/issues/:id/recovery-actions/resolve",
    validate(resolveIssueRecoveryActionSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const existing = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!existing) return;
      if (!(await assertIssueReadAllowed(req, res, existing))) return;
      if (
        await assertLowTrustControlPlaneDenied(
          req,
          res,
          existing.companyId,
          existing,
        )
      )
        return;
      if (req.actor.type === "agent") {
        const boundaryDecision = await decideIssueAccess(
          req,
          existing,
          "issue:mutate",
        );
        if (!boundaryDecision.allowed) {
          await denyIssueWrite(
            req,
            res,
            existing,
            issueWriteDenialCodeForDecision(boundaryDecision),
          );
          return;
        }
        if (!requireAgentRunId(req, res)) return;
        if (
          !(await assertCrossIssueInfluenceWithinRunCap(
            req,
            res,
            existing,
            "update",
          ))
        )
          return;
      }

      const {
        actionId,
        outcome,
        sourceIssueStatus,
        resolutionNote,
        executionReconciliation,
        workspaceBaseRef,
      } = req.body;
      if (outcome === "false_positive" || outcome === "cancelled") {
        assertBoard(req);
      }

      if (workspaceBaseRef) {
        assertBoard(req);
        const decision = await access.decide({ actor: req.actor, action: "runtime:manage", resource: { type: "company", companyId: existing.companyId } });
        if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
      }
      if (executionReconciliation?.controllerStopped !== undefined || executionReconciliation?.controllerAuthorityDigest !== undefined) {
        assertBoard(req);
        const permission = await access.decide({ actor: req.actor, action: "runtime:confirm_owner_stop",
          resource: { type: "company", companyId: existing.companyId } });
        if (!permission.allowed) throw forbidden(permission.explanation, authorizationDeniedDetails(permission));
      }
      const actor = getActorInfo(req);
      const actionStatus = outcome === "cancelled" ? "cancelled" : "resolved";
      const postCommitActivityPublications: ActivityPublication[] = [];
      const postCommitIssueActions: IssuePostCommitAction[] = [];
      const result = await db.transaction(async (tx) => {
        const lockedIssue = await tx
          .select()
          .from(issueRows)
          .where(
            and(
              eq(issueRows.companyId, existing.companyId),
              eq(issueRows.id, existing.id),
            ),
          )
          .for("update")
          .then((rows) => rows[0] ?? null);
        if (!lockedIssue) throw notFound("Issue not found");

        // Retained files are a source-scoped obligation, independent of the
        // current task owner/generation and any newer active recovery incident.
        // Repair records evidence only: it must not reopen or replay old work.
        const [workspaceRepairAction] = await tx.select().from(issueRecoveryActions).where(and(
          eq(issueRecoveryActions.companyId, lockedIssue.companyId),
          eq(issueRecoveryActions.sourceIssueId, lockedIssue.id),
          actionId ? eq(issueRecoveryActions.id, actionId) : inArray(issueRecoveryActions.status, ["active", "escalated"]),
        )).limit(1).for("update");
        if (workspaceRepairAction && hasRequiredWorkspaceRecovery(workspaceRepairAction.evidence)) {
          assertBoard(req);
          await requireRecoveryActionAuthority(req, lockedIssue, issueRecoveryActionReadModel(workspaceRepairAction),
            { source: "recovery_action_resolution" });
          if (outcome !== "restored" || sourceIssueStatus !== lockedIssue.status) {
            throw conflict("Record workspace repair without changing the current task status or requesting a retry.");
          }
          await validateExecutionReconciliation({ db: tx as unknown as Db,
            companyId: lockedIssue.companyId, issueId: lockedIssue.id, agentId: lockedIssue.assigneeAgentId,
            sourceRunId: workspaceRepairAction.evidence.runId, decision: executionReconciliation,
            workspaceRepairOnly: true,
          });
          if (workspaceRepairAction.evidence.executionReconciliation) {
            return { issue: lockedIssue, recoveryAction: workspaceRepairAction, replayed: true, workspaceRepairOnly: true };
          }
          await markExecutionReconciliation(tx as unknown as Db, workspaceRepairAction,
            executionReconciliation!, actor.actorId, undefined, { workspaceRepairOnly: true });
          await notifyUnsafeWorkspaceExportRecovery(tx, { companyId: lockedIssue.companyId, issueId: lockedIssue.id });
          if (lockedIssue.monitorNextCheckAt) {
            await notifyDeliveryWork(tx, DELIVERY_QUEUES.issueMonitors);
          }
          const [recoveryAction] = await tx.update(issueRecoveryActions).set({ status: "resolved", outcome: "restored",
            resolutionNote: resolutionNote ?? null, resolvedAt: new Date(), updatedAt: new Date(),
          }).where(eq(issueRecoveryActions.id, workspaceRepairAction.id)).returning();
          return { issue: lockedIssue, recoveryAction, chatRetry: null, workspaceRepairOnly: true };
        }

        let activeRecoveryAction = await recoveryActionsSvc.getActiveForIssue(
          lockedIssue.companyId,
          lockedIssue.id,
          tx,
        );
        if (
          actionId &&
          (!activeRecoveryAction || activeRecoveryAction.id !== actionId)
        ) {
          const [settled] = await tx
            .select()
            .from(issueRecoveryActions)
            .where(
              and(
                eq(issueRecoveryActions.id, actionId),
                eq(issueRecoveryActions.companyId, lockedIssue.companyId),
                eq(issueRecoveryActions.sourceIssueId, lockedIssue.id),
                inArray(issueRecoveryActions.status, ["resolved", "cancelled"]),
              ),
            );
          if (settled) {
            await requireRecoveryActionAuthority(
              req,
              lockedIssue,
              issueRecoveryActionReadModel(settled),
              { source: "recovery_action_resolution" },
            );
            const automatic = settled.evidence.automaticRecovery as
              { replay?: string } | undefined;
            if (automatic?.replay === "blocked" && executionReconciliation) {
              // An automatic no-replay disposition is final until new evidence
              // arrives. Keep the supported evidence API usable without a dialog.
              assertBoard(req);
              if (
                activeRecoveryAction ||
                sourceIssueStatus !== "todo" ||
                outcome !== "restored"
              ) {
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
              activeRecoveryAction = issueRecoveryActionReadModel(reopened!);
            } else {
              return {
                issue: lockedIssue,
                recoveryAction: settled,
                replayed: true,
              };
            }
          }
        }
        if (
          !activeRecoveryAction ||
          (actionId && activeRecoveryAction.id !== actionId)
        ) {
          throw notFound("Active recovery action not found");
        }
        await requireRecoveryActionAuthority(
          req,
          lockedIssue,
          activeRecoveryAction,
          { source: "recovery_action_resolution" },
        );

        if (activeRecoveryAction.kind === "active_run_watchdog" && activeRecoveryAction.ownerType === "board"
          && activeRecoveryAction.cause === "native_restart_recovery_blocked"
          && activeRecoveryAction.evidence.reason === "controller_process_space_unverified"
          && (!executionReconciliation?.controllerStopped || !executionReconciliation.controllerAuthorityDigest))
          throw conflict("Confirm the original controller and provider stopped and review their action outcomes before resolving this hold.");
        const workspaceRetry = outcome === "restored" && sourceIssueStatus === "todo"
          ? await prepareRestrictedWorkspaceRetry(tx as unknown as Db, lockedIssue, activeRecoveryAction)
          : null;
        if (workspaceRetry) assertBoard(req);
        let repairedWorkspaceSettings: Record<string, unknown> | undefined;
        if (workspaceBaseRef) {
          const currentSettings = parseObject(lockedIssue.executionWorkspaceSettings);
          const currentStrategy = parseObject(currentSettings.workspaceStrategy);
          const sourceRunId = activeRecoveryAction.evidence.latestRunId;
          if (typeof sourceRunId !== "string" || !isUuidLike(sourceRunId)) throw conflict("The failed run is unavailable. Refresh the task before repairing its branch.");
          const [failedRun] = await tx.select({ contextSnapshot: heartbeatRuns.contextSnapshot, resultJson: heartbeatRuns.resultJson,
            agentId: heartbeatRuns.agentId, errorCode: heartbeatRuns.errorCode }).from(heartbeatRuns).where(and(
              eq(heartbeatRuns.companyId, lockedIssue.companyId),
              eq(heartbeatRuns.id, sourceRunId),
            ));
          const failure = parseObject(parseObject(failedRun?.resultJson).configurationIncomplete);
          if (lockedIssue.status !== "blocked" || activeRecoveryAction.status !== "active"
            || activeRecoveryAction.cause !== "configuration_incomplete"
            || activeRecoveryAction.returnOwnerAgentId !== lockedIssue.assigneeAgentId
            || !lockedIssue.assigneeAgentId || failedRun?.agentId !== lockedIssue.assigneeAgentId
            || parseObject(failedRun?.contextSnapshot).issueId !== lockedIssue.id
            || (parseObject(failedRun?.contextSnapshot).projectId ?? null) !== (lockedIssue.projectId ?? null)
            || (currentStrategy.type && currentStrategy.type !== "git_worktree")
            || failedRun?.errorCode !== "configuration_incomplete" || failure.reason !== "workspace_base_ref_unresolved"
            || failure.requestedRef !== workspaceBaseRef.requestedRef
            || (typeof currentStrategy.baseRef === "string" && currentStrategy.baseRef.trim() && currentStrategy.baseRef !== workspaceBaseRef.requestedRef)
            || workspaceBaseRef.branch === workspaceBaseRef.requestedRef) {
            throw conflict("This branch repair no longer matches the task. Refresh before retrying.");
          }
          // Materialize the currently effective strategy before adding a task
          // override, so agent defaults retain their setup and workspace layout.
          const repairOwner = await agentsSvc.getById(lockedIssue.assigneeAgentId);
          const repairProject = lockedIssue.projectId ? await projectsSvc.getById(lockedIssue.projectId) : null;
          const effectiveStrategy = parseObject(buildExecutionWorkspaceAdapterConfig({
            agentConfig: parseObject(repairOwner?.adapterConfig),
            projectPolicy: parseProjectExecutionWorkspacePolicy(repairProject?.executionWorkspacePolicy),
            issueSettings: parseIssueExecutionWorkspaceSettings(currentSettings),
            mode: "isolated_workspace", legacyUseProjectWorkspace: null,
          }).workspaceStrategy);
          // This failure is emitted only by Git worktree preparation. With no
          // strategy object, the runtime used its default Git worktree strategy.
          if (!effectiveStrategy.type) effectiveStrategy.type = "git_worktree";
          if (effectiveStrategy.type !== "git_worktree"
            || (typeof effectiveStrategy.baseRef === "string" && effectiveStrategy.baseRef.trim() && effectiveStrategy.baseRef !== workspaceBaseRef.requestedRef)) {
            throw conflict("The workspace configuration changed. Refresh before repairing its branch.");
          }
          repairedWorkspaceSettings = { ...currentSettings, workspaceStrategy: { ...effectiveStrategy, baseRef: workspaceBaseRef.branch } };
        }

        if (outcome === "restored" && activeRecoveryAction.cause === "native_workspace_sync_out_unsafe_archive") {
          throw conflict("Unsafe workspace export recovers automatically without another provider turn.", { code: "workspace_export_automatic_recovery" });
        }

        if ((outcome === "restored" || outcome === "false_positive") && activeRecoveryAction.cause === OWNER_UNPROVABLE_CAUSE) {
          throw conflict("Confirm that the previous server stopped to release this resource.", { code: "ownership_owner_stop_required" });
        }

        if ((outcome === "restored" || outcome === "false_positive") && activeRecoveryAction.cause === NATIVE_CONTROLLER_HOST_UNVERIFIED) {
          throw conflict("Confirm that the previous server stopped to resume this run.", { code: "native_controller_stop_required" });
        }

        if ((outcome === "restored" || outcome === "false_positive") && activeRecoveryAction.cause === "native_workspace_finalization_owner_unverified") {
          throw conflict("Paperclip is still confirming that the previous server stopped. Saving resumes without repeating the agent's work.", { code: "workspace_owner_stop_required" });
        }

        if (outcome === "restored" && isNativeWorkspaceExportRepairCause(activeRecoveryAction.cause)) {
          throw conflict("Repair the retained sandbox, then use Retry workspace export to finish the accepted result without another provider turn.", { code: "workspace_export_retry_required" });
        }

        // Retrying an exhausted disposition repair is an explicit retry of the
        // recorded owner, never permission to reopen a stopped/completed task or
        // silently retry a new assignee from an old notice. All admission gates
        // below still apply, even for a board operator.
        if (
          outcome === "restored" &&
          sourceIssueStatus === "todo" &&
          (activeRecoveryAction.kind === "deliberate_wait_without_target" || workspaceBaseRef || workspaceRetry)
        ) {
          if (
            lockedIssue.status !== "blocked" ||
            activeRecoveryAction.ownerType !== "board" ||
            (!workspaceBaseRef && !workspaceRetry && activeRecoveryAction.wakePolicy?.type !== "board_escalation") ||
            !activeRecoveryAction.returnOwnerAgentId ||
            lockedIssue.assigneeAgentId !== activeRecoveryAction.returnOwnerAgentId
          ) {
            throw conflict(
              "This recovery notice no longer matches the task. Refresh the task before choosing its next step.",
              { code: "disposition_recovery_retry_stale" },
            );
          }
          const sourceOwner = lockedIssue.assigneeAgentId
            ? await agentsSvc.getById(lockedIssue.assigneeAgentId)
            : null;
          if (
            !sourceOwner ||
            sourceOwner.companyId !== lockedIssue.companyId ||
            sourceOwner.status === "paused" ||
            sourceOwner.status === "terminated"
          ) {
            throw conflict(
              "The assigned agent is unavailable. Resume or review the agent before retrying.",
              { code: "disposition_recovery_owner_unavailable" },
            );
          }
          const readiness = await svc.getDependencyReadiness(lockedIssue.id, tx);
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

        const controllerContainment = executionReconciliation?.controllerStopped === true
          || executionReconciliation?.controllerAuthorityDigest !== undefined;
        if (controllerContainment) {
          assertBoard(req);
          const permission = await access.decide({ actor: req.actor, action: "runtime:confirm_owner_stop",
            resource: { type: "company", companyId: lockedIssue.companyId } });
          if (!permission.allowed) throw forbidden(permission.explanation, authorizationDeniedDetails(permission));
          if (outcome !== "restored" || sourceIssueStatus !== lockedIssue.status || !actionId
            || activeRecoveryAction.id !== actionId || workspaceBaseRef || workspaceRetry)
            throw conflict("Containment only records the original execution. Keep the task unchanged, then use Retry separately.");
          await validateExecutionReconciliation({ db: tx as unknown as Db, companyId: lockedIssue.companyId,
            issueId: lockedIssue.id, agentId: lockedIssue.assigneeAgentId,
            sourceRunId: activeRecoveryAction.evidence.runId, decision: executionReconciliation,
            controllerContainment: { actionId, actorId: actor.actorId } });
        } else if (
          sourceIssueStatus === "todo" &&
          requiresExecutionReconciliation(activeRecoveryAction.cause)
        ) {
          assertBoard(req);
          await validateExecutionReconciliation({
            db: tx as unknown as Db,
            companyId: lockedIssue.companyId,
            issueId: lockedIssue.id,
            agentId: lockedIssue.assigneeAgentId,
            sourceRunId:
              activeRecoveryAction.evidence.runId ??
              activeRecoveryAction.evidence.sourceRunId,
            decision: executionReconciliation,
          });
        } else if (executionReconciliation) {
          throw conflict(
            "An execution reconciliation must target the current execution recovery action and continue the task.",
          );
        }

        let chatRetry: { actionId: string; issueId: string } | null = null;
        if (!controllerContainment && outcome === "restored" && sourceIssueStatus === "todo") {
          const [chatBinding] = await tx
            .select({ id: chatConversations.id })
            .from(chatConversations)
            .innerJoin(chatEndpoints, eq(chatEndpoints.id, chatConversations.endpointId))
            .where(
              and(
                eq(chatEndpoints.externalExecutionPolicy, "restricted"),
                eq(chatConversations.companyId, lockedIssue.companyId),
                eq(chatConversations.issueId, lockedIssue.id),
              ),
            )
            .limit(1);
          if (chatBinding) {
            // Admit the exact server-owned recovery evidence before resolving
            // either record. The durable worker, not a best-effort generic wake,
            // owns execution after commit and rechecks current chat access.
            const failedRunId = activeRecoveryAction.evidence?.runId;
            if (
              !opts.chatRunRetries ||
              req.actor.type !== "board" ||
              !req.actor.userId ||
              typeof failedRunId !== "string" ||
              !isUuidLike(failedRunId) ||
              !lockedIssue.assigneeAgentId
            ) {
              throw conflict(
                "Restoring this task needs the exact failed chat request and current access. Send the request again in the current connected conversation; this recovery action has not been resolved.",
                { code: "chat_recovery_requires_authorized_context" },
              );
            }
            chatRetry = await opts.chatRunRetries.prepareFailedChatRunRetry(
              tx,
              {
                companyId: lockedIssue.companyId,
                issueId: lockedIssue.id,
                agentId: lockedIssue.assigneeAgentId,
                failedRunId,
                initiatedByUserId: req.actor.userId,
              },
            );
          }
        }

        if (executionReconciliation) {
          // The authorized chat retry is the sole durable delivery owner.
          // Never also enqueue a generic successor that lacks chat provenance.
          await markExecutionReconciliation(
            tx as unknown as Db,
            activeRecoveryAction,
            executionReconciliation,
            actor.actorId,
            chatRetry
              ? { kind: "chat_failed_run_retry", actionId: chatRetry.actionId }
              : undefined,
            controllerContainment ? { controllerContainmentOnly: true } : undefined,
          );
        }
        let issue = lockedIssue;
        const sourceStatusChanged = sourceIssueStatus !== lockedIssue.status;
        if (outcome === "blocked" && sourceStatusChanged) {
          const unresolvedBlockers = await tx
            .select({ id: issueRows.id })
            .from(issueRelations)
            .innerJoin(issueRows, eq(issueRelations.issueId, issueRows.id))
            .where(
              and(
                eq(issueRelations.companyId, existing.companyId),
                eq(issueRelations.relatedIssueId, existing.id),
                eq(issueRelations.type, "blocks"),
                notInArray(issueRows.status, ["done", "cancelled"]),
              ),
            )
            .limit(1);
          if (unresolvedBlockers.length === 0) {
            throw unprocessable(
              "Blocked recovery resolution requires an unresolved first-class blocker on the source issue",
            );
          }
        }

        if (sourceStatusChanged) {
          await assertNativeRunKeepsOwnExecutionLock(req, lockedIssue, sourceIssueStatus);
          // The source row is locked in this transaction, so the check holds until the write.
          await assertAgentStatusChangeKeepsLiveRunBound(req, lockedIssue, {
            requestedStatus: sourceIssueStatus,
            assigneeWillChange: false,
            stopsGoalOnCompletion: false,
            refreshLock: false,
          });
          const safeHandBack =
            outcome === "restored" &&
            sourceIssueStatus === "todo" &&
            activeRecoveryAction.returnOwnerAgentId != null &&
            lockedIssue.assigneeAgentId ===
              activeRecoveryAction.returnOwnerAgentId;
          if (safeHandBack) {
            await assertSafeRecoveryHandBackGates({
              req,
              issue: lockedIssue,
              recoveryAction: activeRecoveryAction,
            });
          } else {
            await requireRecoverySourceMutationAuthority(req, lockedIssue);
          }

          if (workspaceRetry?.selection) {
            await executionWorkspaceServiceDirect(tx as unknown as Db).selectTaskWorkspace({
              companyId: lockedIssue.companyId, issueId: lockedIssue.id, actor: req.actor,
              selection: workspaceRetry.selection, expectedBindingRevision: lockedIssue.workspaceBindingRevision,
              requestKey: activeRecoveryAction.id, source: "recovery",
            });
          }

          if (
            lockedIssue.status === "in_review" &&
            (sourceIssueStatus === "done" ||
              sourceIssueStatus === "cancelled") &&
            lockedIssue.reviewPolicy != null &&
            lockedIssue.reviewPolicy !== "anyone"
          ) {
            await assertIssueReviewVerdictActorAllowed(tx as unknown as Db, {
              issue: lockedIssue,
              actor: { type: actor.actorType, id: actor.actorId },
            });
          }

          const updateFields: Record<string, unknown> = {
            status: sourceIssueStatus,
            ...(repairedWorkspaceSettings ? { executionWorkspaceSettings: repairedWorkspaceSettings } : {}),
          };
          if (!safeHandBack) {
            await assertInReviewReviewPath({
              existing: lockedIssue,
              updateFields,
              actorType: actor.actorType,
              actorId: actor.actorId,
              actorAgentId: actor.agentId,
              actorRunId: actor.runId,
            });
            const executionPolicy = normalizeStoredIssueExecutionPolicy(
              lockedIssue.executionPolicy ?? null,
            );
            const transition = applyIssueExecutionPolicyTransition({
              issue: lockedIssue,
              policy: executionPolicy,
              previousPolicy: executionPolicy,
              requestedStatus: sourceIssueStatus,
              requestedAssigneePatch: {},
              actor: {
                agentId: actor.agentId ?? null,
                userId: actor.actorType === "user" ? actor.actorId : null,
              },
              allowBoardOverride: req.actor.type === "board" && req.actor.source !== "mcp_oauth",
              commentBody: resolutionNote ?? null,
            });
            Object.assign(updateFields, transition.patch);
            if (transition.decision) {
              const decisionId = randomUUID();
              const nextExecutionState = updateFields.executionState;
              if (
                !nextExecutionState ||
                typeof nextExecutionState !== "object"
              ) {
                throw new Error(
                  "Execution policy decision patch is missing executionState",
                );
              }
              updateFields.executionState = {
                ...nextExecutionState,
                lastDecisionId: decisionId,
              };
              await tx.insert(issueExecutionDecisions).values({
                id: decisionId,
                companyId: lockedIssue.companyId,
                issueId: lockedIssue.id,
                stageId: transition.decision.stageId,
                stageType: transition.decision.stageType,
                actorAgentId: actor.agentId ?? null,
                actorUserId: actor.actorType === "user" ? actor.actorId : null,
                outcome: transition.decision.outcome,
                body: transition.decision.body,
                createdByRunId: actor.runId ?? null,
              });
            }
          }

          const issueUpdate = {
            ...updateFields,
            actorAgentId: actor.agentId ?? null,
            actorUserId: actor.actorType === "user" ? actor.actorId : null,
          };
          const updatedIssue =
            sourceIssueStatus === "done" || sourceIssueStatus === "cancelled"
              ? await svc.update(
                  id,
                  issueUpdate,
                  tx,
                  postCommitActivityPublications,
                  postCommitIssueActions,
                )
              : await svc.update(
                  id,
                  issueUpdate,
                  tx,
                  postCommitActivityPublications,
                );
          if (!updatedIssue) throw notFound("Issue not found");
          issue = updatedIssue;
        }

        const recordedOutcome = controllerContainment ? "restored" :
          outcome === "restored" &&
          issue.status === "todo" &&
          activeRecoveryAction.returnOwnerAgentId != null &&
          issue.assigneeAgentId === activeRecoveryAction.returnOwnerAgentId
            ? "handed_back"
            : outcome === "restored" && issue.status === "done"
              ? "owner_completed"
              : outcome;

        const recoveryAction = await recoveryActionsSvc.resolveActiveForIssue(
          {
            companyId: existing.companyId,
            sourceIssueId: existing.id,
            actionId: activeRecoveryAction.id,
            status: actionStatus,
            outcome: recordedOutcome,
            resolutionNote: resolutionNote ?? null,
          },
          tx,
        );
        if (!recoveryAction) throw notFound("Active recovery action not found");

        return { issue, recoveryAction, chatRetry };
      });
      if (result.replayed) {
        res.json({
          issue: "workspaceRepairOnly" in result
            ? { ...result.issue, activeRecoveryAction: await recoveryActionsSvc.getActiveForIssue(result.issue.companyId, result.issue.id) }
            : result.issue,
          recoveryAction: result.recoveryAction,
        });
        return;
      }
      for (const publication of postCommitActivityPublications)
        publishActivity(publication);
      await flushIssuePostCommitActions(postCommitIssueActions);

      await routinesSvc.syncRunStatusForIssue(result.issue.id);

      if (sourceIssueStatus && existing.status !== result.issue.status) {
        await logActivity(db, {
          companyId: result.issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.updated",
          entityType: "issue",
          entityId: result.issue.id,
          details: {
            identifier: result.issue.identifier,
            status: result.issue.status,
            source: "recovery_action_resolution",
            recoveryActionId: result.recoveryAction.id,
            _previous: {
              status: existing.status,
            },
          },
        });
      }

      await logActivity(db, {
        companyId: result.issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.recovery_action_resolved",
        entityType: "issue",
        entityId: result.issue.id,
        details: {
          identifier: result.issue.identifier,
          recoveryActionId: result.recoveryAction.id,
          recoveryActionStatus: result.recoveryAction.status,
          outcome: result.recoveryAction.outcome,
          sourceIssueStatus: sourceIssueStatus ?? null,
          resolutionNote: result.recoveryAction.resolutionNote,
          ...(workspaceBaseRef ? { workspaceBaseRef } : {}),
        },
      });

      if (result.chatRetry) {
        // The intent is committed with recovery resolution. A lost immediate
        // dispatch response cannot erase it; the durable sweep will continue.
        try {
          await opts.chatRunRetries!.processFailedChatRunRetry(
            result.chatRetry.actionId,
          );
        } catch {
          logger.warn(
            { retryActionId: result.chatRetry.actionId },
            "chat recovery retry dispatch deferred to durable worker",
          );
        }
      } else if (
        !executionReconciliation &&
        sourceIssueStatus === "todo" &&
        result.issue.assigneeAgentId &&
        (existing.status !== result.issue.status ||
          existing.assigneeAgentId !== result.issue.assigneeAgentId)
      ) {
        try {
          await enqueueRecoveryActionWakeup(result.issue.assigneeAgentId, {
            source: "automation",
            triggerDetail: "system",
            reason: "issue_recovery_action_restored",
            payload: {
              issueId: result.issue.id,
              recoveryActionId: result.recoveryAction.id,
              mutation: "recovery_action_resolution",
            },
            requestedByActorType: actor.actorType,
            requestedByActorId: actor.actorId,
            contextSnapshot: {
              issueId: result.issue.id,
              taskId: result.issue.id,
              wakeReason: "issue_recovery_action_restored",
              source: "issue.recovery_action_resolution",
              recoveryActionId: result.recoveryAction.id,
            },
          });
        } catch (err) {
          logger.warn(
            {
              err,
              issueId: result.issue.id,
              agentId: result.issue.assigneeAgentId,
            },
            "failed to wake agent after recovery action restored issue",
          );
        }
      }

      res.json({
        issue: {
          ...result.issue,
          activeRecoveryAction: "workspaceRepairOnly" in result
            ? await recoveryActionsSvc.getActiveForIssue(result.issue.companyId, result.issue.id)
            : null,
        },
        recoveryAction: result.recoveryAction,
      });
    },
  );
}
