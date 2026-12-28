import type { Request, Response } from "express";
import type { IssueThreadInteraction } from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { attentionHandledDetails } from "../../services/attention-receipts.js";
import { validateNativeQuestionResponseInput } from "../../services/native-runtime/native-question-bridge.js";
import {
  type ResolvableInteraction,
  assertNotConnectionIntent,
  interactionAccess,
  interactionResolver,
} from "./interaction-access.js";
import {
  actorUserId,
  interactionDetails,
  interactionHandledFor,
  resolutionDetails,
} from "./interaction-details.js";
import type { IssueInteractionRouteDeps } from "./interaction-route-deps.js";
import {
  buildRequestItemVerdictsWakeIdempotencyKey,
  queueResolvedInteractionContinuationWakeup,
} from "./interaction-wakeup.js";
import { logIssueActivity } from "./issue-activity.js";

export function rejectInteraction(deps: IssueInteractionRouteDeps) {
  const { db, heartbeat } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    const target = await access.resolvableInteraction(req, res);
    if (!target) return;
    const { issue, interactionId, actor, interactionSvc, current, resolutionAuthorization } = target;
    assertNotConnectionIntent(current);
    if (current.kind === "request_confirmation" && current.payload.toolAction) {
      await declineToolReview(deps, target, current.payload.toolAction.actionRequestId, req.body.reason);
      res.json(await interactionSvc.getById(current.id));
      return;
    }
    const handledFor = await interactionHandledFor(db, issue, interactionId, actor);
    const interaction = await interactionSvc.rejectInteraction(
      issue,
      interactionId,
      req.body,
      interactionResolver(actor, resolutionAuthorization),
    );
    const expired = interaction.status === "expired";
    const action = expired ? "issue.thread_interaction_expired" : "issue.thread_interaction_rejected";
    await logIssueActivity(db, issue, actor, action, {
      ...resolutionDetails(interaction, actor, resolutionAuthorization),
      rejectionReason: rejectionReason(interaction),
      // Reject and Revise… both record "Changes requested" (PAP-767).
      ...(expired ? {} : attentionHandledDetails(handledFor, "changes_requested")),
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
  };
}

async function declineToolReview(
  deps: IssueInteractionRouteDeps,
  { issue, current, actor }: ResolvableInteraction,
  actionRequestId: string,
  reason: string | undefined,
) {
  if (!deps.opts.declineToolActionRequest) throw unprocessable("Tool review resolution is unavailable");
  await deps.opts.declineToolActionRequest({
    companyId: issue.companyId,
    issueId: issue.id,
    interactionId: current.id,
    actionRequestId,
    reason,
    actor: { agentId: actor.agentId, userId: actorUserId(actor) },
  });
}

function rejectionReason(interaction: IssueThreadInteraction) {
  switch (interaction.kind) {
    case "suggest_tasks":
      return interaction.result?.rejectionReason ?? null;
    case "request_confirmation":
    case "request_checkbox_confirmation":
      return interaction.result?.reason ?? null;
    default:
      return null;
  }
}

export function respondToInteraction(deps: IssueInteractionRouteDeps) {
  const { db } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    const target = await access.resolvableInteraction(req, res);
    if (!target) return;
    if ("pluginCard" in req.body) {
      res.json(await answerPluginCard(deps, target, req.body));
      return;
    }
    const { issue, interactionId, actor, interactionSvc, current, resolutionAuthorization } = target;
    if (current.kind === "ask_user_questions") await validateNativeQuestionResponseInput(current, req.body);
    const handledFor = await interactionHandledFor(db, issue, interactionId, actor);
    const interaction = await interactionSvc.answerQuestions(
      issue,
      interactionId,
      req.body,
      interactionResolver(actor, resolutionAuthorization),
    );
    await logIssueActivity(db, issue, actor, "issue.thread_interaction_answered", {
      ...resolutionDetails(interaction, actor, resolutionAuthorization),
      answeredQuestionCount:
        interaction.kind === "ask_user_questions" ? (interaction.result?.answers?.length ?? 0) : 0,
      ...(interaction.status === "answered" ? attentionHandledDetails(handledFor, "answered") : {}),
    });
    await deps.questionResponseDeliveries.deliver(interaction.id).catch((err) => {
      logger.warn(
        { err, companyId: issue.companyId, issueId: issue.id, interactionId: interaction.id },
        "synchronous question response delivery failed; durable outbox will retry",
      );
    });
    res.json(interaction);
  };
}

/** Microvac (ADR 0015): the card's plugin validates the answer. */
async function answerPluginCard(
  deps: IssueInteractionRouteDeps,
  target: ResolvableInteraction,
  body: Parameters<ResolvableInteraction["interactionSvc"]["answerPluginCard"]>[2],
) {
  const { db, heartbeat } = deps;
  const { issue, interactionId, actor, interactionSvc, resolutionAuthorization } = target;
  const answered = await interactionSvc.answerPluginCard(
    issue,
    interactionId,
    body,
    interactionResolver(actor, resolutionAuthorization),
  );
  await logIssueActivity(db, issue, actor, "issue.thread_interaction_answered", {
    ...interactionDetails(answered),
    resolutionActorKind: actor.actorType,
    resolverAuthorizationReason: resolutionAuthorization.decision.reason,
  });
  await queueResolvedInteractionContinuationWakeup({
    db,
    heartbeat,
    issue,
    interaction: answered,
    actor,
    source: "issue.interaction.respond",
  });
  return answered;
}

export function submitInteractionVerdicts(deps: IssueInteractionRouteDeps) {
  const { db, heartbeat } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    const target = await access.resolvableInteraction(req, res);
    if (!target) return;
    const { issue, interactionId, actor, interactionSvc, resolutionAuthorization } = target;
    const handledFor = await interactionHandledFor(db, issue, interactionId, actor);
    const { interaction, newlyResolvedItemIds } = await interactionSvc.submitItemVerdicts(
      issue,
      interactionId,
      req.body,
      interactionResolver(actor, resolutionAuthorization),
    );
    const action =
      interaction.status === "expired"
        ? "issue.thread_interaction_expired"
        : "issue.thread_interaction_item_verdicts_submitted";
    await logIssueActivity(db, issue, actor, action, {
      ...resolutionDetails(interaction, actor, resolutionAuthorization),
      submittedVerdictCount: Array.isArray(req.body?.verdicts) ? req.body.verdicts.length : 0,
      newlyResolvedItemCount: newlyResolvedItemIds.length,
      newlyResolvedItemIds,
      complete: interaction.kind === "request_item_verdicts" ? (interaction.result?.complete ?? false) : false,
      // Only the verdict that completes the review closes the card.
      ...(interaction.status === "answered" ? attentionHandledDetails(handledFor, "answered") : {}),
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
  };
}
