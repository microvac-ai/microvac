import { issueComments } from "@paperclipai/db";
import {
  acceptIssueThreadInteractionSchema,
  cancelIssueThreadInteractionSchema,
  createIssueThreadInteractionSchema,
  rejectIssueThreadInteractionSchema,
  resolveConfirmationFromCommentSchema,
  respondAnyIssueThreadInteractionSchema,
  skipIssueThreadInteractionSchema,
  submitIssueThreadInteractionVerdictsSchema,
  withdrawIssueThreadInteractionSchema,
} from "@paperclipai/shared";
import { and, eq } from "drizzle-orm";
import type { Router } from "express";
import { HttpError, badRequest, forbidden, notFound, unprocessable } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { validate } from "../../middleware/validate.js";
import { attentionHandledDetails, attentionHandledFor } from "../../services/attention-receipts.js";
import { recordDeclinedInteractionRead } from "../../services/chat-interaction-outcome-report.js";
import { resolveConfirmationFromComment } from "../../services/confirmation-comment-resolution.js";
import { issueThreadInteractionService, logActivity } from "../../services/index.js";
import { queueIssueAssignmentWakeup } from "../../services/issue-assignment-wakeup.js";
import { issueThreadInteractionAttentionAgentAllowed } from "../../services/issue-thread-interaction-resolution.js";
import { readAcceptedPlanConfirmationTarget } from "../../services/issues.js";
import { isAppQuestionCardKey } from "../../services/mcp-elicitation.js";
import {
  requestNativeQuestionRunCancellation,
  validateNativeQuestionResponseInput,
} from "../../services/native-runtime/native-question-bridge.js";
import { enqueueOwnQuestionDismissalWake } from "../../services/native-runtime/own-question-wait.js";
import { assertCanResolveProposal } from "../../services/secret-proposal-authorization.js";
import { assertBoard, getAccessibleResource, getActorInfo } from "../authz.js";
import { readToolActionExecutionStatus } from "./interaction-wake-context.js";
import {
  buildRequestItemVerdictsWakeIdempotencyKey,
  queueResolvedInteractionContinuationWakeup,
} from "./interaction-wakeup.js";
import { withdrawIssueThreadInteractionAndNotify } from "./interaction-withdrawal.js";
import { readNonEmptyString, readObject } from "./json-values.js";
import type { IssueInteractionRouteDeps } from "./interaction-route-deps.js";

function secretProposalExecutionErrorCode(error: unknown) {
  if (error instanceof HttpError) {
    const details = readObject(error.details);
    return readNonEmptyString(details.code) ?? `http_${error.status}`;
  }
  return "secret_proposal_execution_failed";
}

