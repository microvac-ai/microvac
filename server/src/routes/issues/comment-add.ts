import type { Router } from "express";
import { completeIssueCommentReceipt } from "../../services/issue-comment-receipt.js";
import { isClosedIssueStatus } from "./issue-status.js";
import { readNonEmptyString } from "./json-values.js";
import {
  summarizeIssueReferenceActivityDetails,
  summarizeIssueRelationForActivity,
} from "./reference-activity.js";
import { enqueueFastResponse } from "../../services/fast-responses.js";
import { deliverConversationComments, isConversation } from "../../services/agent-conversations.js";
import { getExecutionBlocker } from "../../services/execution-blocker.js";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  ANTIGRAVITY_SWARM_COMMAND,
  ANTIGRAVITY_SWARM_UNAVAILABLE,
  antigravitySwarmCommentRefusal,
  antigravitySwarmRequestFromComment,
  antigravitySwarmRequestRefusal,
  recordAntigravitySwarmRequest,
  withAntigravitySwarmMarkers,
} from "../../services/antigravity-swarm.js";
import { issueComments, issueExecutionDecisions, issues as issueRows } from "@paperclipai/db";
import {
  addIssueCommentSchema,
  addIssueSwarmCommentSchema,
  type ExecutionWorkspace,
} from "@paperclipai/shared";
import { validate } from "../../middleware/validate.js";
import {
  issueThreadInteractionService,
  type ActivityPublication,
  logActivity,
  publishActivity,
} from "../../services/index.js";
import { REVIEW_PATH_RECOVERY_INSTRUCTION } from "../../services/recovery/review-path-recovery.js";
import { logger } from "../../middleware/logger.js";
import { forbidden, unprocessable } from "../../errors.js";
import { getAccessibleResource, getActorInfo } from "../authz.js";
import { shouldWakeAssigneeForIssueComment } from "../../services/issue-comment-wakeup.js";
import {
  ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
  buildIssueBlockersResolvedWakeStateKey,
  findExistingIssueBlockersResolvedWakeForReadyState,
} from "../../services/issue-dependency-wakeups.js";
import { type IssuePostCommitAction } from "../../services/issues.js";
import {
  applyIssueExecutionPolicyTransition,
  normalizeStoredIssueExecutionPolicy,
  parseIssueExecutionState,
} from "../../services/issue-execution-policy.js";
import type { AddCommentRouteDeps } from "./comment-add-deps.js";
import { buildExecutionStageWakeup } from "./execution-stage-wakeup.js";
import {
  auditAgentIssueCommentAttributionSpoof,
  authenticatedActorResponsibleUserId,
  issueWriteAuthorizationReason,
} from "./comment-attribution.js";
import {
  actorMatchesExecutionParticipant,
  isApprovalReviewComment,
  AutoApprovalIssueMissingError,
} from "./comment-review-approval.js";
import {
  shouldImplicitlyMoveCommentedIssueToTodo,
  shouldHumanCommentResumeInProgressScheduledRetry,
  isAssigneeSelfCommentOnTerminalIssue,
} from "./comment-reopen-rules.js";

