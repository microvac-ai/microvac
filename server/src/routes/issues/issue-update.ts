import type { Request, Router } from "express";
import { updateIssueSchema } from "@paperclipai/shared";
import { z } from "zod";
import { parseObject } from "../../adapters/utils.js";
import { HttpError, conflict, forbidden, unprocessable } from "../../errors.js";
import { projectPauseService } from "../../microvac/project-pause/service.js";
import { assertAgentRunSettingsAllowed } from "../../microvac/run-settings-policy.js";
import { substituteDefaultWatchPlanTemplate } from "../../microvac/watch-plan/port.js";
import { logger } from "../../middleware/logger.js";
import { validateIssueMutationBody } from "../../middleware/validate.js";
import { assertAgentInteraction } from "../../services/agent-interaction-policy.js";
import { telemetryAdapterType } from "../../services/agent-task-run-telemetry.js";
import { getExecutionBlocker } from "../../services/execution-blocker.js";
import { enqueueFastResponse } from "../../services/fast-responses.js";
import { retainBacklogHumanAssignment } from "../../services/human-directed-work.js";
import { issueThreadInteractionService, logActivity, publishActivity } from "../../services/index.js";
import type { ActivityPublication } from "../../services/index.js";
import { shouldWakeAssigneeForIssueComment } from "../../services/issue-comment-wakeup.js";
import { ISSUE_BLOCKERS_RESOLVED_WAKE_REASON, buildIssueBlockersResolvedWakeStateKey, findExistingIssueBlockersResolvedWakeForReadyState, shouldWakeOnRestoredBlockedDependency } from "../../services/issue-dependency-wakeups.js";
import { applyIssueExecutionPolicyTransition, normalizeIssueExecutionPolicy, normalizeStoredIssueExecutionPolicy, parseIssueExecutionState } from "../../services/issue-execution-policy.js";
import { planParentChange } from "../../services/issue-hierarchy.js";
import type { IssueParentDepthPolicy } from "../../services/issue-hierarchy.js";
import { applyActorMonitorScheduledBy, assertCanManageIssueMonitor, composeIssueMonitorPolicy, monitorPoliciesEqual, summarizeIssueMonitor } from "../../services/issue-monitors.js";
import { activeIssueInteractionCondition } from "../../services/issue-question-context.js";
import { assertIssueReviewVerdictActorAllowed } from "../../services/issue-review-policy.js";
import type { IssuePostCommitAction } from "../../services/issues.js";
import { recordNativeHumanSelfHandoff } from "../../services/native-runtime/native-human-self-handoff.js";
import { parsePullRequestReference, prCiWatchService, pullRequestUrl as pullRequestUrlFor } from "../../services/pr-ci-watch.js";
import { ensurePersonalPrivateProject } from "../../services/projects.js";
import { hasQueuedInteractionResponse } from "../../services/queued-interaction-response.js";
import { REVIEW_PATH_RECOVERY_INSTRUCTION } from "../../services/recovery/review-path-recovery.js";
import { deliverAgentUnblockNotification } from "../../services/routable-blocked.js";
import { resolveTelemetryPerson, withTelemetryActor } from "../../telemetry-company-scope.js";
import { getTelemetryClient } from "../../telemetry.js";
import { getAccessibleResource, getActorInfo } from "../authz.js";
import { assertNoAgentHostWorkspaceCommandMutation, collectIssueWorkspaceCommandPaths } from "../workspace-command-authz.js";
import { auditAgentIssueCommentAttributionSpoof, authenticatedActorResponsibleUserId, issueWriteAuthorizationReason } from "./comment-attribution.js";
import { isAssigneeSelfCommentOnTerminalIssue, shouldHumanCommentResumeInProgressScheduledRetry, shouldImplicitlyMoveCommentedIssueToTodo } from "./comment-reopen-rules.js";
import { buildExecutionStageWakeup } from "./execution-stage-wakeup.js";
import { isClosedIssueStatus } from "./issue-status.js";
import { readNonEmptyString } from "./json-values.js";
import { summarizeIssueReferenceActivityDetails, summarizeIssueRelationForActivity } from "./reference-activity.js";
import { agents, approvals, companyMemberships, issueApprovals, issueExecutionDecisions, issueThreadInteractions, issues as issueRows } from "@paperclipai/db";
import type { Db } from "@paperclipai/db";
import { GITHUB_PR_CHECKS_MONITOR_KIND } from "@paperclipai/shared";
import type { ExecutionWorkspace, IssueParentAdjustment } from "@paperclipai/shared";
import { trackAgentTaskCompleted } from "@paperclipai/shared/telemetry";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { diffExecutionParticipants, type NormalizedExecutionPolicy } from "./execution-participants.js";
import { assertActorMayWriteIssueScope } from "./issue-scope.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import {
  buildIssueWorkspaceChangeActivityDetails,
  emptyWorkspaceNameMaps,
  hasIssueWorkspaceAuditChange,
  summarizeIssueWorkspaceForActivity,
} from "./workspace-activity.js";

const updateIssueRouteSchema = updateIssueSchema.extend({
  interrupt: z.boolean().optional(),
});

function prefersMinimalIssueUpdateResponse(req: Request) {
  return (req.get("Prefer") ?? "")
    .split(",")
    .some((preference) => preference.trim().toLowerCase() === "return=minimal");
}