export function registerIssueInteractionRoutes(router: Router, deps: IssueInteractionRouteDeps) {
  const {
    db,
    svc,
    opts,
    heartbeat,
    secretProposals,
    questionResponseDeliveries,
    getIssueById,
    assertLowTrustControlPlaneDenied,
    assertIssueReadAllowed,
    requireAgentRunId,
    assertAgentIssueMutationAllowed,
    getIssueThreadInteractionResolutionAuthorization,
    assertSuggestedTaskEffectsAllowed,
    assertPendingReviewInteractionVerdictAllowed,
    assertIssueThreadInteractionWithdrawalAllowed,
  } = deps;

  router.get("/issues/:id/interactions", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      getIssueById(req, id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertIssueReadAllowed(req, res, issue))) return;
    const interactions =
      await issueThreadInteractionService(db).listForIssue(issue.id, issue);
    if (req.actor.type === "agent" && req.actor.agentId && req.actor.runId) {
      await recordDeclinedInteractionRead(db, { companyId: issue.companyId, agentId: req.actor.agentId, runId: req.actor.runId,
        issue, interactions: interactions as Parameters<typeof recordDeclinedInteractionRead>[1]["interactions"] })
        .catch(error => logger.warn({ err: error, runId: req.actor.runId }, "could not record the declined actions a run read"));
    }
    res.json(interactions);
  });

  router.post(
    "/issues/:id/interactions",
    validate(createIssueThreadInteractionSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      if (req.actor.type === "agent") {
        if (
          !(await assertAgentIssueMutationAllowed(req, res, issue, {
            allowVisibleIssueWrite: true,
          }))
        )
          return;
        if (
          await assertLowTrustControlPlaneDenied(
            req,
            res,
            issue.companyId,
            issue,
          )
        )
          return;
      } else {
        assertBoard(req);
      }

      const actor = getActorInfo(req);
      const agentSourceRunId =
        req.actor.type === "agent" ? requireAgentRunId(req, res) : null;
      if (req.actor.type === "agent" && !agentSourceRunId) return;
      if (
        req.body.kind === "request_confirmation" &&
        req.body.addresseeAgentId &&
        req.body.payload?.toolAction !== undefined
      ) {
        throw badRequest(
          "Tool-action confirmations cannot be addressed to agents",
        );
      }
      if (
        req.body.kind === "request_confirmation" &&
        req.body.payload?.toolAction !== undefined
      ) {
        throw unprocessable(
          "payload.toolAction is server-owned metadata and cannot be supplied when creating an interaction",
        );
      }
      if (
        req.body.kind === "request_confirmation" &&
        req.body.payload?.secretProposal !== undefined
      ) {
        throw unprocessable(
          "payload.secretProposal is server-owned metadata and cannot be supplied when creating an interaction",
        );
      }

      // Plan-document confirmation targets are validated authoritatively inside
      // issueThreadInteractionService.create, which re-reads the plan document's
      // latest revision and rejects a stale/missing target under the same insert
      // transaction (see assertRequestConfirmationTargetIsCurrent). We deliberately
      // do not pre-check the revision here: a separate route-level read would be
      // non-atomic with the insert and only duplicate the service gate.
      const interaction = await issueThreadInteractionService(db).create(
        issue,
        {
          ...req.body,
          sourceRunId:
            req.actor.type === "agent"
              ? agentSourceRunId
              : (req.body.sourceRunId ?? null),
        },
        {
          identityContextId: req.actor.identityContextId,
          agentId: actor.agentId,
          userId: actor.actorType === "user" ? actor.actorId : null,
        },
      );

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.thread_interaction_created",
        entityType: "issue",
        entityId: issue.id,
        details: {
          interactionId: interaction.id,
          interactionKind: interaction.kind,
          interactionStatus: interaction.status,
          continuationPolicy: interaction.continuationPolicy,
          addresseeAgentId: interaction.addresseeAgentId ?? null,
          addresseeUserId: interaction.addresseeUserId ?? null,
          requestedResolverPolicy: interaction.requestedResolverPolicy,
          effectiveResolverPolicy: interaction.effectiveResolverPolicy,
          resolverPolicyProvenance: interaction.resolverPolicyProvenance,
          effectiveResolverPolicySource:
            interaction.effectiveResolverPolicySource,
        },
      });

      if (
        interaction.addresseeAgentId &&
        issueThreadInteractionAttentionAgentAllowed({
          agentId: interaction.addresseeAgentId,
          interaction,
          governedAction:
            interaction.kind === "request_confirmation" &&
            typeof interaction.payload === "object" &&
            interaction.payload !== null &&
            "toolAction" in interaction.payload &&
            interaction.payload.toolAction !== undefined,
        })
      ) {
        void heartbeat
          .wakeup(interaction.addresseeAgentId, {
            source: "automation",
            triggerDetail: "system",
            reason: "interaction_pending",
            payload: {
              issueId: issue.id,
              interactionId: interaction.id,
              interactionKind: interaction.kind,
              sourceCommentId: interaction.sourceCommentId ?? null,
              sourceRunId: interaction.sourceRunId ?? null,
              mutation: "interaction",
            },
            idempotencyKey: `interaction-pending:${interaction.id}`,
            requestedByActorType: actor.actorType,
            requestedByActorId: actor.actorId,
            contextSnapshot: {
              issueId: issue.id,
              taskId: issue.id,
              interactionId: interaction.id,
              interactionKind: interaction.kind,
              sourceCommentId: interaction.sourceCommentId ?? null,
              sourceRunId: interaction.sourceRunId ?? null,
              wakeReason: "interaction_pending",
              source: "issue.interaction.created",
            },
          })
          .catch((err) =>
            logger.warn(
              {
                err,
                issueId: issue.id,
                interactionId: interaction.id,
                agentId: interaction.addresseeAgentId,
              },
              "failed to wake addressee on issue interaction creation",
            ),
          );
      }

      res.status(201).json(interaction);
    },
  );

  router.post(
    "/issues/:id/interactions/:interactionId/resolve-from-comment",
    validate(resolveConfirmationFromCommentSchema),
    async (req, res) => {
      const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
      if (!issue) return;
      if (req.actor.type !== "agent") throw forbidden("Conversational resolution requires the responding agent run");
      const [replyComment] = await db.select({ authorUserId: issueComments.authorUserId }).from(issueComments).where(and(
        eq(issueComments.id, req.body.commentId), eq(issueComments.companyId, issue.companyId),
        eq(issueComments.issueId, issue.id), eq(issueComments.authorType, "user"),
      ));
      const authorization = await getIssueThreadInteractionResolutionAuthorization(
        req, res, issue, req.params.interactionId as string, replyComment?.authorUserId ?? null,
      );
      if (!authorization) return;
      const actor = getActorInfo(req);
      const result = await resolveConfirmationFromComment(db, {
        companyId: issue.companyId, issueId: issue.id,
        interactionId: req.params.interactionId as string,
        input: req.body,
        actor: { agentId: actor.agentId!, runId: actor.runId!,
          resolverPolicyRestriction: authorization.resolutionAuthorization.resolverPolicyRestriction },
      });
      // The authenticated responding run already owns this turn. Do not enqueue
      // another self-wake or restart its session after it records the answer.
      res.json(result);
    },
  );

  router.post(
    "/issues/:id/interactions/:interactionId/accept",
    validate(acceptIssueThreadInteractionSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const interactionId = req.params.interactionId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      const authorizedResolution =
        await getIssueThreadInteractionResolutionAuthorization(
          req,
          res,
          issue,
          interactionId,
        );
      if (!authorizedResolution) return;
      const { interactionSvc, current, resolutionAuthorization } =
        authorizedResolution;
      if (current.kind === "connection_intent") {
        throw unprocessable(
          "Connection intents must be resolved through the connection intent endpoints",
        );
      }
      const suggestedTaskEffectsAuthorized =
        current.kind === "suggest_tasks"
          ? await assertSuggestedTaskEffectsAllowed(
              req,
              res,
              issue,
              current,
              req.body.selectedClientKeys,
            )
          : true;
      if (!suggestedTaskEffectsAuthorized) return;

      const actor = getActorInfo(req);
      if (
        current.kind === "request_confirmation" &&
        current.payload.toolAction
      ) {
        if (!opts.approveToolActionRequest)
          throw unprocessable("Tool review resolution is unavailable");
        await opts.approveToolActionRequest({
          companyId: issue.companyId,
          issueId: issue.id,
          interactionId: current.id,
          actionRequestId: current.payload.toolAction.actionRequestId,
          rememberAction: req.body.rememberAction === true,
          actor: {
            agentId: actor.agentId,
            userId: actor.actorType === "user" ? actor.actorId : null,
          },
        });
        res.json(await interactionSvc.getById(current.id));
        return;
      }
      if (req.body.rememberAction)
        throw unprocessable(
          "Remembered permission is only supported for tool reviews",
        );
      // Who the card was for, read before the answer (PAP-749 plan §6).
      const handledFor = await attentionHandledFor(
        db,
        issue.companyId,
        { sourceKind: "issue_thread_interaction", sourceId: interactionId },
        actor.actorType === "user" ? actor.actorId : null,
      );
      const { interaction, createdIssues, continuationIssue } =
        await interactionSvc.acceptInteraction(issue, interactionId, req.body, {
          agentId: actor.agentId,
          runId: actor.runId,
          userId: actor.actorType === "user" ? actor.actorId : null,
          resolverPolicyRestriction:
            resolutionAuthorization.resolverPolicyRestriction,
          suggestedTaskEffectsAuthorized,
        });
      const toolAction =
        interaction.payload && typeof interaction.payload === "object"
          ? (
              interaction.payload as {
                toolAction?: { actionRequestId?: unknown };
              }
            ).toolAction
          : null;
      const secretProposal =
        interaction.payload && typeof interaction.payload === "object"
          ? (
              interaction.payload as {
                secretProposal?: { proposalId?: unknown; configPath?: unknown };
              }
            ).secretProposal
          : null;
      let continuationInteraction = interaction;
      if (
        interaction.kind === "request_confirmation" &&
        interaction.status === "accepted" &&
        typeof toolAction?.actionRequestId === "string" &&
        opts.approveToolActionRequest
      ) {
        const approvalResult = await opts.approveToolActionRequest({
          companyId: issue.companyId,
          issueId: issue.id,
          interactionId: interaction.id,
          actionRequestId: toolAction.actionRequestId,
          actor: {
            agentId: actor.agentId,
            userId: actor.actorType === "user" ? actor.actorId : null,
          },
        });
        const approval = readObject(approvalResult);
        const executionStatus = readToolActionExecutionStatus(approval.status);
        if (executionStatus) {
          const currentResult = readObject(interaction.result);
          continuationInteraction = {
            ...interaction,
            result: {
              ...currentResult,
              toolAction: {
                version: 1,
                status: executionStatus,
                errorMessage: readNonEmptyString(approval.error),
                resultSummary: readNonEmptyString(approval.resultSummary),
                updatedAt: new Date().toISOString(),
              },
            } as typeof interaction.result,
          };
        }
      }
      if (
        interaction.kind === "request_confirmation" &&
        interaction.status === "accepted" &&
        typeof secretProposal?.proposalId === "string"
      ) {
        const resolvedByUserId =
          actor.actorType === "user" ? actor.actorId : "board";
        try {
          if (opts.approveSecretProposal) {
            await opts.approveSecretProposal({
              companyId: issue.companyId,
              issueId: issue.id,
              interactionId: interaction.id,
              proposalId: secretProposal.proposalId,
              actor: {
                agentId: actor.agentId,
                userId: actor.actorType === "user" ? actor.actorId : null,
              },
            });
          } else {
            const proposal = await secretProposals.getById(
              issue.companyId,
              secretProposal.proposalId,
            );
            if (
              !proposal ||
              proposal.kind !== "binding" ||
              proposal.originIssueId !== issue.id ||
              proposal.interactionId !== interaction.id
            ) {
              throw notFound("Secret proposal not found");
            }
            await secretProposals.approve(issue.companyId, proposal.id, {
              resolvedByUserId,
              assertCanResolve: (lockedProposal, txDb) =>
                assertCanResolveProposal({
                  db: txDb,
                  actor: req.actor,
                  companyId: issue.companyId,
                  proposal: lockedProposal,
                }),
            });
          }
          continuationInteraction =
            await interactionSvc.recordSecretProposalExecutionResult(
              issue,
              interaction.id,
              secretProposal.proposalId,
              { status: "executed" },
            );
        } catch (error) {
          const errorCode = secretProposalExecutionErrorCode(error);
          continuationInteraction =
            await interactionSvc.recordSecretProposalExecutionResult(
              issue,
              interaction.id,
              secretProposal.proposalId,
              { status: "failed", errorCode },
            );
          const recordedResult = readObject(continuationInteraction.result);
          const recordedSecretProposal = readObject(
            recordedResult.secretProposal,
          );
          if (recordedSecretProposal.status !== "executed") {
            const configPath =
              typeof secretProposal.configPath === "string"
                ? secretProposal.configPath
                : "unknown";
            try {
              await svc.addComment(
                issue.id,
                `Secret binding execution failed\n\n- Config path: \`${configPath}\`\n- Error code: \`${errorCode}\`\n- Binding created: **no**`,
                { userId: resolvedByUserId },
              );
            } catch (commentError) {
              logger.warn(
                {
                  err: commentError,
                  issueId: issue.id,
                  interactionId: interaction.id,
                  errorCode,
                },
                "failed to post secret proposal execution failure comment",
              );
            }
          }
        }
      }
      const continuationWakeIssue = continuationIssue ?? issue;

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action:
          interaction.status === "expired"
            ? "issue.thread_interaction_expired"
            : "issue.thread_interaction_accepted",
        entityType: "issue",
        entityId: issue.id,
        details: {
          interactionId: interaction.id,
          interactionKind: interaction.kind,
          interactionStatus: interaction.status,
          resolutionActorKind: actor.actorType,
          requestedResolverPolicy: interaction.requestedResolverPolicy,
          effectiveResolverPolicy: interaction.effectiveResolverPolicy,
          resolverPolicyProvenance: interaction.resolverPolicyProvenance,
          effectiveResolverPolicySource:
            interaction.effectiveResolverPolicySource,
          resolverAuthorizationReason: resolutionAuthorization.decision.reason,
          createdTaskCount:
            interaction.kind === "suggest_tasks"
              ? (interaction.result?.createdTasks?.length ?? 0)
              : 0,
          skippedTaskCount:
            interaction.kind === "suggest_tasks"
              ? (interaction.result?.skippedClientKeys?.length ?? 0)
              : 0,
          // The receipt uses the history verb: an accepted card reads
          // "Approved by @x", an answered one "Answered by @x" (PAP-767).
          ...(interaction.status === "expired" ? {} : attentionHandledDetails(handledFor, interaction.status === "answered" ? "answered" : "approved")),
        },
      });

      if (continuationIssue) {
        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.updated",
          entityType: "issue",
          entityId: issue.id,
          details: {
            identifier: issue.identifier,
            status: continuationIssue.status,
            ...(continuationIssue.workMode
              ? { workMode: continuationIssue.workMode }
              : {}),
            assigneeAgentId: continuationIssue.assigneeAgentId ?? null,
            assigneeUserId: continuationIssue.assigneeUserId ?? null,
            source: "request_confirmation_accept",
            interactionId: interaction.id,
            _previous: {
              status: issue.status,
              workMode: issue.workMode,
              assigneeAgentId: issue.assigneeAgentId ?? null,
              assigneeUserId: issue.assigneeUserId ?? null,
            },
          },
        });
      }

      for (const createdIssue of createdIssues) {
        void queueIssueAssignmentWakeup({
          heartbeat,
          issue: createdIssue,
          reason: "issue_assigned",
          mutation: "interaction_accept",
          contextSource: "issue.interaction.accept",
          requestedByActorType: actor.actorType,
          requestedByActorId: actor.actorId,
        });
      }

      const acceptedPlanTarget =
        interaction.kind === "request_confirmation"
          ? readAcceptedPlanConfirmationTarget(interaction.payload, issue.id)
          : null;
      const acceptedPlanConfirmation =
        interaction.kind === "request_confirmation" &&
        interaction.status === "accepted" &&
        acceptedPlanTarget?.issueId === issue.id &&
        acceptedPlanTarget.key === "plan";
      await queueResolvedInteractionContinuationWakeup({
        db,
        heartbeat,
        issue: { ...continuationWakeIssue, companyId: issue.companyId },
        interaction: continuationInteraction,
        actor,
        source: "issue.interaction.accept",
        forceFreshSession: acceptedPlanConfirmation,
        workspaceRefreshReason: acceptedPlanConfirmation
          ? "accepted_plan_confirmation"
          : null,
      });

      res.json(continuationInteraction);
    },
  );

  router.post(
    "/issues/:id/interactions/:interactionId/reject",
    validate(rejectIssueThreadInteractionSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const interactionId = req.params.interactionId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      const authorizedResolution =
        await getIssueThreadInteractionResolutionAuthorization(
          req,
          res,
          issue,
          interactionId,
        );
      if (!authorizedResolution) return;
      const { interactionSvc, current, resolutionAuthorization } =
        authorizedResolution;
      if (current.kind === "connection_intent") {
        throw unprocessable(
          "Connection intents must be resolved through the connection intent endpoints",
        );
      }

      const actor = getActorInfo(req);
      if (
        current.kind === "request_confirmation" &&
        current.payload.toolAction
      ) {
        if (!opts.declineToolActionRequest)
          throw unprocessable("Tool review resolution is unavailable");
        await opts.declineToolActionRequest({
          companyId: issue.companyId,
          issueId: issue.id,
          interactionId: current.id,
          actionRequestId: current.payload.toolAction.actionRequestId,
          reason: req.body.reason,
          actor: {
            agentId: actor.agentId,
            userId: actor.actorType === "user" ? actor.actorId : null,
          },
        });
        res.json(await interactionSvc.getById(current.id));
        return;
      }
      // Who the card was for, read before the answer (PAP-749 plan §6).
      const handledFor = await attentionHandledFor(
        db,
        issue.companyId,
        { sourceKind: "issue_thread_interaction", sourceId: interactionId },
        actor.actorType === "user" ? actor.actorId : null,
      );
      const interaction = await interactionSvc.rejectInteraction(
        issue,
        interactionId,
        req.body,
        {
          agentId: actor.agentId,
          runId: actor.runId,
          userId: actor.actorType === "user" ? actor.actorId : null,
          resolverPolicyRestriction:
            resolutionAuthorization.resolverPolicyRestriction,
        },
      );

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action:
          interaction.status === "expired"
            ? "issue.thread_interaction_expired"
            : "issue.thread_interaction_rejected",
        entityType: "issue",
        entityId: issue.id,
        details: {
          interactionId: interaction.id,
          interactionKind: interaction.kind,
          interactionStatus: interaction.status,
          resolutionActorKind: actor.actorType,
          requestedResolverPolicy: interaction.requestedResolverPolicy,
          effectiveResolverPolicy: interaction.effectiveResolverPolicy,
          resolverPolicyProvenance: interaction.resolverPolicyProvenance,
          effectiveResolverPolicySource:
            interaction.effectiveResolverPolicySource,
          resolverAuthorizationReason: resolutionAuthorization.decision.reason,
          rejectionReason:
            interaction.kind === "suggest_tasks"
              ? (interaction.result?.rejectionReason ?? null)
              : interaction.kind === "request_confirmation" ||
                  interaction.kind === "request_checkbox_confirmation"
                ? (interaction.result?.reason ?? null)
                : null,
          // Reject and Revise… both record "Changes requested" (PAP-767).
          ...(interaction.status === "expired" ? {} : attentionHandledDetails(handledFor, "changes_requested")),
        },
      });

      await queueResolvedInteractionContinuationWakeup({
        db,
        heartbeat,
        issue,
        interaction,
        actor,
        source: "issue.interaction.reject",
      });

      res.json(interaction);
    },
  );

  router.post(
    "/issues/:id/interactions/:interactionId/respond",
    validate(respondAnyIssueThreadInteractionSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const interactionId = req.params.interactionId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      const authorizedResolution =
        await getIssueThreadInteractionResolutionAuthorization(
          req,
          res,
          issue,
          interactionId,
        );
      if (!authorizedResolution) return;
      const { interactionSvc, current, resolutionAuthorization } =
        authorizedResolution;

      const actor = getActorInfo(req);
      if ("pluginCard" in req.body) {
        // Microvac (ADR 0015): the card's plugin validates the answer.
        const answered = await interactionSvc.answerPluginCard(issue, interactionId, req.body, {
          agentId: actor.agentId,
          runId: actor.runId,
          userId: actor.actorType === "user" ? actor.actorId : null,
          resolverPolicyRestriction: resolutionAuthorization.resolverPolicyRestriction,
        });
        await logActivity(db, {
          companyId: issue.companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action: "issue.thread_interaction_answered",
          entityType: "issue",
          entityId: issue.id,
          details: {
            interactionId: answered.id,
            interactionKind: answered.kind,
            interactionStatus: answered.status,
            resolutionActorKind: actor.actorType,
            resolverAuthorizationReason: resolutionAuthorization.decision.reason,
          },
        });
        await queueResolvedInteractionContinuationWakeup({
          db, heartbeat, issue, interaction: answered, actor, source: "issue.interaction.respond",
        });
        res.json(answered);
        return;
      }
      if (current.kind === "ask_user_questions") {
        await validateNativeQuestionResponseInput(current, req.body);
      }
      // Who the card was for, read before the answer (PAP-749 plan §6).
      const handledFor = await attentionHandledFor(
        db,
        issue.companyId,
        { sourceKind: "issue_thread_interaction", sourceId: interactionId },
        actor.actorType === "user" ? actor.actorId : null,
      );
      const interaction = await interactionSvc.answerQuestions(
        issue,
        interactionId,
        req.body,
        {
          agentId: actor.agentId,
          runId: actor.runId,
          userId: actor.actorType === "user" ? actor.actorId : null,
          resolverPolicyRestriction:
            resolutionAuthorization.resolverPolicyRestriction,
        },
      );

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.thread_interaction_answered",
        entityType: "issue",
        entityId: issue.id,
        details: {
          interactionId: interaction.id,
          interactionKind: interaction.kind,
          interactionStatus: interaction.status,
          resolutionActorKind: actor.actorType,
          requestedResolverPolicy: interaction.requestedResolverPolicy,
          effectiveResolverPolicy: interaction.effectiveResolverPolicy,
          resolverPolicyProvenance: interaction.resolverPolicyProvenance,
          effectiveResolverPolicySource:
            interaction.effectiveResolverPolicySource,
          resolverAuthorizationReason: resolutionAuthorization.decision.reason,
          answeredQuestionCount:
            interaction.kind === "ask_user_questions"
              ? (interaction.result?.answers?.length ?? 0)
              : 0,
          ...(interaction.status === "answered" ? attentionHandledDetails(handledFor, "answered") : {}),
        },
      });

      await questionResponseDeliveries.deliver(interaction.id).catch((err) => {
        logger.warn(
          {
            err,
            companyId: issue.companyId,
            issueId: issue.id,
            interactionId: interaction.id,
          },
          "synchronous question response delivery failed; durable outbox will retry",
        );
      });

      res.json(interaction);
    },
  );

  router.post(
    "/issues/:id/interactions/:interactionId/verdicts",
    validate(submitIssueThreadInteractionVerdictsSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const interactionId = req.params.interactionId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      const authorizedResolution =
        await getIssueThreadInteractionResolutionAuthorization(
          req,
          res,
          issue,
          interactionId,
        );
      if (!authorizedResolution) return;
      const { interactionSvc, resolutionAuthorization } = authorizedResolution;

      const actor = getActorInfo(req);
      // Who the card was for, read before the answer (PAP-749 plan §6).
      const handledFor = await attentionHandledFor(
        db,
        issue.companyId,
        { sourceKind: "issue_thread_interaction", sourceId: interactionId },
        actor.actorType === "user" ? actor.actorId : null,
      );
      const { interaction, newlyResolvedItemIds } =
        await interactionSvc.submitItemVerdicts(
          issue,
          interactionId,
          req.body,
          {
            agentId: actor.agentId,
            runId: actor.runId,
            userId: actor.actorType === "user" ? actor.actorId : null,
            resolverPolicyRestriction:
              resolutionAuthorization.resolverPolicyRestriction,
          },
        );

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action:
          interaction.status === "expired"
            ? "issue.thread_interaction_expired"
            : "issue.thread_interaction_item_verdicts_submitted",
        entityType: "issue",
        entityId: issue.id,
        details: {
          interactionId: interaction.id,
          interactionKind: interaction.kind,
          interactionStatus: interaction.status,
          resolutionActorKind: actor.actorType,
          requestedResolverPolicy: interaction.requestedResolverPolicy,
          effectiveResolverPolicy: interaction.effectiveResolverPolicy,
          resolverPolicyProvenance: interaction.resolverPolicyProvenance,
          effectiveResolverPolicySource:
            interaction.effectiveResolverPolicySource,
          resolverAuthorizationReason: resolutionAuthorization.decision.reason,
          submittedVerdictCount: Array.isArray(req.body?.verdicts)
            ? req.body.verdicts.length
            : 0,
          newlyResolvedItemCount: newlyResolvedItemIds.length,
          newlyResolvedItemIds,
          complete:
            interaction.kind === "request_item_verdicts"
              ? (interaction.result?.complete ?? false)
              : false,
          // Only the verdict that completes the review closes the card.
          ...(interaction.status === "answered" ? attentionHandledDetails(handledFor, "answered") : {}),
        },
      });

      if (newlyResolvedItemIds.length > 0) {
        await queueResolvedInteractionContinuationWakeup({
          db,
          heartbeat,
          issue,
          interaction,
          actor,
          source: "issue.interaction.verdicts",
          newlyResolvedItemIds,
          idempotencyKey: buildRequestItemVerdictsWakeIdempotencyKey({
            issueId: issue.id,
            interactionId: interaction.id,
          }),
        });
      }

      res.json(interaction);
    },
  );

  router.post(
    "/issues/:id/interactions/:interactionId/withdraw",
    validate(withdrawIssueThreadInteractionSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const interactionId = req.params.interactionId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;

      const interactionSvc = issueThreadInteractionService(db);
      const current = await interactionSvc.getForIssue(issue, interactionId);
      if (
        !(await assertIssueThreadInteractionWithdrawalAllowed(
          req,
          res,
          issue,
          current,
        ))
      )
        return;
      await assertPendingReviewInteractionVerdictAllowed(req, issue, current);

      const interaction = await withdrawIssueThreadInteractionAndNotify({
        db,
        heartbeat,
        issue,
        interactionId,
        body: req.body,
        actor: getActorInfo(req),
      });
      res.json(interaction);
    },
  );

  router.post(
    "/issues/:id/interactions/:interactionId/dismiss",
    async (req, res) => {
      assertBoard(req);
      const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
      if (!issue) return;
      if (!(await assertIssueReadAllowed(req, res, issue))) return;
      const actor = getActorInfo(req);
      const interaction = await issueThreadInteractionService(db).dismissInteraction(
        issue, req.params.interactionId as string,
        { userId: actor.actorType === "user" ? actor.actorId : null },
        async (tx) => {
          await enqueueOwnQuestionDismissalWake(tx, {
            companyId: issue.companyId, issueId: issue.id, interactionId: req.params.interactionId as string,
          });
        },
      );
      await logActivity(db, {
        companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
        action: "issue.thread_interaction_dismissed", entityType: "issue", entityId: issue.id,
        details: { interactionId: interaction.id, interactionKind: interaction.kind },
      });
      res.json(interaction);
    },
  );

  router.post(
    "/issues/:id/interactions/:interactionId/skip",
    validate(skipIssueThreadInteractionSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const interactionId = req.params.interactionId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      if (req.actor.type === "agent") {
        res.status(403).json({
          error:
            "Agent actors cannot skip issue-thread interactions through this board-only route",
        });
        return;
      }
      assertBoard(req);

      const actor = getActorInfo(req);
      // Who the card was for, read before the skip (PAP-749 plan §6).
      const handledFor = await attentionHandledFor(
        db,
        issue.companyId,
        { sourceKind: "issue_thread_interaction", sourceId: interactionId },
        actor.actorType === "user" ? actor.actorId : null,
      );
      const interaction = await issueThreadInteractionService(
        db,
      ).skipInteraction(issue, interactionId, req.body, {
        agentId: actor.agentId,
        runId: actor.runId,
        userId: actor.actorType === "user" ? actor.actorId : null,
      });

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.thread_interaction_skipped",
        entityType: "issue",
        entityId: issue.id,
        details: {
          interactionId: interaction.id,
          interactionKind: interaction.kind,
          interactionStatus: interaction.status,
          reason:
            interaction.result && "reason" in interaction.result
              ? (interaction.result.reason ?? null)
              : null,
          ...attentionHandledDetails(handledFor, "skipped", {
            reason: interaction.result && "reason" in interaction.result ? interaction.result.reason : null,
          }),
        },
      });

      // Skip intentionally does not enqueue an interaction continuation. A
      // subsequent ordinary message uses the existing comment steering path.
      // An app's question is the exception: skipping is the person's "no",
      // which only reaches the app on the agent's next call, so wake it.
      if (isAppQuestionCardKey(interaction.idempotencyKey)) {
        await queueResolvedInteractionContinuationWakeup({
          db,
          heartbeat,
          issue,
          interaction,
          actor,
          source: "issue.interaction.skip",
        });
      }
      res.json(interaction);
    },
  );

  router.post(
    "/issues/:id/interactions/:interactionId/cancel",
    validate(cancelIssueThreadInteractionSchema),
    async (req, res) => {
      const id = req.params.id as string;
      const interactionId = req.params.interactionId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      if (req.actor.type === "agent") {
        res.status(403).json({
          error:
            "Agent actors cannot cancel issue-thread interactions through this board-only route",
        });
        return;
      }
      assertBoard(req);

      const actor = getActorInfo(req);
      // Who the card was for, read before the cancel (PAP-749 plan §6).
      const handledFor = await attentionHandledFor(
        db,
        issue.companyId,
        { sourceKind: "issue_thread_interaction", sourceId: interactionId },
        actor.actorType === "user" ? actor.actorId : null,
      );
      let nativeRunId: string | null = null;
      const interaction = await issueThreadInteractionService(
        db,
      ).cancelQuestions(
        issue,
        interactionId,
        req.body,
        {
          agentId: actor.agentId,
          userId: actor.actorType === "user" ? actor.actorId : null,
        },
        {
          afterResolveInTransaction: async (tx, resolved) => {
            if (resolved.kind !== "ask_user_questions") return;
            nativeRunId = await requestNativeQuestionRunCancellation(
              tx,
              resolved,
              {
                kind: "interaction_cancelled",
                interactionId: resolved.id,
              },
            );
          },
        },
      );

      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.thread_interaction_cancelled",
        entityType: "issue",
        entityId: issue.id,
        details: {
          interactionId: interaction.id,
          interactionKind: interaction.kind,
          interactionStatus: interaction.status,
          cancellationReason:
            interaction.kind === "ask_user_questions"
              ? (interaction.result?.cancellationReason ?? null)
              : null,
          ...attentionHandledDetails(handledFor, "withdrawn", {
            reason: interaction.kind === "ask_user_questions" ? interaction.result?.cancellationReason : null,
          }),
        },
      });

      if (nativeRunId) {
        try {
          await heartbeat.cancelRun(
            nativeRunId,
            "Cancelled while waiting for operator input",
            {
              resultJson: {
                cancelledByActorType: "user",
                cancelledByUserId: req.actor.userId ?? null,
                cancelledInteractionId: interaction.id,
              },
            },
          );
        } catch (err) {
          logger.warn(
            { err, runId: nativeRunId, interactionId: interaction.id },
            "native question board cancellation deferred to recovery sweep",
          );
        }
      }

      await queueResolvedInteractionContinuationWakeup({
        db,
        heartbeat,
        issue,
        interaction,
        actor,
        source: "issue.interaction.cancel",
      });

      res.json(interaction);
    },
  );
}