export function registerAddIssueCommentRoute(router: Router, deps: AddCommentRouteDeps) {
  const {
    db,
    svc,
    heartbeat,
    commentWasCreatedByAssigneeRun,
    issueReferencesSvc,
    steerAutomaticGoalComment,
    flushIssuePostCommitActions,
    externalObjectsSvc,
    queueTaskWatchdogEvaluation,
    sourceTrustForActorWrite,
    assertCrossIssueInfluenceWithinRunCap,
    cancelScheduledRetrySupersededByComment,
    revalidateActiveSourceRecoveryAfterCommittedWrite,
    logExpiredRequestConfirmations,
    denyIssueWrite,
    assertAgentIssueCommentAllowed,
    isIssueMentionGrantDecision,
    isDirectParentReportDecision,
    isDefaultOpenIssueWriteDecision,
    assertAgentIssueMutationAllowed,
    deriveRecoveryCommentPresentation,
    assertStructuredCommentFieldsAllowed,
    assertBoardCommentNotPaused,
    assertAgentMayLeaveBlocked,
    assertExplicitResumeIntentAllowed,
    resolveActiveIssueRun,
    operatorInterruptCancelOptions,
    getClosedIssueExecutionWorkspace,
    reopenClosedIssueExecutionWorkspaceOrRespond,
    guardReopenedWorkspaceConsumption,
    destroyReusableSandboxLeasesForTerminalIssue,
  } = deps;

  router.post(
    "/issues/:id/comments",
    // A /swarm request without a request text gets the route's documented refusal, not a validation error.
    (req, res, next) => validate(req.body?.nativeCommand === ANTIGRAVITY_SWARM_COMMAND ? addIssueSwarmCommentSchema : addIssueCommentSchema)(req, res, next),
    async (req, res) => {
      const id = req.params.id as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      // Trusted /swarm: the composer sends it as a structured field; comment text is never read as a command.
      const swarmRequested = req.body.nativeCommand === ANTIGRAVITY_SWARM_COMMAND;
      if (swarmRequested) {
        if (req.actor.type !== "board" || !req.actor.userId) throw forbidden("Only a signed-in user can start a swarm");
        // A resend of an already accepted request returns its original receipt below; availability
        // applies only to new requests (the setting may have changed since the first send).
        const [accepted] = req.body.clientRequestId ? await db.select({ id: issueComments.id }).from(issueComments).where(and(
          eq(issueComments.companyId, issue.companyId), eq(issueComments.issueId, issue.id),
          eq(issueComments.authorUserId, req.actor.userId), eq(issueComments.clientRequestId, req.body.clientRequestId),
        )) : [];
        const refusal = accepted ? null : issue.conversationAgentId
          ? "Swarm works in task comments, not in chats."
          : await antigravitySwarmCommentRefusal(db, issue)
            ?? antigravitySwarmRequestRefusal(antigravitySwarmRequestFromComment(String(req.body.body ?? "")));
        if (refusal) {
          res.status(422).json({ error: refusal, code: ANTIGRAVITY_SWARM_UNAVAILABLE });
          return;
        }
      }
      if (issue.conversationAgentId && req.actor.type === "board") {
        if (!req.actor.userId) throw forbidden("Board user access required");
        if (req.actor.userId !== issue.conversationUserId) throw forbidden("Only the conversation owner can send messages or start a new session");
        if (!req.body.clientRequestId) throw unprocessable("Chat messages require a clientRequestId for safe retries");
        if (!(await assertAgentIssueCommentAllowed(req, res, issue))) return;
        if (req.body.body.trim() !== "/new" && !(await assertBoardCommentNotPaused(req, res, issue))) return;
        const actor = getActorInfo(req);
        const userId = req.actor.userId;
        const publications: ActivityPublication[] = [];
        const comment = await db.transaction(async (tx) => {
          await tx.select({ id: issueRows.id }).from(issueRows).where(and(
            eq(issueRows.id, issue.id), eq(issueRows.companyId, issue.companyId),
          )).for("update");
          const [existing] = await tx.select({ id: issueComments.id }).from(issueComments).where(and(
            eq(issueComments.issueId, issue.id), eq(issueComments.authorUserId, userId),
            eq(issueComments.clientRequestId, req.body.clientRequestId),
          ));
          const saved = await svc.addComment(issue.id, req.body.body, { userId }, {
            clientRequestId: req.body.clientRequestId, authorType: "user", attachmentIds: req.body.attachmentIds,
          }, tx);
          if (!existing) await logActivity(tx as unknown as Db, {
            companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
            action: "issue.comment_added", entityType: "issue", entityId: issue.id,
            details: { commentId: saved.id, identifier: issue.identifier },
          }, publications);
          if (!existing) await enqueueFastResponse(tx as unknown as Db, { companyId: issue.companyId, issueId: issue.id, agentId: issue.conversationAgentId,
            responsibleUserId: userId, sourceCommentId: saved.id, sourceKey: `comment:${saved.id}`, acceptedAt: new Date(saved.createdAt), sessionGeneration: issue.conversationSessionGeneration });
          return saved;
        });
        for (const publication of publications) publishActivity(publication);
        await issueReferencesSvc.syncComment(comment.id);
        await deliverConversationComments(db, issue, heartbeat.wakeup);
        res.status(201).json(comment);
        return;
      }
      if (req.actor.type === "agent" && req.body.onBehalfOfUserId != null) {
        await auditAgentIssueCommentAttributionSpoof({
          db,
          req,
          issue,
          surface: "issue.comment.create",
          requestedValue: readNonEmptyString(req.body.onBehalfOfUserId),
        });
        await denyIssueWrite(
          req,
          res,
          issue,
          "issue_write_attribution_spoof_rejected",
        );
        return;
      }
      const commentAccessDecision = await assertAgentIssueCommentAllowed(
        req,
        res,
        issue,
      );
      if (!commentAccessDecision) return;
      const commentAuthorizationReason = issueWriteAuthorizationReason(
        req,
        commentAccessDecision,
      );
      if (
        !assertStructuredCommentFieldsAllowed(req, res, {
          presentation: req.body.presentation,
          metadata: req.body.metadata,
        })
      )
        return;
      if (req.actor.type === "board" && req.actor.userId && req.body.clientRequestId) {
        const [accepted] = await db.select({ id: issueComments.id }).from(issueComments).where(and(
          eq(issueComments.companyId, issue.companyId), eq(issueComments.issueId, issue.id),
          eq(issueComments.authorUserId, req.actor.userId), eq(issueComments.clientRequestId, req.body.clientRequestId),
        ));
        if (accepted) {
          const receipt = await svc.addComment(issue.id, req.body.body, { userId: req.actor.userId }, {
            clientRequestId: req.body.clientRequestId, attachmentIds: req.body.attachmentIds,
            authorType: "user",
          });
          const userId = req.actor.userId;
          await completeIssueCommentReceipt(db, issueReferencesSvc, {
            companyId: issue.companyId, issueId: issue.id, commentId: receipt.id,
            activity: diff => ({
              companyId: issue.companyId, actorType: "user", actorId: userId,
              runId: receipt.createdByRunId,
              responsibleUserIdOverride: receipt.onBehalfOfUserId ?? userId,
              action: "issue.comment_added", entityType: "issue", entityId: issue.id,
              details: {
                commentId: receipt.id, bodySnippet: receipt.body.slice(0, 120),
                identifier: issue.identifier, issueTitle: issue.title,
                authorizationReason: commentAuthorizationReason, source: "comment_receipt_recovery",
                ...summarizeIssueReferenceActivityDetails({
                  addedReferencedIssues: diff.addedReferencedIssues.map(summarizeIssueRelationForActivity),
                  removedReferencedIssues: diff.removedReferencedIssues.map(summarizeIssueRelationForActivity),
                  currentReferencedIssues: diff.currentReferencedIssues.map(summarizeIssueRelationForActivity),
                }),
              },
            }),
          });
          await externalObjectsSvc.syncCommentSafely(receipt.id);
          // A resent /swarm request answers with the same marker as its first send.
          const [marked] = await withAntigravitySwarmMarkers(db, issue.companyId, issue.id, [receipt]);
          res.status(201).json(marked);
          return;
        }
      }
      if (!(await assertBoardCommentNotPaused(req, res, issue))) return;
      const closedExecutionWorkspace =
        await getClosedIssueExecutionWorkspace(issue);

      const actor = getActorInfo(req);
      const commentPresentation =
        req.body.presentation ??
        (await deriveRecoveryCommentPresentation(
          req,
          issue.companyId,
          req.body.body,
        ));
      const reopenRequested = req.body.reopen === true && !isConversation(issue);
      const resumeRequested = req.body.resume === true && !isConversation(issue);
      const interruptRequested = req.body.interrupt === true;
      const isClosed = isClosedIssueStatus(issue.status);
      const isBlocked = issue.status === "blocked";
      const crossIssueCommentOnlyGrant =
        isClosed &&
        (isDirectParentReportDecision(commentAccessDecision) ||
          (req.actor.type === "agent" &&
            issue.assigneeAgentId !== null &&
            issue.assigneeAgentId !== req.actor.agentId &&
            !reopenRequested &&
            !resumeRequested &&
            (isIssueMentionGrantDecision(commentAccessDecision) ||
              isDefaultOpenIssueWriteDecision(commentAccessDecision))));
      const effectiveReopenRequested = crossIssueCommentOnlyGrant
        ? false
        : reopenRequested;
      const effectiveResumeRequested = crossIssueCommentOnlyGrant
        ? false
        : resumeRequested;
      if (
        isClosed &&
        req.actor.type === "agent" &&
        issue.assigneeAgentId !== null &&
        issue.assigneeAgentId !== req.actor.agentId &&
        !crossIssueCommentOnlyGrant
      ) {
        if (
          !(await assertAgentIssueMutationAllowed(req, res, issue, {
            allowVisibleIssueWrite: true,
          }))
        )
          return;
      }
      if (
        effectiveResumeRequested === true &&
        !(await assertExplicitResumeIntentAllowed(req, res, issue, {
          resumeIntent: true,
        }))
      )
        return;
      if (
        effectiveResumeRequested !== true &&
        effectiveReopenRequested === true &&
        req.actor.type === "agent"
      ) {
        if (!(await assertExplicitResumeIntentAllowed(req, res, issue))) return;
      }
      const explicitMoveToTodoRequested =
        effectiveReopenRequested || effectiveResumeRequested === true;
      const scheduledRetryForHumanComment =
        shouldHumanCommentResumeInProgressScheduledRetry({
          hasComment: true,
          issueStatus: issue.status,
          assigneeAgentId: issue.assigneeAgentId,
          actorType: actor.actorType,
        })
          ? await svc.getCurrentScheduledRetry(issue.id)
          : null;
      let shouldResumeInProgressScheduledRetry =
        scheduledRetryForHumanComment?.status === "scheduled_retry" &&
        scheduledRetryForHumanComment.agentId === issue.assigneeAgentId;
      const assigneeSelfCommentOnTerminal =
        isAssigneeSelfCommentOnTerminalIssue({
          hasCommentBody: true,
          resumeRequested: resumeRequested === true,
          issueStatus: issue.status,
          assigneeAgentId: issue.assigneeAgentId,
          actorType: actor.actorType,
          actorId: actor.actorId,
        });
      const effectiveMoveToTodoRequested =
        !assigneeSelfCommentOnTerminal &&
        !(isBlocked && (await getExecutionBlocker(db, issue.companyId, issue.id))?.workspaceRepairRequired) &&
        (explicitMoveToTodoRequested ||
          shouldImplicitlyMoveCommentedIssueToTodo({
            issueStatus: issue.status,
            assigneeAgentId: issue.assigneeAgentId,
            actorType: actor.actorType,
            actorId: actor.actorId,
            actorRunId: actor.runId,
            checkoutRunId: issue.checkoutRunId,
            executionRunId: issue.executionRunId,
          }) ||
          shouldResumeInProgressScheduledRetry);
      const hasUnresolvedFirstClassBlockers =
        isBlocked && effectiveMoveToTodoRequested
          ? (await svc.getDependencyReadiness(issue.id))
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
      if (
        effectiveMoveToTodoRequested &&
        !hasUnresolvedFirstClassBlockers &&
        !(await assertAgentMayLeaveBlocked(req, res, issue, "todo"))
      )
        return;
      if (
        !(await assertCrossIssueInfluenceWithinRunCap(
          req,
          res,
          issue,
          "comment",
        ))
      )
        return;
      // Reopen the closed isolated workspace only after every access, resume-intent,
      // blocker, and run-cap gate passes. A rejected comment must not rebuild and
      // republish the workspace as active, because the issue stays terminal and the
      // reaper then skips the leaked workspace.
      let reopenedWorkspace: Pick<ExecutionWorkspace, "id"> | null = null;
      let reopenedGeneration: number | null = null;
      if (closedExecutionWorkspace) {
        const reopenOutcome =
          await reopenClosedIssueExecutionWorkspaceOrRespond(
            req,
            res,
            issue,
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
      let reopened = false;
      let reopenFromStatus: string | null = null;
      let interruptedRunId: string | null = null;
      let currentIssue = issue;
      // Clear the reopen-pending flag if this comment leaves the issue terminal, so
      // the rebuilt worktree does not leak. A comment reopens the workspace but only
      // moves the issue out of the terminal state when it resumes the work. The
      // guard reads `currentIssue` when the response ends, so it covers a rejected
      // move, a thrown error, and a comment that keeps the issue terminal. It clears
      // only the fence this request installed, keyed by its generation.
      guardReopenedWorkspaceConsumption({
        req,
        res,
        issue,
        workspace: reopenedWorkspace,
        generation: reopenedGeneration,
        finalIssueStatus: () => currentIssue.status,
      });
      let issueBeforeCommentDecision = issue;
      let commentDecisionStageWakeup: ReturnType<
        typeof buildExecutionStageWakeup
      > | null = null;
      const commentReferenceSummaryBefore =
        await issueReferencesSvc.listIssueReferenceSummary(issue.id);

      let scheduledRetrySupersededByComment = false;
      let cancelledScheduledRetryRunId: string | null = null;
      if (effectiveMoveToTodoRequested && shouldResumeInProgressScheduledRetry) {
        cancelledScheduledRetryRunId = await cancelScheduledRetrySupersededByComment({
          scheduledRetryRunId: scheduledRetryForHumanComment?.runId,
          issue,
          actor,
        });
        shouldResumeInProgressScheduledRetry = cancelledScheduledRetryRunId !== null;
      }
      if (
        effectiveMoveToTodoRequested &&
        (isClosed ||
          (isBlocked && !hasUnresolvedFirstClassBlockers) ||
          shouldResumeInProgressScheduledRetry)
      ) {
        scheduledRetrySupersededByComment =
          shouldResumeInProgressScheduledRetry &&
          issue.status === "in_progress";
        const reopenedIssue = await svc.update(id, { status: "todo" });
        if (!reopenedIssue) {
          res.status(404).json({ error: "Issue not found" });
          return;
        }
        reopened = isClosed || (isBlocked && !hasUnresolvedFirstClassBlockers);
        reopenFromStatus = reopened ? issue.status : null;
        currentIssue = reopenedIssue;

        await logActivity(db, {
          companyId: currentIssue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.updated",
          entityType: "issue",
          entityId: currentIssue.id,
          details: {
            status: "todo",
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
            source: "comment",
            ...(resumeRequested === true
              ? { resumeIntent: true, followUpRequested: true }
              : {}),
            identifier: currentIssue.identifier,
          },
        });
      }

      if (interruptRequested) {
        if (req.actor.type !== "board") {
          res.status(403).json({
            error:
              "Only board users can interrupt active runs from issue comments",
          });
          return;
        }

        const runToInterrupt = await resolveActiveIssueRun(currentIssue);
        if (runToInterrupt) {
          const cancelled = await heartbeat.cancelRun(
            runToInterrupt.id,
            "Interrupted by board comment",
            operatorInterruptCancelOptions({ issueId: currentIssue.id, actor }),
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
              issueId: currentIssue.id,
              details: {
                agentId: cancelled.agentId,
                source: "issue_comment_interrupt",
                issueId: currentIssue.id,
                cancellationKind: "operator_interrupted",
                operatorInterrupted: true,
              },
            });
          }
        }
      }

      const currentExecutionState = parseIssueExecutionState(
        currentIssue.executionState,
      );
      const currentExecutionPolicy = normalizeStoredIssueExecutionPolicy(
        currentIssue.executionPolicy ?? null,
      );
      const shouldAutoApproveReviewComment =
        currentIssue.status === "in_review" &&
        currentExecutionState?.status === "pending" &&
        actorMatchesExecutionParticipant(
          actor,
          currentExecutionState.currentParticipant ?? null,
        ) &&
        isApprovalReviewComment(req.body.body);

      // Persist the comment and the auto-approval state transition atomically when both apply.
      // Without a single transaction, a 422 (or any error) thrown by the status update after the
      // comment is inserted would leave an orphan comment without the corresponding state change.
      let comment: Awaited<ReturnType<typeof svc.addComment>>;
      let fastResponseEnqueued = false;
      if (shouldAutoApproveReviewComment) {
        const transition = applyIssueExecutionPolicyTransition({
          issue: currentIssue,
          policy: currentExecutionPolicy,
          requestedStatus: "done",
          requestedAssigneePatch: {},
          actor: {
            agentId: actor.agentId ?? null,
            userId: actor.actorType === "user" ? actor.actorId : null,
          },
          commentBody: req.body.body,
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

        issueBeforeCommentDecision = currentIssue;
        const updatePatch = {
          ...transition.patch,
          status:
            typeof transition.patch.status === "string"
              ? transition.patch.status
              : "done",
          actorAgentId: actor.agentId ?? null,
          actorUserId: actor.actorType === "user" ? actor.actorId : null,
        };

        const sourceTrust = await sourceTrustForActorWrite(currentIssue, actor);
        const commentOptions = {
          authorType:
            req.body.authorType ??
            (actor.actorType === "agent" ? "agent" : "user"),
          presentation: commentPresentation,
          metadata: req.body.metadata ?? null,
          attachmentIds: req.body.attachmentIds,
          clientRequestId: actor.actorType === "user" ? req.body.clientRequestId : undefined,
          mirrorToSlack: actor.actorType === "user",
          sourceTrust,
        };
        let txResult: {
          comment: Awaited<ReturnType<typeof svc.addComment>>;
          issue: NonNullable<Awaited<ReturnType<typeof svc.update>>>;
        };
        const postCommitActivityPublications: ActivityPublication[] = [];
        const postCommitIssueActions: IssuePostCommitAction[] = [];
        try {
          txResult = await db.transaction(async (tx) => {
            const insertedComment = await svc.addComment(
              id,
              req.body.body,
              {
                agentId: actor.agentId ?? undefined,
                userId: actor.actorType === "user" ? actor.actorId : undefined,
                runId: actor.runId,
                onBehalfOfUserId: authenticatedActorResponsibleUserId(req),
              },
              {
                ...commentOptions,
                authorizationReason: commentAuthorizationReason,
              },
              tx,
            );
            // The swarm request commits with its comment or not at all.
            if (swarmRequested && actor.actorType === "user") {
              await recordAntigravitySwarmRequest(tx as unknown as Db, {
                companyId: currentIssue.companyId, issueId: currentIssue.id, commentId: insertedComment.id, userId: actor.actorId,
              });
            }
            const updated =
              actor.actorType === "user" && currentIssue.status !== "done"
                ? await svc.update(
                    id,
                    updatePatch,
                    tx,
                    postCommitActivityPublications,
                    postCommitIssueActions,
                  )
                : await svc.update(
                    id,
                    updatePatch,
                    tx,
                    undefined,
                    postCommitIssueActions,
                  );
            // Throw (not return null) so drizzle rolls back the inserted comment when the issue
            // has been concurrently deleted between the initial fetch and the in-transaction update.
            if (!updated) throw new AutoApprovalIssueMissingError();

            if (transition.decision && decisionId) {
              await tx.insert(issueExecutionDecisions).values({
                id: decisionId,
                companyId: updated.companyId,
                issueId: updated.id,
                stageId: transition.decision.stageId,
                stageType: transition.decision.stageType,
                actorAgentId: actor.agentId ?? null,
                actorUserId: actor.actorType === "user" ? actor.actorId : null,
                outcome: transition.decision.outcome,
                body: transition.decision.body,
                createdByRunId: actor.runId ?? null,
              });
            }

            return { comment: insertedComment, issue: updated };
          });
        } catch (err) {
          if (err instanceof AutoApprovalIssueMissingError) {
            res.status(404).json({ error: "Issue not found" });
            return;
          }
          throw err;
        }
        for (const publication of postCommitActivityPublications)
          publishActivity(publication);
        await flushIssuePostCommitActions(postCommitIssueActions);
        comment = txResult.comment;
        currentIssue = txResult.issue;
        // Mirror the normal status-change audit trail: every other in_review -> done path
        // emits an `issue.updated` activity, so emit one here too for the auto-approval path.
        if (issueBeforeCommentDecision.status !== currentIssue.status) {
          await logActivity(db, {
            companyId: currentIssue.companyId,
            actorType: actor.actorType,
            actorId: actor.actorId,
            agentId: actor.agentId,
            runId: actor.runId,
            agentApiKeyId: actor.agentApiKeyId,
            action: "issue.updated",
            entityType: "issue",
            entityId: currentIssue.id,
            details: {
              status: currentIssue.status,
              identifier: currentIssue.identifier,
              source: "auto_approval_comment",
              _previous: { status: issueBeforeCommentDecision.status },
            },
          });
        }
        commentDecisionStageWakeup = buildExecutionStageWakeup({
          issueId: currentIssue.id,
          previousState: currentExecutionState,
          nextState: parseIssueExecutionState(currentIssue.executionState),
          interruptedRunId,
          requestedByActorType: actor.actorType,
          requestedByActorId: actor.actorId,
        });
      } else {
        const commentOptions = {
          authorType:
            req.body.authorType ??
            (actor.actorType === "agent" ? "agent" : "user"),
          presentation: commentPresentation,
          metadata: req.body.metadata ?? null,
          attachmentIds: req.body.attachmentIds,
          clientRequestId: actor.actorType === "user" ? req.body.clientRequestId : undefined,
          mirrorToSlack: actor.actorType === "user",
          authorizationReason: commentAuthorizationReason,
          sourceTrust: await sourceTrustForActorWrite(currentIssue, actor),
        };
        const add = (dbOrTx: Db = db) =>
          svc.addComment(
            id,
            req.body.body,
            {
              agentId: actor.agentId ?? undefined,
              userId: actor.actorType === "user" ? actor.actorId : undefined,
              runId: actor.runId,
              onBehalfOfUserId: authenticatedActorResponsibleUserId(req),
            },
            commentOptions,
            dbOrTx,
          );
        const needsFastResponse = actor.actorType === "user" && currentIssue.assigneeAgentId && !["done", "cancelled", "backlog"].includes(currentIssue.status);
        comment = needsFastResponse || swarmRequested ? await db.transaction(async tx => {
          const saved = await add(tx as unknown as Db);
          // The swarm request commits with its comment or not at all.
          if (swarmRequested && actor.actorType === "user") {
            await recordAntigravitySwarmRequest(tx as unknown as Db, {
              companyId: currentIssue.companyId, issueId: currentIssue.id, commentId: saved.id, userId: actor.actorId,
            });
          }
          if (needsFastResponse && actor.actorType === "user" && currentIssue.assigneeAgentId && !["done", "cancelled", "backlog"].includes(currentIssue.status)) {
            await enqueueFastResponse(tx as unknown as Db, { companyId: currentIssue.companyId, issueId: currentIssue.id, agentId: currentIssue.assigneeAgentId,
              responsibleUserId: actor.actorId, sourceCommentId: saved.id, sourceKey: `comment:${saved.id}`, acceptedAt: new Date(saved.createdAt) });
            fastResponseEnqueued = true;
          }
          return saved;
        }) : await add();
      }

      if (!fastResponseEnqueued && actor.actorType === "user" && currentIssue.assigneeAgentId && !["done", "cancelled", "backlog"].includes(currentIssue.status)) {
        await db.transaction(tx => enqueueFastResponse(tx as unknown as Db, { companyId: currentIssue.companyId, issueId: currentIssue.id, agentId: currentIssue.assigneeAgentId,
          responsibleUserId: actor.actorId, sourceCommentId: comment.id, sourceKey: `comment:${comment.id}`, acceptedAt: new Date(comment.createdAt) }))
          .catch(() => logger.warn({ issueId: currentIssue.id }, "fast response admission unavailable"));
      }

      const keyedComment = req.actor.type === "board" && Boolean(req.actor.userId && req.body.clientRequestId);
      const buildCommentActivity = (commentReferenceDiff: ReturnType<typeof issueReferencesSvc.diffIssueReferenceSummary>) => ({
        companyId: currentIssue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        responsibleUserIdOverride: authenticatedActorResponsibleUserId(req),
        action: "issue.comment_added",
        entityType: "issue",
        entityId: currentIssue.id,
        details: {
          commentId: comment.id,
          bodySnippet: comment.body.slice(0, 120),
          identifier: currentIssue.identifier,
          issueTitle: currentIssue.title,
          authorizationReason: commentAuthorizationReason,
          ...(isDirectParentReportDecision(commentAccessDecision)
            ? { directParentReportGrant: true }
            : {}),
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
      if (keyedComment) await completeIssueCommentReceipt(db, issueReferencesSvc, {
        companyId: currentIssue.companyId, issueId: currentIssue.id, commentId: comment.id,
        referenceSummaryBefore: commentReferenceSummaryBefore, activity: buildCommentActivity,
      });
      else await issueReferencesSvc.syncComment(comment.id);
      await externalObjectsSvc.syncCommentSafely(comment.id);
      const goalCommentSteered = await steerAutomaticGoalComment(currentIssue, actor, comment);

      if (actor.runId) {
        await heartbeat
          .reportRunActivity(actor.runId)
          .catch((err) =>
            logger.warn(
              { err, runId: actor.runId },
              "failed to clear detached run warning after issue comment",
            ),
          );
      }

      if (!keyedComment) {
        const commentReferenceSummaryAfter =
          await issueReferencesSvc.listIssueReferenceSummary(currentIssue.id);
        const commentReferenceDiff = issueReferencesSvc.diffIssueReferenceSummary(
          commentReferenceSummaryBefore,
          commentReferenceSummaryAfter,
        );
        await logActivity(db, buildCommentActivity(commentReferenceDiff));
      }

      const expiredInteractions = await issueThreadInteractionService(
        db,
      ).expireRequestConfirmationsSupersededByComment(currentIssue, comment, {
        agentId: actor.agentId,
        userId: actor.actorType === "user" ? actor.actorId : null,
      });
      await logExpiredRequestConfirmations({
        issue: currentIssue,
        interactions: expiredInteractions,
        actor,
        source: "issue.comment",
      });
      let lostReviewPathRef: string | null = null;
      if (
        currentIssue.status === "in_review" &&
        expiredInteractions.length > 0
      ) {
        const reviewAttention = await svc
          .listReviewAttention(currentIssue.companyId, [currentIssue])
          .then((map) => map.get(currentIssue.id));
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

      const commentIsFromAssigneeRun = await commentWasCreatedByAssigneeRun(
        comment,
        currentIssue.assigneeAgentId,
      );
      const swarmWakeContext = swarmRequested ? { antigravitySwarmCommentId: comment.id } : {};

      await revalidateActiveSourceRecoveryAfterCommittedWrite({
        issue: currentIssue,
        trigger: "comment",
        actor,
        statusChanged: reopened || scheduledRetrySupersededByComment,
        resumeRequested: resumeRequested === true,
        reopened,
        blockedToTodoRecovery:
          reopened &&
          reopenFromStatus === "blocked" &&
          currentIssue.status === "todo",
      });

      // Merge all wakeups from this comment into one enqueue per agent to avoid duplicate runs.
      void (async () => {
        type WakeupRequest = NonNullable<
          Parameters<typeof heartbeat.wakeup>[1]
        >;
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
              : currentIssue.id;
          const key = `${agentId}:${wakeIssueId}`;
          if (wakeups.has(key)) return;
          if (wakeIssueId === currentIssue.id && issue.externalConversationState && currentIssue.identifier) {
            wakeup.contextSnapshot = { ...wakeup.contextSnapshot, taskKey: currentIssue.identifier };
          }
          wakeups.set(key, { agentId, wakeup });
        };
        const addDependencyResolvedWakeup = async (input: {
          agentId: string;
          dependentIssueId: string;
          resolvedBlockerIssueId: string;
          blockerIssueIds: string[];
          blockedTransitionAt?: Date | string | null;
        }) => {
          const idempotencyKey = buildIssueBlockersResolvedWakeStateKey({
            dependentIssueId: input.dependentIssueId,
            blockerIssueIds: input.blockerIssueIds,
            blockedTransitionAt: input.blockedTransitionAt,
          });
          try {
            const existingWake =
              await findExistingIssueBlockersResolvedWakeForReadyState(db, {
                companyId: currentIssue.companyId,
                dependentIssueId: input.dependentIssueId,
                blockerIssueIds: input.blockerIssueIds,
                blockedTransitionAt: input.blockedTransitionAt,
              });
            if (existingWake) return;
          } catch (err) {
            logger.warn(
              { err, issueId: input.dependentIssueId, idempotencyKey },
              "failed to check existing dependency wake before issue comment wake",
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
              mutation: "comment",
            },
            idempotencyKey,
            requestedByActorType: actor.actorType,
            requestedByActorId: actor.actorId,
            contextSnapshot: {
              issueId: input.dependentIssueId,
              taskId: input.dependentIssueId,
              wakeReason: ISSUE_BLOCKERS_RESOLVED_WAKE_REASON,
              source: "issue.blockers_resolved",
              resolvedBlockerIssueId: input.resolvedBlockerIssueId,
              blockerIssueIds: input.blockerIssueIds,
            },
          });
        };

        if (commentDecisionStageWakeup) {
          addWakeup(
            commentDecisionStageWakeup.agentId,
            commentDecisionStageWakeup.wakeup,
          );
        }

        // Re-fetch immediately before deciding whether to wake anyone: outside
        // the reopen/auto-approval branches above, `currentIssue` is still the
        // snapshot read before the comment was inserted, so a concurrent
        // close/unassign/reassign landing in that window would otherwise wake
        // the wrong (or no-longer-relevant) agent off stale state. The comment
        // is already committed, so a failed re-fetch is logged and falls back to
        // the in-hand snapshot rather than aborting this best-effort wake block.
        const wakeIssueSnapshot =
          (await svc.getById(currentIssue.id).catch((err) => {
            logger.warn(
              { err, issueId: currentIssue.id },
              "failed to re-fetch issue for comment wake decision; falling back to in-hand snapshot",
            );
            return null;
          })) ?? currentIssue;
        const assigneeId = wakeIssueSnapshot.assigneeAgentId;
        const actorIsAgent = actor.actorType === "agent";
        const selfComment =
          (actorIsAgent && actor.actorId === assigneeId) ||
          commentIsFromAssigneeRun;
        // Re-derive closed-ness from the post-mutation issue so the auto-approval
        // transition (in_review -> done) suppresses a stale `issue_commented` wake
        // to the returnAssignee for an already-completed issue.
        // An explicit resume from the run that still owns this issue is redundant;
        // explicit resume from a completed prior run remains a valid new turn.
        const shouldWakeAssigneeForComment = shouldWakeAssigneeForIssueComment({
          selfComment,
          resumeRequested: resumeRequested === true,
          commentCreatedByRunId: comment.createdByRunId,
          issueAtCommentStart: issue,
          reopened,
          currentStatus: wakeIssueSnapshot.status,
        });
        if (assigneeId && !goalCommentSteered && shouldWakeAssigneeForComment) {
          if (reopened) {
            addWakeup(assigneeId, {
              source: "automation",
              triggerDetail: "system",
              reason: "issue_reopened_via_comment",
              payload: {
                issueId: currentIssue.id,
                commentId: comment.id,
                reopenedFrom: reopenFromStatus,
                mutation: "comment",
                ...(resumeRequested === true
                  ? { resumeIntent: true, followUpRequested: true }
                  : {}),
                ...(interruptedRunId ? { interruptedRunId } : {}),
              },
              requestedByActorType: actor.actorType,
              requestedByActorId: actor.actorId,
              contextSnapshot: {
                issueId: currentIssue.id,
                taskId: currentIssue.id,
                commentId: comment.id,
                wakeCommentId: comment.id,
                ...swarmWakeContext,
                source: "issue.comment.reopen",
                wakeReason: "issue_reopened_via_comment",
                reopenedFrom: reopenFromStatus,
                ...(resumeRequested === true
                  ? { resumeIntent: true, followUpRequested: true }
                  : {}),
                ...(interruptedRunId ? { interruptedRunId } : {}),
              },
            });
          } else {
            addWakeup(assigneeId, {
              source: "automation",
              triggerDetail: "system",
              reason: "issue_commented",
              payload: {
                issueId: currentIssue.id,
                commentId: comment.id,
                mutation: "comment",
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
                issueId: currentIssue.id,
                taskId: currentIssue.id,
                commentId: comment.id,
                wakeCommentId: comment.id,
                ...swarmWakeContext,
                source: "issue.comment",
                wakeReason: "issue_commented",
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
          issueBeforeCommentDecision.status !== "done" &&
          currentIssue.status === "done";
        if (becameDone) {
          const dependents = await svc.listWakeableBlockedDependents(
            currentIssue.id,
          );
          await svc.unblockReadyDependentsWithoutAssignee(currentIssue.id);
          for (const dependent of dependents) {
            await addDependencyResolvedWakeup({
              agentId: dependent.assigneeAgentId,
              dependentIssueId: dependent.id,
              resolvedBlockerIssueId: currentIssue.id,
              blockerIssueIds: dependent.blockerIssueIds,
              blockedTransitionAt: dependent.blockedTransitionAt,
            });
          }
        }

        const becameTerminal =
          !["done", "cancelled"].includes(issueBeforeCommentDecision.status) &&
          ["done", "cancelled"].includes(currentIssue.status);
        if (becameTerminal) {
          const expiredInteractions = await issueThreadInteractionService(
            db,
          ).expirePendingInteractionsForTerminalIssue(currentIssue, {
            agentId: actor.agentId,
            userId: actor.actorType === "user" ? actor.actorId : null,
          });
          await logExpiredRequestConfirmations({
            issue: currentIssue,
            interactions: expiredInteractions,
            actor,
            source: "issue.status_transition.issue_closed",
          });
          await destroyReusableSandboxLeasesForTerminalIssue(currentIssue);
        }
        if (becameTerminal && currentIssue.parentId) {
          const parent = await svc.getWakeableParentAfterChildCompletion(
            currentIssue.parentId,
          );
          if (parent) {
            addWakeup(parent.assigneeAgentId, {
              source: "automation",
              triggerDetail: "system",
              reason: "issue_children_completed",
              payload: {
                issueId: parent.id,
                completedChildIssueId: currentIssue.id,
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
                completedChildIssueId: currentIssue.id,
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
                  : currentIssue.id;
              return logActivity(db, {
                companyId: currentIssue.companyId,
                actorType: "system",
                actorId: "issue_comment",
                agentId,
                runId: actor.runId,
                agentApiKeyId: actor.agentApiKeyId,
                action: "issue.blockers_resolved_wake_emitted",
                entityType: "issue",
                entityId: dependentIssueId,
                details: {
                  source: wakeup.contextSnapshot?.source ?? "issue.comment",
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
                { err, issueId: currentIssue.id, agentId },
                "failed to wake agent on issue comment",
              ),
            );
        }
      })();


      await queueTaskWatchdogEvaluation(currentIssue, actor.runId);
      // The swarm marker comes from the request record committed with the comment.
      const [response] = swarmRequested
        ? await withAntigravitySwarmMarkers(db, currentIssue.companyId, currentIssue.id, [comment])
        : [comment];
      res.status(201).json(response);
    },
  );
}
