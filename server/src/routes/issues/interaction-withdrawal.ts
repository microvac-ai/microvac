import type { Db } from "@paperclipai/db";
import type { WithdrawIssueThreadInteraction } from "@paperclipai/shared";
import { type AttentionHandledFor, attentionHandledDetails } from "../../services/attention-receipts.js";
import { type heartbeatService, issueThreadInteractionService } from "../../services/index.js";
import type { getActorInfo } from "../authz.js";
import {
  actorUserId,
  interactionDetails,
  interactionHandledFor,
  interactionResultReason,
} from "./interaction-details.js";
import { queueResolvedInteractionContinuationWakeup } from "./interaction-wakeup.js";
import { logIssueActivity } from "./issue-activity.js";
import { nativeQuestionCancellation } from "./native-question-cancellation.js";

/**
 * Withdraw a pending interaction and tell the agent: cancel a native question
 * run that waits on it, log `issue.thread_interaction_withdrawn`, and queue the
 * assignee's continuation wake. The issue route and the attention close
 * endpoint (PAP-749 plan §2, Rule 6) share this one path. Callers authorize
 * the actor first.
 */
export async function withdrawIssueThreadInteractionAndNotify(input: {
  db: Db;
  heartbeat: ReturnType<typeof heartbeatService>;
  issue: {
    id: string;
    companyId: string;
    assigneeAgentId: string | null;
    status: string;
  };
  interactionId: string;
  body: WithdrawIssueThreadInteraction;
  actor: ReturnType<typeof getActorInfo>;
  /** A person may withdraw a card that outlived its closed task. */
  allowClosedIssueForHuman?: boolean;
  /**
   * Who the card was for, read before the withdraw (PAP-749 plan §6). Omitted:
   * read here. `null`: the caller found no other person.
   */
  handledFor?: AttentionHandledFor | null;
}) {
  const { db, heartbeat, issue, actor } = input;
  const handledFor = input.handledFor !== undefined
    ? input.handledFor
    : await interactionHandledFor(db, issue, input.interactionId, actor);
  const nativeRun = nativeQuestionCancellation("interaction_withdrawn");
  const interaction = await issueThreadInteractionService(db).withdrawInteraction(
    issue,
    input.interactionId,
    input.body,
    { agentId: actor.agentId, runId: actor.runId, userId: actorUserId(actor) },
    {
      allowClosedIssueForHuman: input.allowClosedIssueForHuman,
      afterResolveInTransaction: nativeRun.request,
    },
  );
  await nativeRun.cancel(heartbeat, {
    interactionId: interaction.id,
    reason: "Question withdrawn while waiting for operator input",
    resultJson: {
      withdrawnInteractionId: interaction.id,
      withdrawnByActorType: actor.actorType,
      withdrawnByActorId: actor.actorId,
    },
    deferredMessage: "native question withdrawal cancellation deferred to recovery sweep",
  });
  const reason = interactionResultReason(interaction);
  await logIssueActivity(db, issue, actor, "issue.thread_interaction_withdrawn", {
    ...interactionDetails(interaction),
    reason,
    ...attentionHandledDetails(handledFor, "withdrawn", { reason }),
  });

  if (actor.agentId !== issue.assigneeAgentId) {
    await queueResolvedInteractionContinuationWakeup({
      db,
      heartbeat,
      issue,
      interaction,
      actor,
      source: "issue.interaction.withdraw",
    });
  }
  return interaction;
}
