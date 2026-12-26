import type { Request, Response } from "express";
import { attentionHandledDetails } from "../../services/attention-receipts.js";
import { issueThreadInteractionService, logActivity } from "../../services/index.js";
import { isAppQuestionCardKey } from "../../services/mcp-elicitation.js";
import { enqueueOwnQuestionDismissalWake } from "../../services/native-runtime/own-question-wait.js";
import { assertBoard, getActorInfo } from "../authz.js";
import { interactionAccess } from "./interaction-access.js";
import {
  actorUserId,
  interactionDetails,
  interactionHandledFor,
  interactionResultReason,
} from "./interaction-details.js";
import type { IssueInteractionRouteDeps } from "./interaction-route-deps.js";
import { queueResolvedInteractionContinuationWakeup } from "./interaction-wakeup.js";
import { withdrawIssueThreadInteractionAndNotify } from "./interaction-withdrawal.js";
import { logIssueActivity } from "./issue-activity.js";
import { nativeQuestionCancellation } from "./native-question-cancellation.js";

export function withdrawInteraction(deps: IssueInteractionRouteDeps) {
  const { db, heartbeat } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    const issue = await access.findIssue(req, res);
    if (!issue) return;
    const interactionId = req.params.interactionId as string;
    const current = await issueThreadInteractionService(db).getForIssue(issue, interactionId);
    if (!(await deps.assertIssueThreadInteractionWithdrawalAllowed(req, res, issue, current))) return;
    await deps.assertPendingReviewInteractionVerdictAllowed(req, issue, current);
    res.json(
      await withdrawIssueThreadInteractionAndNotify({
        db,
        heartbeat,
        issue,
        interactionId,
        body: req.body,
        actor: getActorInfo(req),
      }),
    );
  };
}

export function dismissInteraction(deps: IssueInteractionRouteDeps) {
  const { db } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    assertBoard(req);
    const issue = await access.findIssue(req, res);
    if (!issue || !(await deps.assertIssueReadAllowed(req, res, issue))) return;
    const { companyId, id: issueId } = issue;
    const interactionId = req.params.interactionId as string;
    const actor = getActorInfo(req);
    const interaction = await issueThreadInteractionService(db).dismissInteraction(
      issue,
      interactionId,
      { userId: actorUserId(actor) },
      async (tx) => {
        await enqueueOwnQuestionDismissalWake(tx, { companyId, issueId, interactionId });
      },
    );
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "issue.thread_interaction_dismissed",
      entityType: "issue",
      entityId: issueId,
      details: { interactionId: interaction.id, interactionKind: interaction.kind },
    });
    res.json(interaction);
  };
}

export function skipInteraction(deps: IssueInteractionRouteDeps) {
  const { db, heartbeat } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    const target = await access.boardInteraction(req, res, "skip");
    if (!target) return;
    const { issue, interactionId, actor } = target;
    const handledFor = await interactionHandledFor(db, issue, interactionId, actor);
    const interaction = await issueThreadInteractionService(db).skipInteraction(issue, interactionId, req.body, {
      agentId: actor.agentId,
      runId: actor.runId,
      userId: actorUserId(actor),
    });
    const reason = interactionResultReason(interaction);
    await logIssueActivity(db, issue, actor, "issue.thread_interaction_skipped", {
      ...interactionDetails(interaction),
      reason,
      ...attentionHandledDetails(handledFor, "skipped", { reason }),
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
  };
}

export function cancelInteraction(deps: IssueInteractionRouteDeps) {
  const { db, heartbeat } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    const target = await access.boardInteraction(req, res, "cancel");
    if (!target) return;
    const { issue, interactionId, actor } = target;
    const handledFor = await interactionHandledFor(db, issue, interactionId, actor);
    const nativeRun = nativeQuestionCancellation("interaction_cancelled");
    const interaction = await issueThreadInteractionService(db).cancelQuestions(
      issue,
      interactionId,
      req.body,
      { agentId: actor.agentId, userId: actorUserId(actor) },
      { afterResolveInTransaction: nativeRun.request },
    );
    const reason =
      interaction.kind === "ask_user_questions" ? (interaction.result?.cancellationReason ?? null) : null;
    await logIssueActivity(db, issue, actor, "issue.thread_interaction_cancelled", {
      ...interactionDetails(interaction),
      cancellationReason: reason,
      ...attentionHandledDetails(handledFor, "withdrawn", { reason }),
    });
    await nativeRun.cancel(heartbeat, {
      interactionId: interaction.id,
      reason: "Cancelled while waiting for operator input",
      resultJson: {
        cancelledByActorType: "user",
        cancelledByUserId: req.actor.userId ?? null,
        cancelledInteractionId: interaction.id,
      },
      deferredMessage: "native question board cancellation deferred to recovery sweep",
    });
    await queueResolvedInteractionContinuationWakeup({
      db,
      heartbeat,
      issue,
      interaction,
      actor,
      source: "issue.interaction.cancel",
    });
    res.json(interaction);
  };
}