export function registerUpdateIssueRoute(router: Router, deps: UpdateIssueRouteDeps) {
  const {
    access,
    activeExecutionParticipantAgentId,
    agentsSvc,
    assertAgentIssueCommentAllowed,
    assertAgentIssueMutationAllowed,
    assertAgentMayLeaveBlocked,
    assertAgentStatusChangeKeepsLiveRunBound,
    assertBoardCommentNotPaused,
    assertCanAssignTasks,
    assertCrossIssueInfluenceWithinRunCap,
    assertExplicitResumeIntentAllowed,
    assertInReviewReviewPath,
    assertIssueEnvironmentSelection,
    assertIssueReadAllowed,
    assertIssueWriteInfluenceAllowed,
    assertLowTrustControlPlaneDenied,
    assertMcpTaskParticipation,
    assertNativeRunKeepsOwnExecutionLock,
    cancelScheduledRetrySupersededByComment,
    commentWasCreatedByAssigneeRun,
    companySkillsSvc,
    db,
    decideIssueAccess,
    denyIssueWrite,
    destroyReusableSandboxLeasesForTerminalIssue,
    directParentReportDisabledForIssue,
    externalObjectsSvc,
    flushIssuePostCommitActions,
    getClosedIssueExecutionWorkspace,
    guardReopenedWorkspaceConsumption,
    heartbeat,
    issueReferencesSvc,
    loadRouteParentChain,
    logExpiredRequestConfirmations,
    nativeRunStatusReportedByFinish,
    normalizeIssueAssigneeAgentReference,
    operatorInterruptCancelOptions,
    projectsSvc,
    queueTaskWatchdogEvaluation,
    recoveryActionsSvc,
    redactIssueReferenceEdges,
    redactIssueRelationEdges,
    reopenClosedIssueExecutionWorkspaceOrRespond,
    requireRecoveryActionAuthority,
    requireRecoverySourceMutationAuthority,
    resolveActiveIssueRun,
    resolveAssignmentProjectId,
    resolveManagedIssueForPrivacy,
    resolveQueuedOutgoingAssigneeRun,
    revalidateActiveSourceRecoveryAfterCommittedWrite,
    routinesSvc,
    sourceTrustForActorWrite,
    steerAutomaticGoalComment,
    stopRunnerGoalForOwnershipChange,
    svc,
    listSuccessfulRunHandoffStates,
  } = deps;
  router.patch(
    "/issues/:id",
    (req, _res, next) => {
      if (req.body?.expectedStatusVersion !== undefined && (
        req.body.status !== "todo" ||
        Object.keys(req.body).some(key => key !== "status" && key !== "expectedStatusVersion")
      )) {
        throw unprocessable("expectedStatusVersion requires a status-only backlog-to-todo promotion");
      }
      next();
    },
    validateIssueMutationBody(updateIssueRouteSchema),
    async (req, res) => {
      // Snapshot-guarded writes are policy-only. Do not admit task-control
      // actions that can stop execution before the service takes its row lock.
      if (req.body.expectedExecutionPolicy !== undefined && (
        req.body.executionPolicy === undefined ||
        Object.keys(req.body).some((key) => key !== "executionPolicy" && key !== "expectedExecutionPolicy")
      )) {
        throw unprocessable("expectedExecutionPolicy requires a policy-only update");
      }
      const id = req.params.id as string;
      const existing = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!existing) return;
      if (!(await assertIssueReadAllowed(req, res, existing))) return;
      const nativeStageApproval = await assertNativeRunKeepsOwnExecutionLock(req, existing, req.body.status, { allowStageApproval: true });
      if (req.body.expectedStatusVersion !== undefined && (
        existing.statusVersion !== req.body.expectedStatusVersion || existing.status !== "backlog"
      )) {
        throw conflict("The task status or assignment changed. Read the task again before starting work.", {
          code: "issue_status_version_changed",
        });
      }
      if (req.body.parentId) {
        const parent = await svc.getById(req.body.parentId);
        if (!parent || parent.companyId !== existing.companyId || !(await assertIssueReadAllowed(req, res, parent))) {
          if (!res.headersSent) res.status(404).json({ error: "Parent issue not found" });
          return;
        }
      }
      // An authorized agent may restrict a task; widening access remains an owner/admin action.
      if (req.body.visibility !== undefined && !(req.actor.type === "agent" && req.body.visibility === "private")
        && !(await resolveManagedIssueForPrivacy(req, res, existing))) return;
      assertActorMayWriteIssueScope(req, req.body.scope, existing.scope);
      // MCP task changes cannot stop a run or implicitly decide a pending review.
      const mcpParticipationChange = req.actor.source === "mcp_oauth" &&
        ["status", "assigneeAgentId", "assigneeUserId", "blockedByIssueIds", "parentId", "projectId"].some(key => req.body[key] !== undefined);
      if (mcpParticipationChange) await assertMcpTaskParticipation(db, existing);

      assertNoAgentHostWorkspaceCommandMutation(
        req,
        collectIssueWorkspaceCommandPaths(req.body),
      );
      await assertAgentRunSettingsAllowed(
        req,
        existing.companyId,
        req.body.assigneeAdapterOverrides,
        req.body.assigneeAgentId !== undefined ? req.body.assigneeAgentId : existing.assigneeAgentId,
      );

      if (req.actor.type === "agent" && req.body.onBehalfOfUserId != null) {
        await auditAgentIssueCommentAttributionSpoof({
          db,
          req,
          issue: existing,
          surface: "issue.patch.comment",
          requestedValue: readNonEmptyString(req.body.onBehalfOfUserId),
        });
        await denyIssueWrite(
          req,
          res,
          existing,
          "issue_write_attribution_spoof_rejected",
        );
        return;
      }
      const commentOnlyUpdate = Boolean(req.body.comment) && Object.keys(req.body).every(key =>
        ["comment", "commentClientRequestId", "attachmentIds", "onBehalfOfUserId"].includes(key));
      const issueMutationAccess = commentOnlyUpdate ? await assertAgentIssueCommentAllowed(req, res, existing) : await assertAgentIssueMutationAllowed(
        req,
        res,
        existing,
        { allowVisibleIssueWrite: true },
      );
      if (!issueMutationAccess) return;
      if (req.body.comment && !(await assertBoardCommentNotPaused(req, res, existing))) return;
      const issueMutationAuthorizationReason =
        req.actor.type === "agent"
          ? issueWriteAuthorizationReason(
              req,
              await decideIssueAccess(req, existing, commentOnlyUpdate ? "issue:comment" : "issue:mutate"),
            )
          : issueWriteAuthorizationReason(req, true);

      const actor = getActorInfo(req);
      const isClosed = isClosedIssueStatus(existing.status);
      const isBlocked = existing.status === "blocked";
      const normalizedAssigneeAgentId =
        await normalizeIssueAssigneeAgentReference(
          existing.companyId,
          req.body.assigneeAgentId as string | null | undefined,
          { actorType: req.actor.type },
        );
      const titleOrDescriptionChanged =
        req.body.title !== undefined || req.body.description !== undefined;
      const existingRelations = Array.isArray(req.body.blockedByIssueIds)
        ? await svc.getRelationSummaries(existing.id)
        : null;
      const {
        comment: commentBody,
        commentClientRequestId,
        attachmentIds: commentAttachmentIds,
        reviewInteractionId: requestedReviewInteractionId,
        reviewRequest,
        reopen: reopenRequested,
        resume: resumeRequested,
        interrupt: interruptRequested,
        deferWakeForGoal,
        hiddenAt: hiddenAtRaw,
        expectedExecutionPolicy,
        expectedStatusVersion,
        onBehalfOfUserId: _requestedOnBehalfOfUserId,
        pullRequestUrl,
        reactivateProject: reactivateProjectRequested,
        ...updateFields
      } = req.body;
      if (commentBody && req.actor.type === "agent") {
        await assertAgentInteraction(db, { companyId: existing.companyId, actorAgentId: req.actor.agentId,
          operation: "comment", issueId: existing.id, texts: [commentBody] });
      }
      await assertAgentInteraction(db, { companyId: existing.companyId,
        actorAgentId: req.actor.type === "agent" ? req.actor.agentId : null, operation: "mention", issueId: existing.id,
        texts: [
          ...(updateFields.title !== undefined && updateFields.title !== existing.title ? [updateFields.title] : []),
          ...(updateFields.description !== undefined && updateFields.description !== existing.description ? [updateFields.description ?? ""] : []),
        ],
      });
      // Board users move tasks to any depth. An agent move into a child is
      // placed beside it, and an agent move of a task with children is skipped,
      // both with a notice instead of an error.
      // The service places the move again and rejects it if the tree changed
      // after this check (`expectedParentId`); it also keeps the requested
      // parent as the privacy source when the move is placed beside it.
      const parentDepthPolicy: IssueParentDepthPolicy = req.actor.type === "board" ? "allow_nested" : "flatten";
      let parentAdjusted: IssueParentAdjustment | null = null;
      let expectedParentId: string | null | undefined;
      if (
        parentDepthPolicy === "flatten" &&
        typeof updateFields.parentId === "string" &&
        updateFields.parentId !== existing.parentId
      ) {
        const requestedParentId = updateFields.parentId;
        const [existingChild] = await db
          .select({ id: issueRows.id })
          .from(issueRows)
          .where(and(eq(issueRows.companyId, existing.companyId), eq(issueRows.parentId, existing.id)))
          .limit(1);
        const currentParent = existingChild && existing.parentId ? await svc.getById(existing.parentId) : null;
        const parentPlan = planParentChange(
          existing,
          await loadRouteParentChain(existing.companyId, requestedParentId),
          requestedParentId,
          Boolean(existingChild),
          currentParent ? { id: currentParent.id, identifier: currentParent.identifier ?? null } : null,
          parentDepthPolicy,
        );
        parentAdjusted = parentPlan.adjustment;
        // `undefined` means the move is skipped; `null` is a valid top-level placement.
        expectedParentId = parentPlan.parentId === undefined ? existing.parentId : parentPlan.parentId;
        if (
          req.actor.type === "agent" &&
          parentPlan.parentId &&
          parentPlan.parentId !== requestedParentId
        ) {
          const placedParent = await svc.getById(parentPlan.parentId);
          if (!placedParent || !(await assertIssueWriteInfluenceAllowed(req, res, placedParent))) {
            if (!res.headersSent) res.status(404).json({ error: "Parent issue not found" });
            return;
          }
        }
      }
      /** The parent this update will actually write, for checks that depend on it. */
      const plannedParentId = expectedParentId !== undefined ? expectedParentId : updateFields.parentId;
      // Activity records the parent actually written and why it differs from the request.
      const parentAdjustedActivityDetails = parentAdjusted
        ? { parentId: plannedParentId ?? null, requestedParentId: parentAdjusted.requestedParent?.id ?? null, parentAdjusted }
        : {};
    if (req.body.visibility === "private" && !existing.projectId && updateFields.projectId === undefined) {
      const responsibleUserId = existing.responsibleUserId ?? (req.actor.type === "board"
        ? req.actor.userId ?? null
        : req.actor.onBehalfOfUserId ?? null);
      if (!responsibleUserId) {
        res.status(422).json({ error: "Private tasks require a responsible user" });
        return;
      }
      const personalProject = await db.transaction((tx) =>
        ensurePersonalPrivateProject(tx, existing.companyId, responsibleUserId));
      updateFields.projectId = personalProject.id;
    }
    if (updateFields.projectId) {
      const selectedProject = await projectsSvc.getById(updateFields.projectId as string);
      if (!selectedProject || selectedProject.companyId !== existing.companyId) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const projectDecision = await access.decide({
        actor: req.actor,
        action: "project:read",
        resource: { type: "project", companyId: existing.companyId, projectId: selectedProject.id },
      });
      if (!projectDecision.allowed) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
    }
      // Microvac ADR 0030: « Reactivate the project » on a person's update
      // (typically an assignment) resumes a manually paused project first.
      const reactivatedProjectId = (updateFields.projectId as string | null | undefined) ?? existing.projectId;
      if (reactivateProjectRequested === true && req.actor.type === "board" && reactivatedProjectId) {
        await projectPauseService(db).reactivateForTask(reactivatedProjectId, getActorInfo(req).actorId);
      }
      if (existing.conversationAgentId && req.actor.type === "board" && commentBody) {
        throw unprocessable("Send conversation messages through the comments endpoint with a clientRequestId");
      }
      if (
        deferWakeForGoal === true &&
        (!normalizedAssigneeAgentId ||
          Object.keys(req.body).some(
            (key) =>
              ![
                "assigneeAgentId",
                "assigneeUserId",
                "deferWakeForGoal",
              ].includes(key),
          ))
      ) {
        res.status(400).json({
          error:
            "Deferring the goal wake requires an assignment-only agent handoff",
        });
        return;
      }
      if (commentAttachmentIds !== undefined && !commentBody) {
        res.status(400).json({ error: "Attachment ids require a comment" });
        return;
      }
      const watchedPullRequest = pullRequestUrl === undefined ? null : parsePullRequestReference(pullRequestUrl);
      if (pullRequestUrl !== undefined && !watchedPullRequest) {
        res.status(400).json({
          error: "pullRequestUrl must be https://github.com/{owner}/{repo}/pull/{number} or {owner}/{repo}#{number}",
        });
        return;
      }
      const reviewPolicyChangeRequested =
        req.body.reviewPolicy !== undefined &&
        req.body.reviewPolicy !== existing.reviewPolicy;
      const reviewVerdictRequested =
        existing.status === "in_review" &&
        (updateFields.status === "done" || updateFields.status === "cancelled");
      const mcpReviewSensitiveMutation = mcpParticipationChange;
      const reviewPolicySensitiveMutationRequested =
        mcpReviewSensitiveMutation || req.body.reviewPolicy !== undefined ||
        updateFields.status === "done" ||
        updateFields.status === "cancelled";
      if (
        (reviewVerdictRequested || reviewPolicyChangeRequested) &&
        existing.reviewPolicy != null &&
        existing.reviewPolicy !== "anyone"
      ) {
        await assertIssueReviewVerdictActorAllowed(db, {
          issue: existing,
          actor: { type: actor.actorType, id: actor.actorId },
          reviewPolicy: existing.reviewPolicy,
        });
      }
      const shouldCancelActiveRunForCancelledStatus =
        req.actor.source !== "mcp_oauth" && existing.status !== "cancelled" && updateFields.status === "cancelled";
      if (resumeRequested === true && !commentBody) {
        res.status(400).json({ error: "Follow-up intent requires a comment" });
        return;
      }
      if (
        (reopenRequested === true ||
          resumeRequested === true ||
          Array.isArray(req.body.blockedByIssueIds)) &&
        (await assertLowTrustControlPlaneDenied(
          req,
          res,
          existing.companyId,
          existing,
        ))
      ) {
        return;
      }
      if (
        resumeRequested === true &&
        !(await assertExplicitResumeIntentAllowed(req, res, existing, {
          resumeIntent: true,
        }))
      )
        return;
      const agentStatusTransitionRequiresResumeAuthority =
        req.actor.type === "agent" &&
        typeof updateFields.status === "string" &&
        updateFields.status !== existing.status &&
        (isBlocked || (isClosed && !isClosedIssueStatus(updateFields.status)));
      if (
        resumeRequested !== true &&
        req.actor.type === "agent" &&
        reopenRequested === true
      ) {
        if (!(await assertExplicitResumeIntentAllowed(req, res, existing)))
          return;
      }
      await assertIssueEnvironmentSelection(
        existing.companyId,
        updateFields.executionWorkspaceSettings?.environmentId,
      );
      const requestedAssigneeAgentId =
        normalizedAssigneeAgentId === undefined
          ? existing.assigneeAgentId
          : normalizedAssigneeAgentId;
      const explicitMoveToTodoRequested =
        reopenRequested || resumeRequested === true;
      const recoveryRelevantSourceMutationRequested =
        req.body.status !== undefined ||
        normalizedAssigneeAgentId !== undefined ||
        req.body.assigneeUserId !== undefined ||
        Array.isArray(req.body.blockedByIssueIds) ||
        req.body.executionPolicy !== undefined ||
        explicitMoveToTodoRequested;
      const activeRecoveryActionBeforeUpdate =
        recoveryRelevantSourceMutationRequested
          ? await recoveryActionsSvc.getActiveForIssue(
              existing.companyId,
              existing.id,
            )
          : null;
      if (recoveryRelevantSourceMutationRequested) {
        await requireRecoveryActionAuthority(
          req,
          existing,
          activeRecoveryActionBeforeUpdate,
          { source: "issue_update" },
        );
        const recoveryRestrictedSourceMutationRequested =
          activeRecoveryActionBeforeUpdate != null &&
          (updateFields.status === "done" ||
            updateFields.status === "cancelled" ||
            normalizedAssigneeAgentId !== undefined ||
            req.body.assigneeUserId !== undefined ||
            (activeExecutionParticipantAgentId(existing) != null &&
              typeof updateFields.status === "string" &&
              updateFields.status !== existing.status));
        if (recoveryRestrictedSourceMutationRequested) {
          await requireRecoverySourceMutationAuthority(req, existing);
        }
      }
      if (
        resumeRequested !== true &&
        agentStatusTransitionRequiresResumeAuthority &&
        !(await assertExplicitResumeIntentAllowed(req, res, existing))
      ) {
        return;
      }
      const scheduledRetryForHumanComment =
        shouldHumanCommentResumeInProgressScheduledRetry({
          hasComment: !!commentBody,
          issueStatus: existing.status,
          assigneeAgentId: requestedAssigneeAgentId,
          actorType: actor.actorType,
        })
          ? await svc.getCurrentScheduledRetry(existing.id)
          : null;
      let shouldResumeInProgressScheduledRetry =
        scheduledRetryForHumanComment?.status === "scheduled_retry" &&
        scheduledRetryForHumanComment.agentId === requestedAssigneeAgentId;
      const assigneeSelfCommentOnTerminal =
        isAssigneeSelfCommentOnTerminalIssue({
          hasCommentBody: !!commentBody,
          resumeRequested: resumeRequested === true,
          issueStatus: existing.status,
          assigneeAgentId: existing.assigneeAgentId,
          actorType: actor.actorType,
          actorId: actor.actorId,
        });
      const effectiveMoveToTodoRequested =
        !assigneeSelfCommentOnTerminal &&
        !(isBlocked && !!commentBody && (await getExecutionBlocker(db, existing.companyId, existing.id))?.workspaceRepairRequired) &&
        (explicitMoveToTodoRequested ||
          (!!commentBody &&
            shouldImplicitlyMoveCommentedIssueToTodo({
              issueStatus: existing.status,
              assigneeAgentId: requestedAssigneeAgentId,
              actorType: actor.actorType,
              actorId: actor.actorId,
              actorRunId: actor.runId,
              checkoutRunId: existing.checkoutRunId,
              executionRunId: existing.executionRunId,
              requestAddsExplicitBlockers:
                Array.isArray(req.body.blockedByIssueIds) &&
                req.body.blockedByIssueIds.length > 0,
            })) ||
          shouldResumeInProgressScheduledRetry);
      const updateReferenceSummaryBefore = titleOrDescriptionChanged
        ? await issueReferencesSvc.listIssueReferenceSummary(existing.id)
        : null;
      const hasUnresolvedFirstClassBlockers =
        isBlocked && effectiveMoveToTodoRequested
          ? (await svc.getDependencyReadiness(existing.id))
              .unresolvedBlockerCount > 0
          : false;
      if (
        resumeRequested === true &&
        isBlocked &&
        hasUnresolvedFirstClassBlockers
      ) {
        res
          .status(409)
          .json({ error: "Issue follow-up blocked by unresolved blockers" });
        return;
      }
      let interruptedRunId: string | null = null;
      const closedExecutionWorkspace =
        await getClosedIssueExecutionWorkspace(existing);
      const isAgentWorkUpdate =
        req.actor.type === "agent" &&
        (Object.keys(updateFields).length > 0 ||
          reviewRequest !== undefined ||
          hiddenAtRaw !== undefined);

      if (
        isAgentWorkUpdate &&
        !(await assertCrossIssueInfluenceWithinRunCap(
          req,
          res,
          existing,
          "update",
        ))
      )
        return;
      if (
        commentBody &&
        !(await assertCrossIssueInfluenceWithinRunCap(
          req,
          res,
          existing,
          "comment",
        ))
      )
        return;

      if (interruptRequested) {
        if (!commentBody) {
          res.status(400).json({
            error: "Interrupt is only supported when posting a comment",
          });
          return;
        }
        if (req.actor.type !== "board") {
          res.status(403).json({
            error:
              "Only board users can interrupt active runs from issue comments",
          });
          return;
        }

        const runToInterrupt = await resolveActiveIssueRun(existing);
        if (runToInterrupt) {
          const cancelled = await heartbeat.cancelRun(
            runToInterrupt.id,
            "Interrupted by board comment",
            operatorInterruptCancelOptions({ issueId: existing.id, actor }),
          );
          if (cancelled) {
            interruptedRunId = cancelled.id;
            await logActivity(db, {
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
          }
        }
      }

      const runToCancelForCancelledStatus =
        shouldCancelActiveRunForCancelledStatus
          ? await resolveActiveIssueRun(existing)
          : null;

      if (hiddenAtRaw !== undefined) {
        updateFields.hiddenAt = hiddenAtRaw ? new Date(hiddenAtRaw) : null;
      }
      if (
        commentBody &&
        effectiveMoveToTodoRequested &&
        (isClosed ||
          (isBlocked && !hasUnresolvedFirstClassBlockers) ||
          shouldResumeInProgressScheduledRetry) &&
        updateFields.status === undefined
      ) {
        updateFields.status = "todo";
      }
      let cancelledScheduledRetryRunId: string | null = null;
      if (
        commentBody &&
        shouldResumeInProgressScheduledRetry &&
        updateFields.status === "todo"
      ) {
        cancelledScheduledRetryRunId =
          await cancelScheduledRetrySupersededByComment({
            scheduledRetryRunId: scheduledRetryForHumanComment?.runId,
            issue: existing,
            actor,
          });
        if (!cancelledScheduledRetryRunId) {
          shouldResumeInProgressScheduledRetry = false;
          if (!explicitMoveToTodoRequested && req.body.status === undefined) {
            delete updateFields.status;
          }
        }
      }
      const previousExecutionPolicy = normalizeStoredIssueExecutionPolicy(
        existing.executionPolicy ?? null,
      );
      if (req.body.executionPolicy !== undefined) {
        const requestedExecutionPolicy = applyActorMonitorScheduledBy(
          normalizeIssueExecutionPolicy(req.body.executionPolicy),
          actor.actorType,
        );
        // MON-1902: substitution below arms a watch plan (a DB write) as a
        // side effect of a plain monitor-pr request. Gate on monitor-manage
        // authorization for the *requested* policy before calling it, so an
        // actor who cannot manage this issue's monitor never causes that
        // write, even though the later, authoritative assertCanManageIssueMonitor
        // call (after substitution) still re-checks the substituted policy.
        //
        // The substitution below reads the project's CURRENT default watch
        // plan template, not just the request body: it can still write even
        // when requestedExecutionPolicy is textually identical to
        // previousExecutionPolicy, if a default template appeared or changed
        // on the project between the previous PATCH and this one (security
        // review on PR #435). So the pre-check must not be skipped merely
        // because monitorPoliciesEqual is true: force it whenever the
        // requested policy is one substituteDefaultWatchPlanTemplate can act
        // on at all (a plain github_pr_checks monitor on a project), in
        // addition to the "policy actually changed" case.
        const requestedMonitorMaySubstitute =
          requestedExecutionPolicy?.monitor?.kind === GITHUB_PR_CHECKS_MONITOR_KIND &&
          !!existing.projectId;
        await assertCanManageIssueMonitor(
          access,
          req,
          existing.companyId,
          existing.assigneeAgentId,
          requestedMonitorMaySubstitute ||
            monitorPoliciesEqual(previousExecutionPolicy, requestedExecutionPolicy) === false,
        );
        // MON-1815 (ADR 0037 "Templates"): a plain monitor-pr arm on a
        // project with a default watch plan template is substituted
        // server-side for that template's watch_plan monitor. Every other
        // policy (no monitor, a different kind, no default template) is
        // returned unchanged.
        updateFields.executionPolicy = await substituteDefaultWatchPlanTemplate(db, {
          companyId: existing.companyId,
          projectId: existing.projectId,
          issueId: existing.id,
          policy: requestedExecutionPolicy,
        });
      }
      const nextExecutionPolicy =
        updateFields.executionPolicy !== undefined
          ? (updateFields.executionPolicy as NormalizedExecutionPolicy | null)
          : previousExecutionPolicy;
      if (normalizedAssigneeAgentId !== undefined) {
        updateFields.assigneeAgentId = normalizedAssigneeAgentId;
      }
      const monitorChanged =
        monitorPoliciesEqual(previousExecutionPolicy, nextExecutionPolicy) ===
        false;
      await assertCanManageIssueMonitor(
        access,
        req,
        existing.companyId,
        existing.assigneeAgentId,
        req.body.executionPolicy !== undefined && monitorChanged,
      );
      // Shared with the create, child-create and decomposition routes and
      // prepareIssueMonitorUpdate (server/src/services/issue-monitors.ts):
      // same CI-guard decision, single nextCheckAt capture, clone
      // compatibility and agent external-monitor limits applied to the same
      // consumed snapshot, so this PATCH entry point cannot diverge from the
      // others (MON-1897). Runs on the policy produced by the template
      // substitution above, not the raw request body, so the guard and
      // normalization see exactly what is about to be persisted.
      let composedNextExecutionPolicy = nextExecutionPolicy;
      if (req.body.executionPolicy !== undefined && monitorChanged) {
        const { monitor: composedMonitor } = composeIssueMonitorPolicy(
          nextExecutionPolicy?.monitor ?? null,
          req.actor,
        );
        composedNextExecutionPolicy = composedMonitor
          ? { ...(nextExecutionPolicy as NormalizedExecutionPolicy), monitor: composedMonitor }
          : nextExecutionPolicy;
        updateFields.executionPolicy = composedNextExecutionPolicy;
      }

      const transition: ReturnType<typeof applyIssueExecutionPolicyTransition> = expectedStatusVersion !== undefined
        ? { patch: {} }
        : applyIssueExecutionPolicyTransition({
        issue: existing,
        policy: composedNextExecutionPolicy,
        previousPolicy: previousExecutionPolicy,
        requestedStatus:
          typeof updateFields.status === "string"
            ? updateFields.status
            : undefined,
        requestedAssigneePatch: {
          assigneeAgentId: normalizedAssigneeAgentId,
          assigneeUserId:
            req.body.assigneeUserId === undefined
              ? undefined
              : (req.body.assigneeUserId as string | null),
        },
        actor: {
          agentId: actor.agentId ?? null,
          userId: actor.actorType === "user" ? actor.actorId : null,
        },
        allowBoardOverride: req.actor.type === "board" && req.actor.source !== "mcp_oauth",
        commentBody,
        reviewRequest: reviewRequest === undefined ? undefined : reviewRequest,
        monitorExplicitlyUpdated:
          req.body.executionPolicy !== undefined && monitorChanged,
      });
      const decisionId = transition.decision ? randomUUID() : null;
      if (decisionId) {
        const nextExecutionState = transition.patch.executionState;
        if (!nextExecutionState || typeof nextExecutionState !== "object") {
          throw new Error(
            "Execution policy decision patch is missing executionState",
          );
        }
        transition.patch.executionState = {
          ...nextExecutionState,
          lastDecisionId: decisionId,
        };
      }
      if (expectedExecutionPolicy !== undefined && (
        (transition.patch.status !== undefined && transition.patch.status !== existing.status) ||
        (transition.patch.assigneeAgentId !== undefined && transition.patch.assigneeAgentId !== existing.assigneeAgentId) ||
        (transition.patch.assigneeUserId !== undefined && transition.patch.assigneeUserId !== existing.assigneeUserId)
      )) {
        throw unprocessable("Snapshot-guarded policy updates cannot change task status or ownership");
      }
      Object.assign(updateFields, transition.patch);
      let deferredNativeStageApproval = false;
      if (nativeStageApproval === "defer_final_status") {
        // Only the final stage's approval is deferred. Anything else this
        // request would do (an intermediate approval that hands the task to the
        // next participant, or no decision at all) keeps the ordinary refusal.
        const finalApproval = transition.decision?.outcome === "approved" && updateFields.status === "done" &&
          (transition.patch.assigneeAgentId === undefined || transition.patch.assigneeAgentId === existing.assigneeAgentId) &&
          transition.patch.assigneeUserId === undefined;
        if (!finalApproval) throw nativeRunStatusReportedByFinish(req.body.status);
        delete updateFields.status;
        deferredNativeStageApproval = true;
      }

      const nextStatus = updateFields.status ?? existing.status;
      if (!(await assertAgentMayLeaveBlocked(req, res, existing, nextStatus))) return;
      if (updateFields.unblockDescriptor && nextStatus !== "blocked") {
        throw unprocessable("unblockDescriptor requires blocked status");
      }
      const descriptor = updateFields.unblockDescriptor ?? null;
      if (descriptor && typeof descriptor === "object") {
        const owner = descriptor.owner;
        if (
          req.actor.type === "agent" &&
          (owner === "board" || "userId" in owner)
        ) {
          throw forbidden(
            "Agents may only name themselves as an unblock owner",
          );
        }
        if (owner !== "board" && "agentId" in owner) {
          const target = await db
            .select({ id: agents.id })
            .from(agents)
            .where(
              and(
                eq(agents.id, owner.agentId),
                eq(agents.companyId, existing.companyId),
              ),
            )
            .limit(1)
            .then((rows) => rows[0] ?? null);
          if (!target)
            throw unprocessable(
              "Unblock owner agent must belong to the issue company",
            );
          if (
            req.actor.type === "agent" &&
            req.actor.agentId !== owner.agentId
          ) {
            throw forbidden(
              "Agents may only name themselves as an unblock owner",
            );
          }
        } else if (owner !== "board" && "userId" in owner) {
          const member = await db
            .select({ id: companyMemberships.id })
            .from(companyMemberships)
            .where(
              and(
                eq(companyMemberships.companyId, existing.companyId),
                eq(companyMemberships.principalType, "user"),
                eq(companyMemberships.principalId, owner.userId),
                eq(companyMemberships.status, "active"),
              ),
            )
            .limit(1)
            .then((rows) => rows[0] ?? null);
          if (!member)
            throw unprocessable(
              "Unblock owner user must be an active company member",
            );
        }
      }
      const enteringBlocked =
        existing.status !== "blocked" && updateFields.status === "blocked";
      if (enteringBlocked) {
        const requestedBlockerIds = Array.isArray(req.body.blockedByIssueIds)
          ? [...new Set(req.body.blockedByIssueIds as string[])]
          : null;
        const hasUnresolvedBlocker = requestedBlockerIds
          ? requestedBlockerIds.length > 0 &&
            (await db
              .select({ id: issueRows.id })
              .from(issueRows)
              .where(
                and(
                  eq(issueRows.companyId, existing.companyId),
                  inArray(issueRows.id, requestedBlockerIds),
                  notInArray(issueRows.status, ["done", "cancelled"]),
                ),
              )
              .limit(1)
              .then((rows) => rows.length > 0))
          : (await svc.getDependencyReadiness(existing.id))
              .unresolvedBlockerCount > 0;
        const [pendingInteraction, pendingApproval] = await Promise.all([
          db
            .select({ id: issueThreadInteractions.id })
            .from(issueThreadInteractions)
            .where(
              and(
                eq(issueThreadInteractions.companyId, existing.companyId),
                eq(issueThreadInteractions.issueId, existing.id),
                eq(issueThreadInteractions.status, "pending"),
                activeIssueInteractionCondition(),
              ),
            )
            .limit(1)
            .then((rows) => rows[0] ?? null),
          db
            .select({ id: approvals.id })
            .from(issueApprovals)
            .innerJoin(approvals, eq(issueApprovals.approvalId, approvals.id))
            .where(
              and(
                eq(issueApprovals.companyId, existing.companyId),
                eq(issueApprovals.issueId, existing.id),
                eq(approvals.status, "pending"),
              ),
            )
            .limit(1)
            .then((rows) => rows[0] ?? null),
        ]);
        if (
          !hasUnresolvedBlocker &&
          !pendingInteraction &&
          !pendingApproval &&
          !descriptor
        ) {
          res.status(422).json({
            error:
              "Entering blocked requires unresolved blockers, a pending interaction/approval, or unblockDescriptor",
          });
          return;
        }
      }
      if (
        reviewRequest !== undefined &&
        transition.patch.executionState === undefined
      ) {
        const existingExecutionState = parseIssueExecutionState(
          existing.executionState,
        );
        if (
          !existingExecutionState ||
          existingExecutionState.status !== "pending"
        ) {
          if (reviewRequest !== null) {
            res.status(422).json({
              error:
                "reviewRequest requires an active review or approval stage",
            });
            return;
          }
        } else {
          updateFields.executionState = {
            ...existingExecutionState,
            reviewRequest,
          };
        }
      }

      const reviewInteractionId = await assertInReviewReviewPath({
        existing,
        updateFields,
        actorType: actor.actorType,
        actorId: actor.actorId,
        actorAgentId: actor.agentId,
        actorRunId: actor.runId,
        reviewInteractionId: requestedReviewInteractionId,
      });
      const enteringReviewRequested =
        existing.status !== "in_review" && updateFields.status === "in_review";
      const persistReviewActivityTransactionally =
        enteringReviewRequested || Boolean(reviewInteractionId);

      const nextAssigneeAgentId =
        updateFields.assigneeAgentId === undefined
          ? existing.assigneeAgentId
          : (updateFields.assigneeAgentId as string | null);
      const nextAssigneeUserId =
        updateFields.assigneeUserId === undefined
          ? existing.assigneeUserId
          : (updateFields.assigneeUserId as string | null);
      const assigneeWillChange =
        nextAssigneeAgentId !== existing.assigneeAgentId ||
        nextAssigneeUserId !== existing.assigneeUserId;
      const checkedExecutionLock = await assertAgentStatusChangeKeepsLiveRunBound(req, existing, {
        requestedStatus: updateFields.status,
        assigneeWillChange,
        stopsGoalOnCompletion: true,
        refreshLock: true,
      });
      const isAgentReturningIssueToCreator =
        req.actor.type === "agent" &&
        !!req.actor.agentId &&
        existing.assigneeAgentId === req.actor.agentId &&
        nextAssigneeAgentId === null &&
        typeof nextAssigneeUserId === "string" &&
        !!existing.createdByUserId &&
        nextAssigneeUserId === existing.createdByUserId;

      if (assigneeWillChange && actor.actorType === "agent" &&
          existing.assigneeAgentId === actor.agentId && updateFields.status === "in_review" &&
          await hasQueuedInteractionResponse(db, existing.companyId, existing.id, existing.assigneeAgentId)) {
        throw conflict("The user already responded. Keep the current assignee so the queued response can continue after this run.", {
          code: "interaction_response_queued",
        });
      }
      if (assigneeWillChange && !transition.workflowControlledAssignment) {
        if (!isAgentReturningIssueToCreator) {
          await assertCanAssignTasks(req, existing.companyId, {
            issueId: existing.id,
            projectId: await resolveAssignmentProjectId({
              companyId: existing.companyId,
              projectId:
                updateFields.projectId === undefined
                  ? existing.projectId
                  : (updateFields.projectId as string | null | undefined),
              parentIssueId: (plannedParentId === undefined
                ? existing.parentId
                : plannedParentId) as string | null | undefined,
            }),
            parentIssueId: (plannedParentId === undefined
              ? existing.parentId
              : plannedParentId) as string | null | undefined,
            assigneeAgentId: nextAssigneeAgentId,
            assigneeUserId: nextAssigneeUserId,
          });
        }
      }

      // Only this request may finish a mutation that intentionally stops its
      // own run (for example handing work to a signoff reviewer).
      const issueMutationStopId = randomUUID();
      if (req.actor.source !== "mcp_oauth" && assigneeWillChange && existing.assigneeAgentId) {
        await stopRunnerGoalForOwnershipChange({
          companyId: existing.companyId,
          issueId: existing.id,
          agentId: existing.assigneeAgentId,
        });
        const runToStopForReassignment = await resolveActiveIssueRun(existing) ??
          await resolveQueuedOutgoingAssigneeRun(existing);
        // The run handing its own task to a person finishes its turn instead of
        // cancelling itself. Native and legacy alike: the reassignment clears
        // the execution lock, the native tool binding and finalizer stop acting
        // for a task the run no longer owns, and later REST mutations from the
        // outgoing run are rejected (assertHandedOffRunTaskOwnership).
        const isHumanSelfHandoff =
          req.actor.type === "agent" &&
          req.actor.source === "agent_jwt" &&
          nextAssigneeAgentId === null &&
          typeof nextAssigneeUserId === "string" &&
          req.actor.agentId === existing.assigneeAgentId &&
          (runToStopForReassignment?.runtimeMode === "legacy" || runToStopForReassignment?.runtimeMode === "native") &&
          runToStopForReassignment.id === req.actor.runId &&
          runToStopForReassignment.agentId === req.actor.agentId &&
          runToStopForReassignment.companyId === existing.companyId &&
          runToStopForReassignment.contextSnapshot?.issueId === existing.id;
        // Record the native hand-off on the run before the task changes, so the
        // run's terminal fence accepts the task it gave away. A failed update
        // leaves the record unused: the fence also requires the person to own it.
        if (isHumanSelfHandoff && runToStopForReassignment.runtimeMode === "native" &&
            !await recordNativeHumanSelfHandoff(db, { companyId: existing.companyId, runId: runToStopForReassignment.id,
              agentId: runToStopForReassignment.agentId, issueId: existing.id, assigneeUserId: nextAssigneeUserId as string })) {
          // The run is no longer the running native run of this task: do not
          // save an assignment its own terminal fence would then refuse.
          throw conflict("The run handing off this task is no longer running it. Read the task again and retry.", {
            code: "native_self_handoff_run_changed",
            runId: runToStopForReassignment.id,
          });
        }
        if (runToStopForReassignment && !isHumanSelfHandoff) {
          let cancelled: Awaited<ReturnType<typeof heartbeat.cancelRun>> = null;
          try {
            cancelled = await heartbeat.cancelRun(
              runToStopForReassignment.id,
              "Cancelled before issue reassignment",
              {
                errorCode: "issue_reassigned",
                suppressImmediateRecovery: true,
                resultJson: { reassignmentStopConfirmed: true, issueMutationStopId },
                eventMessage: "run cancelled before issue reassignment",
                eventPayload: { issueId: existing.id },
              },
            );
          } catch (error) {
            // The durable Stop intent is committed; only its remote owner's
            // acknowledgement is outstanding. Settle below like any pending Stop.
            if (!(error instanceof HttpError && parseObject(error.details).code === "native_stop_pending")) throw error;
          }
          if (!cancelled || cancelled.status !== "cancelled") {
            // A native Stop can outlast this request. Once its durable fence is
            // committed the stop will complete, so apply the reassignment now:
            // the new assignee's wake defers behind the stopping run and is
            // promoted when it releases the issue. Refusing here would stop the
            // work but drop the reassignment. A run that already finished on its
            // own needs no stop. A failed native run may still own a same-run
            // retry, so it keeps requiring a confirmed stop.
            // Read the server-owned Stop fence through the bounded evidence projection,
            // which is available even where the presentation projection hides resultJson.
            const current = await heartbeat.getRun(runToStopForReassignment.id, { includeExecutionEvidence: true });
            const finishedWithoutRetry = Boolean(current) && (
              ["succeeded", "cancelled", "timed_out", "interrupted"].includes(current!.status) ||
              (current!.status === "failed" && current!.runtimeMode !== "native"));
            const stopDurablyRequested = current?.runtimeMode === "native" &&
              ["running", "queued"].includes(current.status) &&
              parseObject(current.resultJson).reassignmentStopRequested === true;
            if (!finishedWithoutRetry && !stopDurablyRequested) {
              throw conflict(
                "The active agent run could not be stopped before reassignment",
                {
                  code: "runner_goal_reassignment_stop_unconfirmed",
                  runId: runToStopForReassignment.id,
                },
              );
            }
          }
          interruptedRunId = runToStopForReassignment.id;
        }
      }

      const terminalizingIssue =
        typeof updateFields.status === "string" &&
        updateFields.status !== existing.status &&
        isClosedIssueStatus(updateFields.status);
      if (
        req.actor.source !== "mcp_oauth" && !assigneeWillChange &&
        terminalizingIssue &&
        existing.assigneeAgentId
      ) {
        const goalStopAction = await stopRunnerGoalForOwnershipChange({
          companyId: existing.companyId,
          issueId: existing.id,
          agentId: existing.assigneeAgentId,
        });
        const runToStopForTerminalization = goalStopAction ||
          (req.actor.type === "board" && existing.executionRunId)
          ? await resolveActiveIssueRun(existing)
          : null;
        // Closing a native task revokes its tool binding. Retire the board's
        // active executor before releasing that binding, even without a goal.
        const mustStopNativeRun = req.actor.type === "board" &&
          runToStopForTerminalization?.runtimeMode === "native";
        if (runToStopForTerminalization && (goalStopAction || mustStopNativeRun)) {
          const cancelled = await heartbeat.cancelRun(
            runToStopForTerminalization.id,
            "Cancelled before issue terminalization",
            {
              errorCode: "issue_terminalized",
              resultJson: {
                terminalizationStopConfirmed: true,
                issueMutationStopId,
                ...(actor.actorType === "user" ? {
                  cancelledByActorType: "user",
                  cancelledByUserId: actor.actorId,
                } : {}),
              },
              eventMessage: "run cancelled before issue terminalization",
              eventPayload: {
                issueId: existing.id,
                status: updateFields.status,
              },
            },
          );
          if (!cancelled || cancelled.status !== "cancelled") {
            throw conflict(
              "The active agent run could not be stopped before terminalizing the issue",
              {
                code: "runner_goal_terminalization_stop_unconfirmed",
                runId: runToStopForTerminalization.id,
              },
            );
          }
          interruptedRunId = cancelled.id;
        }
      }

      const nextParentId =
        plannedParentId === undefined
          ? existing.parentId
          : (plannedParentId as string | null);
      const shouldRelayStop =
        Boolean(nextParentId) &&
        existing.status !== updateFields.status &&
        (updateFields.status === "blocked" ||
          updateFields.status === "cancelled") &&
        (await directParentReportDisabledForIssue({
          companyId: existing.companyId,
          projectId:
            updateFields.projectId === undefined
              ? existing.projectId
              : (updateFields.projectId as string | null),
          executionPolicy:
            updateFields.executionPolicy === undefined
              ? existing.executionPolicy
              : updateFields.executionPolicy,
          assigneeAgentId: nextAssigneeAgentId,
          checkoutRunId: existing.checkoutRunId,
          executionRunId: existing.executionRunId,
        }));
      const stopRelayResult: {
        value: Awaited<ReturnType<typeof svc.addStopRelayCommentIfNeeded>>;
      } = { value: null };
      const postCommitActivityPublications: ActivityPublication[] = [];
      const postCommitIssueActions: IssuePostCommitAction[] = [];
      const issueUpdateData = {
        ...updateFields,
        ...(updateFields.parentId !== undefined ? { parentDepthPolicy } : {}),
        ...(expectedParentId !== undefined ? { expectedParentId } : {}),
        workspaceSelectionActor: req.actor,
        expectedExecutionPolicy,
        expectedStatusVersion,
        ...(checkedExecutionLock ? { expectedExecutionLock: checkedExecutionLock } : {}),
        actorAgentId: actor.agentId ?? null,
        actorRunId: actor.agentId ? actor.runId : null,
        actorRunStopId: actor.agentId && interruptedRunId === actor.runId ? issueMutationStopId : null,
        actorUserId: actor.actorType === "user" ? actor.actorId : null,
      };
      const shouldCollectCompletionPublication =
        actor.actorType === "user" &&
        existing.status !== "done" &&
        updateFields.status === "done";
      const shouldCollectTerminalIssueActions =
        updateFields.status === "done" || updateFields.status === "cancelled";
      const updateIssue = (tx?: Parameters<typeof svc.update>[2]) => {
        if (tx) {
          if (shouldCollectCompletionPublication) {
            return svc.update(
              id,
              issueUpdateData,
              tx,
              postCommitActivityPublications,
              postCommitIssueActions,
            );
          }
          return shouldCollectTerminalIssueActions
            ? svc.update(
                id,
                issueUpdateData,
                tx,
                undefined,
                postCommitIssueActions,
              )
            : svc.update(id, issueUpdateData, tx);
        }
        return shouldCollectCompletionPublication
          ? svc.update(id, issueUpdateData, db, postCommitActivityPublications)
          : svc.update(id, issueUpdateData);
      };
      const assertLockedReviewPolicyAllowsMutation = async (
        tx: Parameters<typeof svc.update>[2],
      ) => {
        const lockedExisting = await svc.getByIdForUpdate(id, tx);
        if (!lockedExisting) return false;
        if (mcpReviewSensitiveMutation) await assertMcpTaskParticipation(tx ?? db, lockedExisting);
        const lockedPolicyChangeRequested =
          req.body.reviewPolicy !== undefined &&
          req.body.reviewPolicy !== lockedExisting.reviewPolicy;
        // A deferred native approval is still a review verdict even though
        // its status write is left to the run's finish report.
        const lockedReviewVerdictRequested =
          lockedExisting.status === "in_review" &&
          (updateFields.status === "done" ||
            updateFields.status === "cancelled" ||
            deferredNativeStageApproval);
        if (
          (lockedReviewVerdictRequested || lockedPolicyChangeRequested) &&
          lockedExisting.reviewPolicy != null &&
          lockedExisting.reviewPolicy !== "anyone"
        ) {
          await assertIssueReviewVerdictActorAllowed(tx as unknown as Db, {
            issue: lockedExisting,
            actor: { type: actor.actorType, id: actor.actorId },
            reviewPolicy: lockedExisting.reviewPolicy,
          });
        }
        return true;
      };
      const persistReviewTransitionActivity = async (
        tx: Parameters<typeof svc.update>[2],
        updated: NonNullable<Awaited<ReturnType<typeof svc.update>>>,
      ) => {
        if (!persistReviewActivityTransactionally) return;
        const changes = updated.changes ?? {};
        const previous = Object.fromEntries(
          Object.entries(changes).map(([key, change]) => [key, change.from]),
        );
        await logActivity(
          tx as unknown as Db,
          {
            companyId: updated.companyId,
            actorType: actor.actorType,
            actorId: actor.actorId,
            agentId: actor.agentId,
            runId: actor.runId,
            agentApiKeyId: actor.agentApiKeyId,
            responsibleUserIdOverride: authenticatedActorResponsibleUserId(req),
            action: "issue.updated",
            entityType: "issue",
            entityId: updated.id,
            details: {
              ...updateFields,
              ...parentAdjustedActivityDetails,
              identifier: updated.identifier,
              authorizationReason: issueMutationAuthorizationReason,
              changes,
              ...(reviewInteractionId ? { reviewInteractionId } : {}),
              ...(commentBody ? { source: "comment" } : {}),
              ...(resumeRequested === true
                ? { resumeIntent: true, followUpRequested: true }
                : {}),
              ...(interruptedRunId ? { interruptedRunId } : {}),
              _previous: Object.keys(changes).length > 0 ? previous : undefined,
            },
          },
          postCommitActivityPublications,
        );
      };
      // Reopen the closed isolated workspace only after every access, validation,
      // and policy gate passes, and just before the update persists. A rejected
      // update must not rebuild and republish the workspace as active, because the
      // issue stays terminal and the reaper then skips the leaked workspace.
      let reopenedWorkspace: Pick<ExecutionWorkspace, "id"> | null = null;
      let reopenedGeneration: number | null = null;
      if (closedExecutionWorkspace && (commentBody || isAgentWorkUpdate)) {
        const reopenOutcome =
          await reopenClosedIssueExecutionWorkspaceOrRespond(
            req,
            res,
            existing,
            closedExecutionWorkspace,
            { deferForOtherTask: true },
          );
        if (reopenOutcome === null) {
          return;
        }
        // Install the guard only when this request set the reopen-pending flag. A
        // concurrent request that found the workspace already open must not clear
        // the flag that the actual reopener still owns.
        if (reopenOutcome.outcome === "reopened") {
          reopenedWorkspace = closedExecutionWorkspace;
          reopenedGeneration = reopenOutcome.generation;
        }
      }
      let issue: Awaited<ReturnType<typeof svc.update>>;
      // Clear the reopen-pending flag if this update leaves the issue terminal, so
      // the rebuilt worktree does not leak. The guard reads `issue` when the
      // response ends, so it also covers a null return and a thrown error. It clears
      // only the fence this request installed, keyed by its generation.
      guardReopenedWorkspaceConsumption({
        req,
        res,
        issue: existing,
        workspace: reopenedWorkspace,
        generation: reopenedGeneration,
        finalIssueStatus: () => issue?.status,
      });
      const decision =
        transition.decision && decisionId ? transition.decision : null;
      let transactionalComment: Awaited<ReturnType<typeof svc.addComment>> | null =
        null;
      const commentWithAdapterOverrides = Boolean(
        commentBody && updateFields.assigneeAdapterOverrides !== undefined,
      );
      const agentCommentUpdate = Boolean(commentBody && actor.actorType === "agent");
      const transactionalCommentSourceTrust = commentAttachmentIds?.length || commentWithAdapterOverrides || agentCommentUpdate
        ? await sourceTrustForActorWrite(existing, actor)
        : undefined;
      const shouldUseTransactionalIssueUpdate =
        Boolean(commentAttachmentIds?.length) ||
        agentCommentUpdate ||
        commentWithAdapterOverrides ||
        Boolean(decision) ||
        shouldRelayStop ||
        persistReviewActivityTransactionally ||
        reviewPolicySensitiveMutationRequested;
      try {
        if (shouldUseTransactionalIssueUpdate) {
          issue = await db.transaction(async (tx) => {
            if (agentCommentUpdate && existing.conversationAgentId && existing.conversationAgentId !== actor.agentId) {
              // Acquire the company privacy-tree lock before assertAgentInteraction
              // locks the destination conversation row so concurrent peer PATCH and
              // POST comment requests follow the same global lock order.
              await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`issue-privacy-tree:${existing.companyId}`}, 0))`);
            }
            if (agentCommentUpdate) await assertAgentInteraction(tx, {
              companyId: existing.companyId, actorAgentId: actor.agentId,
              operation: "comment", issueId: id, texts: [commentBody], lock: true,
            });
            if (
              reviewPolicySensitiveMutationRequested &&
              !(await assertLockedReviewPolicyAllowsMutation(tx))
            )
              return null;
            const updated = await updateIssue(tx);
            if (!updated) return null;
            if (commentAttachmentIds?.length || commentWithAdapterOverrides || agentCommentUpdate) {
              // Adapter settings, reassignment, comment and upload binding commit together.
              // A failed comment or invalid receipt rolls back the issue update.
              transactionalComment = await svc.addComment(
                id,
                commentBody,
                {
                  agentId: actor.agentId ?? undefined,
                  userId:
                    actor.actorType === "user" ? actor.actorId : undefined,
                  runId: actor.runId,
                  onBehalfOfUserId: authenticatedActorResponsibleUserId(req),
                },
                {
                  attachmentIds: commentAttachmentIds,
                  clientRequestId: actor.actorType === "user" ? commentClientRequestId : undefined,
                  mirrorToSlack: actor.actorType === "user",
                  authorizationReason: issueMutationAuthorizationReason,
                  sourceTrust: transactionalCommentSourceTrust,
                },
                tx,
              );
              if (actor.actorType === "user" && updated.assigneeAgentId && !["backlog", "done", "cancelled"].includes(updated.status)) await enqueueFastResponse(tx as unknown as Db, {
                companyId: updated.companyId, issueId: updated.id, agentId: updated.assigneeAgentId, responsibleUserId: actor.actorId,
                sourceCommentId: transactionalComment.id, sourceKey: `comment:${transactionalComment.id}`, acceptedAt: new Date(transactionalComment.createdAt),
              });
            }

            if (decision && decisionId) {
              await tx.insert(issueExecutionDecisions).values({
                id: decisionId,
                companyId: updated.companyId,
                issueId: updated.id,
                stageId: decision.stageId,
                stageType: decision.stageType,
                actorAgentId: actor.agentId ?? null,
                actorUserId: actor.actorType === "user" ? actor.actorId : null,
                outcome: decision.outcome,
                body: decision.body,
                createdByRunId: actor.runId ?? null,
              });
            }

            if (shouldRelayStop) {
              stopRelayResult.value = await svc.addStopRelayCommentIfNeeded(
                updated,
                tx,
              );
            }

            await persistReviewTransitionActivity(tx, updated);

            return updated;
          });
        } else {
          issue = await updateIssue();
        }
      } catch (err) {
        if (err instanceof HttpError && err.status === 422) {
          logger.warn(
            {
              issueId: id,
              companyId: existing.companyId,
              assigneePatch: {
                assigneeAgentId:
                  normalizedAssigneeAgentId === undefined
                    ? "__omitted__"
                    : normalizedAssigneeAgentId,
                assigneeUserId:
                  req.body.assigneeUserId === undefined
                    ? "__omitted__"
                    : req.body.assigneeUserId,
              },
              currentAssignee: {
                assigneeAgentId: existing.assigneeAgentId,
                assigneeUserId: existing.assigneeUserId,
              },
              error: err.message,
              details: err.details,
            },
            "issue update rejected with 422",
          );
        }
        throw err;
      }
      if (!issue) {
        res.status(404).json({ error: "Issue not found" });
        return;
      }
      for (const publication of postCommitActivityPublications)
        publishActivity(publication);
      await flushIssuePostCommitActions(postCommitIssueActions);

      if (enteringBlocked) {
        const blockedIssue = issue;
        let ownerNotifiedAt: Date | null = null;
        await deliverAgentUnblockNotification({
          issue: blockedIssue,
          wakeup: heartbeat.wakeup,
          markNotified: async (blockedOwnerNotifiedAt) => {
            ownerNotifiedAt = blockedOwnerNotifiedAt;
          },
        });
        if (ownerNotifiedAt) {
          await db
            .update(issueRows)
            .set({ blockedOwnerNotifiedAt: ownerNotifiedAt })
            .where(
              and(
                eq(issueRows.id, blockedIssue.id),
                eq(issueRows.companyId, blockedIssue.companyId),
              ),
            );
          issue = { ...blockedIssue, blockedOwnerNotifiedAt: ownerNotifiedAt };
        }
      }

      let cancelledStatusRunId: string | null = null;
      if (
        runToCancelForCancelledStatus &&
        runToCancelForCancelledStatus.id !== interruptedRunId
      ) {
        try {
          const cancelled = await heartbeat.cancelRun(
            runToCancelForCancelledStatus.id,
          );
          if (cancelled) {
            cancelledStatusRunId = cancelled.id;
            await logActivity(db, {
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
                source: "issue_status_cancelled",
                issueId: existing.id,
              },
            });
          }
        } catch (err) {
          logger.warn(
            {
              err,
              issueId: existing.id,
              runId: runToCancelForCancelledStatus.id,
            },
            "failed to cancel run for cancelled issue",
          );
          await logActivity(db, {
            companyId: existing.companyId,
            actorType: actor.actorType,
            actorId: actor.actorId,
            agentId: actor.agentId,
            runId: actor.runId,
            agentApiKeyId: actor.agentApiKeyId,
            action: "heartbeat.cancel_failed",
            entityType: "heartbeat_run",
            entityId: runToCancelForCancelledStatus.id,
            issueId: existing.id,
            details: { source: "issue_status_cancelled", issueId: existing.id },
          });
        }
      }

      if (req.body.assigneeAgentId !== undefined) {
        await retainBacklogHumanAssignment(db, issue, actor);
      }

      if (titleOrDescriptionChanged) {
        await issueReferencesSvc.syncIssue(issue.id);
        await externalObjectsSvc.syncIssueSafely(issue.id);
      }
      const updateReferenceSummaryAfter = titleOrDescriptionChanged
        ? await issueReferencesSvc.listIssueReferenceSummary(issue.id)
        : null;
      const updateReferenceDiff =
        updateReferenceSummaryBefore && updateReferenceSummaryAfter
          ? issueReferencesSvc.diffIssueReferenceSummary(
              updateReferenceSummaryBefore,
              updateReferenceSummaryAfter,
            )
          : null;
      let issueResponse: typeof issue & {
        blockedBy?: unknown;
        blocks?: unknown;
        activeRecoveryAction?: unknown;
      relatedWork?: unknown;
        referencedIssueIdentifiers?: string[];
      } = issue;
      let updatedRelations: Awaited<
        ReturnType<typeof svc.getRelationSummaries>
      > | null = null;
      if (issue && Array.isArray(req.body.blockedByIssueIds)) {
        updatedRelations = await svc.getRelationSummaries(issue.id);
      const visibleUpdatedRelations = await redactIssueRelationEdges(req, issue.companyId, updatedRelations);
        issueResponse = {
          ...issue,
          blockedByIssueIds:
          issue.blockedByIssueIds ?? [...new Set(req.body.blockedByIssueIds as string[])].sort(),
        blockedBy: visibleUpdatedRelations.blockedBy,
        blocks: visibleUpdatedRelations.blocks,
        };
      }
      await routinesSvc.syncRunStatusForIssue(issue.id);

      if (actor.runId) {
        await heartbeat
          .reportRunActivity(actor.runId)
          .catch((err) =>
            logger.warn(
              { err, runId: actor.runId },
              "failed to clear detached run warning after issue activity",
            ),
          );
      }

      // Use the service's row-lock-backed receipt as the activity source of truth.
      // Requested fields alone miss server-side effects such as cleared run locks,
      // status timestamps, goal fallback, and normalized relation arrays.
      const issueChanges = issue.changes ?? {};
      const previous: Record<string, unknown> = Object.fromEntries(
        Object.entries(issueChanges).map(([key, change]) => [key, change.from]),
      );
      const hasFieldChanges = Object.keys(issueChanges).length > 0;
      let workspaceChange = null;
      if (hasIssueWorkspaceAuditChange(previous)) {
        try {
          workspaceChange = await buildIssueWorkspaceChangeActivityDetails(
            db,
            issue.companyId,
            existing,
            issue,
          );
        } catch (err) {
          logger.warn(
            { err, issueId: issue.id },
            "failed to enrich issue workspace change activity details",
          );
          const fallbackNames = emptyWorkspaceNameMaps();
          workspaceChange = {
            from: summarizeIssueWorkspaceForActivity(existing, fallbackNames),
            to: summarizeIssueWorkspaceForActivity(issue, fallbackNames),
          };
        }
      }
      const reopened =
        commentBody &&
        effectiveMoveToTodoRequested &&
        (isClosed || (isBlocked && !hasUnresolvedFirstClassBlockers)) &&
        previous.status !== undefined &&
        issue.status === "todo";
      const reopenFromStatus = reopened ? existing.status : null;
      const scheduledRetrySupersededByComment =
        shouldResumeInProgressScheduledRetry &&
        previous.status !== undefined &&
        existing.status === "in_progress" &&
        issue.status === "todo";
      const statusChangedFromBlockedToTodo =
        existing.status === "blocked" &&
        issue.status === "todo" &&
        (req.body.status !== undefined || reopened);
      const revalidatedRecoveryAction =
        await revalidateActiveSourceRecoveryAfterCommittedWrite({
          issue,
          trigger: "issue_update",
          actor,
          activeRecoveryAction: activeRecoveryActionBeforeUpdate ?? undefined,
          statusChanged: existing.status !== issue.status,
          assigneeChanged:
            existing.assigneeAgentId !== issue.assigneeAgentId ||
            existing.assigneeUserId !== issue.assigneeUserId,
          blockersChanged: Array.isArray(req.body.blockedByIssueIds),
          executionPolicyChanged: req.body.executionPolicy !== undefined,
          monitorChanged,
          resumeRequested: resumeRequested === true,
          reopened,
          blockedToTodoRecovery: statusChangedFromBlockedToTodo,
        });
      if (activeRecoveryActionBeforeUpdate && !revalidatedRecoveryAction) {
        issueResponse = {
          ...issueResponse,
          activeRecoveryAction: null,
        };
      }
      if (!persistReviewActivityTransactionally)
        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          responsibleUserIdOverride: authenticatedActorResponsibleUserId(req),
          action: "issue.updated",
          entityType: "issue",
          entityId: issue.id,
          details: {
            ...updateFields,
            ...parentAdjustedActivityDetails,
            identifier: issue.identifier,
            authorizationReason: issueMutationAuthorizationReason,
            changes: issueChanges,
            ...(reviewInteractionId ? { reviewInteractionId } : {}),
            ...(commentBody ? { source: "comment" } : {}),
            ...(resumeRequested === true
              ? { resumeIntent: true, followUpRequested: true }
              : {}),
            ...(reopened
              ? { reopened: true, reopenedFrom: reopenFromStatus }
              : {}),
            ...(scheduledRetrySupersededByComment
              ? {
                  scheduledRetrySupersededByComment: true,
                  scheduledRetryRunId:
                    scheduledRetryForHumanComment?.runId ?? null,
                  ...(cancelledScheduledRetryRunId
                    ? { cancelledScheduledRetryRunId }
                    : {}),
                }
              : {}),
            ...(interruptedRunId ? { interruptedRunId } : {}),
            ...(cancelledStatusRunId ? { cancelledStatusRunId } : {}),
            ...(workspaceChange ? { workspaceChange } : {}),
            _previous: hasFieldChanges ? previous : undefined,
            ...summarizeIssueReferenceActivityDetails(
              updateReferenceDiff
                ? {
                    addedReferencedIssues:
                      updateReferenceDiff.addedReferencedIssues.map(
                        summarizeIssueRelationForActivity,
                      ),
                    removedReferencedIssues:
                      updateReferenceDiff.removedReferencedIssues.map(
                        summarizeIssueRelationForActivity,
                      ),
                    currentReferencedIssues:
                      updateReferenceDiff.currentReferencedIssues.map(
                        summarizeIssueRelationForActivity,
                      ),
                  }
                : null,
            ),
          },
        });

      if (
        existing.status === "in_progress" &&
        issue.status !== existing.status &&
        issue.status !== "in_progress"
      ) {
        await listSuccessfulRunHandoffStates(db, issue.companyId, [issue.id], {
          hydrateLiveness: false,
        })
          .then(async (handoffStates) => {
            const handoff = handoffStates.get(issue.id);
            if (handoff?.state !== "required") return;
            await logActivity(db, {
              companyId: issue.companyId,
              actorType: actor.actorType,
              actorId: actor.actorId,
              agentId: actor.agentId,
              runId: actor.runId,
              agentApiKeyId: actor.agentApiKeyId,
              action: "issue.successful_run_handoff_resolved",
              entityType: "issue",
              entityId: issue.id,
              details: {
                identifier: issue.identifier,
                sourceRunId: handoff.sourceRunId,
                correctiveRunId: handoff.correctiveRunId,
                resolvedByStatus: issue.status,
              },
            });
          })
          .catch((err) => {
            logger.warn(
              { err, issueId: issue.id },
              "failed to log successful run handoff resolution",
            );
          });
      }

      if (Array.isArray(req.body.blockedByIssueIds)) {
        const previousBlockedByIds = new Set(
          (existingRelations?.blockedBy ?? []).map((relation) => relation.id),
        );
        const nextBlockedByIds = new Set(
          req.body.blockedByIssueIds as string[],
        );
        const addedBlockedByIssueIds = [...nextBlockedByIds].filter(
          (candidate) => !previousBlockedByIds.has(candidate),
        );
        const removedBlockedByIssueIds = [...previousBlockedByIds].filter(
          (candidate) => !nextBlockedByIds.has(candidate),
        );
        const nextBlockedByRelations = updatedRelations?.blockedBy ?? [];
        const previousBlockedByRelations = existingRelations?.blockedBy ?? [];
        if (
          addedBlockedByIssueIds.length > 0 ||
          removedBlockedByIssueIds.length > 0
        ) {
          await logActivity(db, {
            companyId: issue.companyId,
            actorType: actor.actorType,
            actorId: actor.actorId,
            agentId: actor.agentId,
            runId: actor.runId,
            agentApiKeyId: actor.agentApiKeyId,
            action: "issue.blockers_updated",
            entityType: "issue",
            entityId: issue.id,
            details: {
              identifier: issue.identifier,
              blockedByIssueIds: req.body.blockedByIssueIds,
              addedBlockedByIssueIds,
              removedBlockedByIssueIds,
              blockedByIssues: nextBlockedByRelations.map(
                summarizeIssueRelationForActivity,
              ),
              addedBlockedByIssues: nextBlockedByRelations
                .filter((relation) =>
                  addedBlockedByIssueIds.includes(relation.id),
                )
                .map(summarizeIssueRelationForActivity),
              removedBlockedByIssues: previousBlockedByRelations
                .filter((relation) =>
                  removedBlockedByIssueIds.includes(relation.id),
                )
                .map(summarizeIssueRelationForActivity),
            },
          });
        }
      }

      const reviewerChanges = diffExecutionParticipants(
        previousExecutionPolicy,
        nextExecutionPolicy,
        "review",
      );
      if (
        reviewerChanges.addedParticipants.length > 0 ||
        reviewerChanges.removedParticipants.length > 0
      ) {
        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.reviewers_updated",
          entityType: "issue",
          entityId: issue.id,
          details: {
            identifier: issue.identifier,
            participants: reviewerChanges.participants,
            addedParticipants: reviewerChanges.addedParticipants,
            removedParticipants: reviewerChanges.removedParticipants,
          },
        });
      }

      const approverChanges = diffExecutionParticipants(
        previousExecutionPolicy,
        nextExecutionPolicy,
        "approval",
      );
      if (
        approverChanges.addedParticipants.length > 0 ||
        approverChanges.removedParticipants.length > 0
      ) {
        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.approvers_updated",
          entityType: "issue",
          entityId: issue.id,
          details: {
            identifier: issue.identifier,
            participants: approverChanges.participants,
            addedParticipants: approverChanges.addedParticipants,
            removedParticipants: approverChanges.removedParticipants,
          },
        });
      }

      const nextStoredExecutionPolicy = normalizeStoredIssueExecutionPolicy(
        issue.executionPolicy ?? null,
      );
      const previousMonitor = summarizeIssueMonitor(
        existing,
        previousExecutionPolicy,
      );
      const nextMonitor = summarizeIssueMonitor(
        issue,
        nextStoredExecutionPolicy,
      );
      const monitorScheduledChanged =
        previousMonitor.nextCheckAt !== nextMonitor.nextCheckAt;
      if (
        nextMonitor.nextCheckAt &&
        (monitorScheduledChanged || previousMonitor.notes !== nextMonitor.notes)
      ) {
        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.monitor_scheduled",
          entityType: "issue",
          entityId: issue.id,
          details: {
            identifier: issue.identifier,
            nextCheckAt: nextMonitor.nextCheckAt,
            previousNextCheckAt: previousMonitor.nextCheckAt,
            notes: nextMonitor.notes,
            scheduledBy: nextMonitor.scheduledBy,
            serviceName: nextMonitor.serviceName,
            timeoutAt: nextMonitor.timeoutAt,
            maxAttempts: nextMonitor.maxAttempts,
            recoveryPolicy: nextMonitor.recoveryPolicy,
          },
        });
      } else if (!nextMonitor.nextCheckAt && previousMonitor.nextCheckAt) {
        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.monitor_cleared",
          entityType: "issue",
          entityId: issue.id,
          details: {
            identifier: issue.identifier,
            previousNextCheckAt: previousMonitor.nextCheckAt,
            reason: nextMonitor.clearReason ?? "manual",
            notes: previousMonitor.notes,
          },
        });
      }

      if (issue.status === "done" && existing.status !== "done") {
        const tc = getTelemetryClient();
        if (tc && actor.agentId) {
          const actorAgent = await agentsSvc.getById(actor.agentId);
          if (actorAgent) {
            const model =
              typeof actorAgent.adapterConfig?.model === "string"
                ? actorAgent.adapterConfig.model
                : undefined;
            const person = resolveTelemetryPerson({
              taskCreatedByUserId: issue.createdByUserId,
              taskAssignedByUserId: issue.responsibleUserId,
              runOwnerUserId: req.actor.type === "agent" ? req.actor.onBehalfOfUserId : null,
            });
            withTelemetryActor({ companyId: issue.companyId, person }, () => trackAgentTaskCompleted(tc, {
              agentRole: actorAgent.role,
              agentId: actorAgent.id,
              adapterType: telemetryAdapterType(actorAgent),
              model,
              taskId: issue.id,
            }));
          }
        }
      }

      if (
        issue.harnessKind === "skill_test" &&
        existing.status !== issue.status &&
        (issue.status === "done" || issue.status === "cancelled")
      ) {
        const completedRun = await companySkillsSvc.completeTestRunForIssue({
          companyId: issue.companyId,
          issueId: issue.id,
          outcome: issue.status === "done" ? "succeeded" : "cancelled",
          error:
            issue.status === "cancelled" ? "Harness issue was cancelled" : null,
        });
        if (completedRun) {
          await logActivity(db, {
            companyId: issue.companyId,
            actorType: actor.actorType,
            actorId: actor.actorId,
            agentId: actor.agentId,
            runId: actor.runId,
            agentApiKeyId: actor.agentApiKeyId,
            action: "company.skill_test_run_completed",
            entityType: "company_skill_test_run",
            entityId: completedRun.id,
            issueId: issue.id,
            details: {
              issueId: issue.id,
              status: completedRun.status,
              outputDocumentKey: completedRun.outputDocumentKey,
            },
          });
        }
      }

      let comment: Awaited<ReturnType<typeof svc.addComment>> | null =
        transactionalComment;
      let goalCommentSteered = false;
      let lostReviewPathRef: string | null = null;
      if (commentBody) {
        const commentReferenceSummaryBefore =
          updateReferenceSummaryAfter ??
          (await issueReferencesSvc.listIssueReferenceSummary(issue.id));
        const addCommentAndReceipt = async (tx: Db) => {
          const saved = await svc.addComment(
          id,
          commentBody,
          {
            agentId: actor.agentId ?? undefined,
            userId: actor.actorType === "user" ? actor.actorId : undefined,
            runId: actor.runId,
            onBehalfOfUserId: authenticatedActorResponsibleUserId(req),
          },
          {
            authorizationReason: issueMutationAuthorizationReason,
            clientRequestId: actor.actorType === "user" ? commentClientRequestId : undefined,
            mirrorToSlack: actor.actorType === "user",
            sourceTrust: await sourceTrustForActorWrite(issue, actor),
          },
          tx as unknown as Db,
        );
          if (actor.actorType === "user" && issue.assigneeAgentId && !["backlog", "done", "cancelled"].includes(issue.status)) await enqueueFastResponse(tx as unknown as Db, {
            companyId: issue.companyId, issueId: issue.id, agentId: issue.assigneeAgentId, responsibleUserId: actor.actorId,
            sourceCommentId: saved.id, sourceKey: `comment:${saved.id}`, acceptedAt: new Date(saved.createdAt),
          });
          return saved;
        };
        comment ??= actor.actorType === "user" && issue.assigneeAgentId && !["backlog", "done", "cancelled"].includes(issue.status)
          ? await db.transaction(tx => addCommentAndReceipt(tx as unknown as Db))
          : await addCommentAndReceipt(db);
        await issueReferencesSvc.syncComment(comment.id);
        await externalObjectsSvc.syncCommentSafely(comment.id);
        goalCommentSteered = await steerAutomaticGoalComment(issue, actor, comment);
        const commentReferenceSummaryAfter =
          await issueReferencesSvc.listIssueReferenceSummary(issue.id);
        const commentReferenceDiff =
          issueReferencesSvc.diffIssueReferenceSummary(
            commentReferenceSummaryBefore,
            commentReferenceSummaryAfter,
          );
      const visibleCommentReferenceSummary = await redactIssueReferenceEdges(
        req,
        issue.companyId,
        commentReferenceSummaryAfter,
      );
        issueResponse = {
          ...issueResponse,
        relatedWork: visibleCommentReferenceSummary,
        referencedIssueIdentifiers: visibleCommentReferenceSummary.outbound.map(
            (item) => item.issue.identifier ?? item.issue.id,
          ),
        };

        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          responsibleUserIdOverride: authenticatedActorResponsibleUserId(req),
          action: "issue.comment_added",
          entityType: "issue",
          entityId: issue.id,
          details: {
            commentId: comment.id,
            bodySnippet: comment.body.slice(0, 120),
            identifier: issue.identifier,
            issueTitle: issue.title,
            authorizationReason: issueMutationAuthorizationReason,
            ...(resumeRequested === true
              ? { resumeIntent: true, followUpRequested: true }
              : {}),
            ...(reopened
              ? {
                  reopened: true,
                  reopenedFrom: reopenFromStatus,
                  source: "comment",
                }
              : {}),
            ...(scheduledRetrySupersededByComment
              ? {
                  scheduledRetrySupersededByComment: true,
                  scheduledRetryRunId:
                    scheduledRetryForHumanComment?.runId ?? null,
                  ...(cancelledScheduledRetryRunId
                    ? { cancelledScheduledRetryRunId }
                    : {}),
                }
              : {}),
            ...(interruptedRunId ? { interruptedRunId } : {}),
            ...(hasFieldChanges ? { updated: true, changes: issueChanges } : {}),
            ...summarizeIssueReferenceActivityDetails({
              addedReferencedIssues:
                commentReferenceDiff.addedReferencedIssues.map(
                  summarizeIssueRelationForActivity,
                ),
              removedReferencedIssues:
                commentReferenceDiff.removedReferencedIssues.map(
                  summarizeIssueRelationForActivity,
                ),
              currentReferencedIssues:
                commentReferenceDiff.currentReferencedIssues.map(
                  summarizeIssueRelationForActivity,
                ),
            }),
          },
        });

        const expiredInteractions = await issueThreadInteractionService(
          db,
        ).expireRequestConfirmationsSupersededByComment(issue, comment, {
          agentId: actor.agentId,
          userId: actor.actorType === "user" ? actor.actorId : null,
        });
        await logExpiredRequestConfirmations({
          issue,
          interactions: expiredInteractions,
          actor,
          source: "issue.comment",
        });
        if (issue.status === "in_review" && expiredInteractions.length > 0) {
          const reviewAttention = await svc
            .listReviewAttention(issue.companyId, [issue])
            .then((map) => map.get(issue.id));
          if (reviewAttention?.state === "stalled") {
            const expiredInteractionIds = expiredInteractions
              .map((interaction) => interaction.id)
              .sort();
            lostReviewPathRef =
              expiredInteractionIds.length === 1
                ? expiredInteractionIds[0]!
                : `interactions:${expiredInteractionIds.join(",")}`;
          }
        }
      } else if (updateReferenceSummaryAfter) {
      const visibleUpdateReferenceSummary = await redactIssueReferenceEdges(req, issue.companyId, updateReferenceSummaryAfter);
        issueResponse = {
          ...issueResponse,
        relatedWork: visibleUpdateReferenceSummary,
        referencedIssueIdentifiers: visibleUpdateReferenceSummary.outbound.map(
            (item) => item.issue.identifier ?? item.issue.id,
          ),
        };
      }

      const commentIsFromAssigneeRun = comment
        ? await commentWasCreatedByAssigneeRun(comment, issue.assigneeAgentId)
        : false;

      const assigneeChanged =
        issue.assigneeAgentId !== existing.assigneeAgentId ||
        issue.assigneeUserId !== existing.assigneeUserId;
      const statusChangedFromBacklog =
        existing.status === "backlog" &&
        issue.status !== "backlog" &&
        req.body.status !== undefined;
      const statusChangedFromClosedToTodo =
        isClosedIssueStatus(existing.status) &&
        issue.status === "todo" &&
        req.body.status !== undefined;
      const userResumedFromReviewToTodo =
        actor.actorType === "user" &&
        existing.status === "in_review" &&
        issue.status === "todo" &&
        req.body.status !== undefined;
      const previousExecutionState = parseIssueExecutionState(
        existing.executionState,
      );
      const nextExecutionState = parseIssueExecutionState(issue.executionState);
      const executionStageWakeup = buildExecutionStageWakeup({
        issueId: issue.id,
        previousState: previousExecutionState,
        nextState: nextExecutionState,
        interruptedRunId,
        requestedByActorType: actor.actorType,
        requestedByActorId: actor.actorId,
      });

      // Merge all wakeups from this update into one enqueue per agent to avoid duplicate runs.
      void (async () => {
        type WakeupRequest = NonNullable<
          Parameters<typeof heartbeat.wakeup>[1]
        >;
        type DependencyReadinessProvider = {
          getDependencyReadiness?: typeof svc.getDependencyReadiness;
        };
        const dependencyReadinessSvc = svc as DependencyReadinessProvider;
        const wakeups = new Map<
          string,
          { agentId: string; wakeup: WakeupRequest }
        >();
        const addWakeup = (agentId: string, wakeup: WakeupRequest) => {
          const wakeIssueId =
            wakeup.payload &&
            typeof wakeup.payload === "object" &&
            typeof wakeup.payload.issueId === "string"
              ? wakeup.payload.issueId
              : issue.id;
          // Provider turns use the task identifier as their session key. Board
          // messages must resume that same session instead of creating a UUID-keyed fork.
          if (wakeIssueId === issue.id && issue.externalConversationState && issue.identifier) {
            wakeup.contextSnapshot = { ...wakeup.contextSnapshot, taskKey: issue.identifier };
          }
          wakeups.set(`${agentId}:${wakeIssueId}`, { agentId, wakeup });
        };
        const addDependencyResolvedWakeup = async (input: {
          agentId: string;
          dependentIssueId: string;
          resolvedBlockerIssueId: string;
          blockerIssueIds: string[];
          blockedTransitionAt?: Date | string | null;
          source: string;
          mutation: string;
        }) => {
          const idempotencyKey = buildIssueBlockersResolvedWakeStateKey({
            dependentIssueId: input.dependentIssueId,
            blockerIssueIds: input.blockerIssueIds,
            blockedTransitionAt: input.blockedTransitionAt,
          });
          try {
            const existingWake =
              await findExistingIssueBlockersResolvedWakeForReadyState(db, {
                companyId: issue.companyId,
                dependentIssueId: input.dependentIssueId,
                blockerIssueIds: input.blockerIssueIds,
                blockedTransitionAt: input.blockedTransitionAt,
              });
            if (existingWake) return;
          } catch (err) {
            logger.warn(
              { err, issueId: input.dependentIssueId, idempotencyKey },
              "failed to check existing dependency wake before issue update wake",
            );
          }
          addWakeup(input.agentId, {
            source: "automation",
            triggerDetail: "system",
            reason: ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
            payload: {
              issueId: input.dependentIssueId,
              resolvedBlockerIssueId: input.resolvedBlockerIssueId,
              blockerIssueIds: input.blockerIssueIds,
              mutation: input.mutation,
            },
            idempotencyKey,
            requestedByActorType: actor.actorType,
            requestedByActorId: actor.actorId,
            contextSnapshot: {
              issueId: input.dependentIssueId,
              taskId: input.dependentIssueId,
              wakeReason: ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
              source: input.source,
              resolvedBlockerIssueId: input.resolvedBlockerIssueId,
              blockerIssueIds: input.blockerIssueIds,
            },
          });
        };

        if (executionStageWakeup && deferWakeForGoal !== true) {
          addWakeup(executionStageWakeup.agentId, executionStageWakeup.wakeup);
        } else if (
          assigneeChanged &&
          issue.assigneeAgentId &&
          issue.status !== "backlog" &&
          // Restoring an assignee on completed work is not a reopen request.
          // Explicit reopen/resume transitions are already reflected in issue.status.
          !isClosedIssueStatus(issue.status) &&
          deferWakeForGoal !== true
        ) {
          addWakeup(issue.assigneeAgentId, {
            source: "assignment",
            triggerDetail: "system",
            reason: "issue_assigned",
            payload: {
              issueId: issue.id,
              ...(comment ? { commentId: comment.id } : {}),
              mutation: "update",
              ...(resumeRequested === true
                ? { resumeIntent: true, followUpRequested: true }
                : {}),
              ...(interruptedRunId ? { interruptedRunId } : {}),
            },
            requestedByActorType: actor.actorType,
            requestedByActorId: actor.actorId,
            contextSnapshot: {
              issueId: issue.id,
              ...(comment
                ? {
                    taskId: issue.id,
                    commentId: comment.id,
                    wakeCommentId: comment.id,
                  }
                : {}),
              source: "issue.update",
              ...(resumeRequested === true
                ? { resumeIntent: true, followUpRequested: true }
                : {}),
              ...(interruptedRunId ? { interruptedRunId } : {}),
            },
          });
        }

        if (
          !assigneeChanged &&
          (statusChangedFromBacklog ||
            statusChangedFromBlockedToTodo ||
            statusChangedFromClosedToTodo ||
            userResumedFromReviewToTodo) &&
          issue.assigneeAgentId
        ) {
          addWakeup(issue.assigneeAgentId, {
            source: "automation",
            triggerDetail: "system",
            reason: "issue_status_changed",
            payload: {
              issueId: issue.id,
              mutation: "update",
              ...(resumeRequested === true
                ? { resumeIntent: true, followUpRequested: true }
                : {}),
              ...(interruptedRunId ? { interruptedRunId } : {}),
            },
            requestedByActorType: actor.actorType,
            requestedByActorId: actor.actorId,
            contextSnapshot: {
              issueId: issue.id,
              source: "issue.status_change",
              ...(resumeRequested === true
                ? { resumeIntent: true, followUpRequested: true }
                : {}),
              ...(interruptedRunId ? { interruptedRunId } : {}),
            },
          });
        }

        if (commentBody && comment) {
          const assigneeId = issue.assigneeAgentId;
          const actorIsAgent = actor.actorType === "agent";
          const selfComment =
            (actorIsAgent && actor.actorId === assigneeId) ||
            commentIsFromAssigneeRun;
          // Re-derive closed-ness from the post-update issue so a status change
          // like in_progress -> done with a closure comment does not enqueue a
          // stale issue_commented wake for an already-completed issue.
          // A completed prior run may explicitly resume, but the run that still
          // owns this issue is already executing the comment's work.
          const shouldWakeAssigneeForComment =
            shouldWakeAssigneeForIssueComment({
              selfComment,
              resumeRequested: resumeRequested === true,
              commentCreatedByRunId: comment.createdByRunId,
              issueAtCommentStart: existing,
              reopened,
              currentStatus: issue.status,
            });

          if (
            assigneeId &&
            !assigneeChanged &&
            !goalCommentSteered &&
            shouldWakeAssigneeForComment
          ) {
            addWakeup(assigneeId, {
              source: "automation",
              triggerDetail: "system",
              reason: reopened
                ? "issue_reopened_via_comment"
                : "issue_commented",
              payload: {
                issueId: id,
                commentId: comment.id,
                mutation: "comment",
                ...(reopened ? { reopenedFrom: reopenFromStatus } : {}),
                ...(resumeRequested === true
                  ? { resumeIntent: true, followUpRequested: true }
                  : {}),
                ...(interruptedRunId ? { interruptedRunId } : {}),
                ...(lostReviewPathRef
                  ? {
                      reviewPathLost: true,
                      reviewPathConsumedRef: lostReviewPathRef,
                      reviewPathInstruction: REVIEW_PATH_RECOVERY_INSTRUCTION,
                    }
                  : {}),
              },
              requestedByActorType: actor.actorType,
              requestedByActorId: actor.actorId,
              contextSnapshot: {
                issueId: id,
                taskId: id,
                commentId: comment.id,
                wakeCommentId: comment.id,
                source: reopened ? "issue.comment.reopen" : "issue.comment",
                wakeReason: reopened
                  ? "issue_reopened_via_comment"
                  : "issue_commented",
                ...(reopened ? { reopenedFrom: reopenFromStatus } : {}),
                ...(resumeRequested === true
                  ? { resumeIntent: true, followUpRequested: true }
                  : {}),
                ...(interruptedRunId ? { interruptedRunId } : {}),
                ...(lostReviewPathRef
                  ? {
                      reviewPathLost: true,
                      reviewPathConsumedRef: lostReviewPathRef,
                      reviewPathInstruction: REVIEW_PATH_RECOVERY_INSTRUCTION,
                    }
                  : {}),
              },
            });
          }
        }

        const becameDone =
          existing.status !== "done" && issue.status === "done";
        if (becameDone) {
          const dependents = await svc.listWakeableBlockedDependents(issue.id);
          await svc.unblockReadyDependentsWithoutAssignee(issue.id);
          for (const dependent of dependents) {
            await addDependencyResolvedWakeup({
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

        const restoredBlockedReadyDependency = shouldWakeOnRestoredBlockedDependency({
          previousStatus: existing.status,
          nextStatus: issue.status,
          previousAssigneeAgentId: existing.assigneeAgentId ?? null,
          nextAssigneeAgentId: issue.assigneeAgentId ?? null,
          blockerSetEdited: Array.isArray(req.body.blockedByIssueIds),
          actorType: actor.actorType,
          actorAgentId: actor.agentId ?? null,
        });
        if (
          restoredBlockedReadyDependency &&
          typeof dependencyReadinessSvc.getDependencyReadiness === "function"
        ) {
          const readiness = await dependencyReadinessSvc.getDependencyReadiness(
            issue.id,
          );
          const resolvedBlockerIssueId = readiness.blockerIssueIds[0] ?? null;
          if (
            resolvedBlockerIssueId &&
            readiness.isDependencyReady &&
            readiness.blockerIssueIds.length > 0
          ) {
            await addDependencyResolvedWakeup({
              agentId: issue.assigneeAgentId!,
              dependentIssueId: issue.id,
              resolvedBlockerIssueId,
              blockerIssueIds: readiness.blockerIssueIds,
              blockedTransitionAt: issue.blockedTransitionAt,
              source: "issue.blockers_restored",
              mutation: "blocked_dependency_restored",
            });
          }
        }

        const stopRelay = stopRelayResult.value;
        if (stopRelay) {
          await logActivity(db, {
            companyId: issue.companyId,
            actorType: "system",
            actorId: "issue_stop_relay",
            agentId: null,
            runId: actor.runId,
            agentApiKeyId: actor.agentApiKeyId,
            action: "issue.comment_added",
            entityType: "issue",
            entityId: stopRelay.parent.id,
            details: {
              commentId: stopRelay.comment.id,
              source: "child_stop_relay",
              childIssueId: issue.id,
              childIdentifier: issue.identifier,
              childStatus: issue.status,
            },
          });
          if (
            stopRelay.parent.assigneeAgentId &&
            !isClosedIssueStatus(stopRelay.parent.status)
          ) {
            addWakeup(stopRelay.parent.assigneeAgentId, {
              source: "automation",
              triggerDetail: "system",
              reason: "issue_commented",
              payload: {
                issueId: stopRelay.parent.id,
                commentId: stopRelay.comment.id,
                mutation: "comment",
              },
              requestedByActorType: "system",
              requestedByActorId: "issue_stop_relay",
              contextSnapshot: {
                issueId: stopRelay.parent.id,
                taskId: stopRelay.parent.id,
                commentId: stopRelay.comment.id,
                wakeCommentId: stopRelay.comment.id,
                source: "issue.stop_relay",
                wakeReason: "issue_commented",
                childIssueId: issue.id,
                childStatus: issue.status,
              },
            });
          }
        }

        const becameTerminal =
          !["done", "cancelled"].includes(existing.status) &&
          ["done", "cancelled"].includes(issue.status);
        if (becameTerminal) {
          const expiredInteractions = await issueThreadInteractionService(
            db,
          ).expirePendingInteractionsForTerminalIssue(issue, {
            agentId: actor.agentId,
            userId: actor.actorType === "user" ? actor.actorId : null,
          });
          await logExpiredRequestConfirmations({
            issue,
            interactions: expiredInteractions,
            actor,
            source: "issue.status_transition.issue_closed",
          });
          await destroyReusableSandboxLeasesForTerminalIssue(issue);
        }
        if (becameTerminal && issue.parentId) {
          const parent = await svc.getWakeableParentAfterChildCompletion(
            issue.parentId,
          );
          if (parent) {
            addWakeup(parent.assigneeAgentId, {
              source: "automation",
              triggerDetail: "system",
              reason: "issue_children_completed",
              payload: {
                issueId: parent.id,
                completedChildIssueId: issue.id,
                childIssueIds: parent.childIssueIds,
                childIssueSummaries: parent.childIssueSummaries,
                onboardingCompletion: parent.onboardingCompletion,
                childIssueSummaryTruncated: parent.childIssueSummaryTruncated,
              },
              requestedByActorType: actor.actorType,
              requestedByActorId: actor.actorId,
              contextSnapshot: {
                issueId: parent.id,
                taskId: parent.id,
                wakeReason: "issue_children_completed",
                source: "issue.children_completed",
                completedChildIssueId: issue.id,
                childIssueIds: parent.childIssueIds,
                childIssueSummaries: parent.childIssueSummaries,
                onboardingCompletion: parent.onboardingCompletion,
                childIssueSummaryTruncated: parent.childIssueSummaryTruncated,
              },
            });
          }
        }

        for (const { agentId, wakeup } of wakeups.values()) {
          heartbeat
            .wakeup(agentId, wakeup)
            .then((wakeRun) => {
              if (wakeup.reason !== ISSUE_BLOCKERS_RESOLVED_WAKE_REASON) return;
              const payload =
                wakeup.payload && typeof wakeup.payload === "object"
                  ? wakeup.payload
                  : {};
              const dependentIssueId =
                typeof payload.issueId === "string"
                  ? payload.issueId
                  : issue.id;
              return logActivity(db, {
                companyId: issue.companyId,
                actorType: "system",
                actorId: "issue_update",
                agentId,
                runId: actor.runId,
                agentApiKeyId: actor.agentApiKeyId,
                action: "issue.blockers_resolved_wake_emitted",
                entityType: "issue",
                entityId: dependentIssueId,
                details: {
                  source: wakeup.contextSnapshot?.source ?? "issue.update",
                  wakeupRunId: wakeRun?.id ?? null,
                  idempotencyKey: wakeup.idempotencyKey ?? null,
                  resolvedBlockerIssueId:
                    typeof payload.resolvedBlockerIssueId === "string"
                      ? payload.resolvedBlockerIssueId
                      : null,
                  blockerIssueIds: Array.isArray(payload.blockerIssueIds)
                    ? payload.blockerIssueIds
                    : [],
                },
              });
            })
            .catch((err) =>
              logger.warn(
                { err, issueId: issue.id, agentId },
                "failed to wake agent on issue update",
              ),
            );
        }
      })();

      await queueTaskWatchdogEvaluation(issue, actor.runId);
      // MON-1168: the PR's CI is watched natively once the update committed;
      // the agent can end its run, the watch wakes it when the CI finishes.
      const prCiWatch = watchedPullRequest
        ? await prCiWatchService(db).watchPullRequest({
          companyId: issue.companyId,
          issueId: issue.id,
          reference: watchedPullRequest,
          requestedByAgentId: actor.agentId,
          requestedByUserId: actor.actorType === "user" ? actor.actorId : null,
        })
        : null;
      const prCiWatchResponse = prCiWatch
        ? {
          prCiWatch: {
            id: prCiWatch.id,
            status: prCiWatch.status,
            pullRequestUrl: pullRequestUrlFor({ owner: prCiWatch.owner, repo: prCiWatch.repo, number: prCiWatch.prNumber }),
          },
        }
        : {};
      const changes = issueResponse.changes ?? {};
      if (prefersMinimalIssueUpdateResponse(req)) {
        res.setHeader("Preference-Applied", "return=minimal");
        res.json({
          id: issueResponse.id,
          identifier: issueResponse.identifier,
          updatedAt: issueResponse.updatedAt,
          changes,
          comment,
          ...(parentAdjusted ? { parentAdjusted } : {}),
          ...prCiWatchResponse,
        });
        return;
      }
      res.json({ ...issueResponse, changes, comment, ...(parentAdjusted ? { parentAdjusted } : {}), ...prCiWatchResponse });
    },
  );
}
