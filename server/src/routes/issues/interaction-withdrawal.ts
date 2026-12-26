import type { Db } from "@paperclipai/db";
import type { WithdrawIssueThreadInteraction } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { type AttentionHandledFor, attentionHandledDetails, attentionHandledFor } from "../../services/attention-receipts.js";
import { type heartbeatService, issueThreadInteractionService, logActivity } from "../../services/index.js";
import { requestNativeQuestionRunCancellation } from "../../services/native-runtime/native-question-bridge.js";
import type { getActorInfo } from "../authz.js";
import { queueResolvedInteractionContinuationWakeup } from "./interaction-wakeup.js";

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
    : await attentionHandledFor(
      db,
      issue.companyId,
      { sourceKind: "issue_thread_interaction", sourceId: input.interactionId },
      actor.actorType === "user" ? actor.actorId : null,
    );
  let nativeRunId: string | null = null;
  const interaction = await issueThreadInteractionService(db).withdrawInteraction(
    issue,
    input.interactionId,
    input.body,
    {
      agentId: actor.agentId,
      runId: actor.runId,
      userId: actor.actorType === "user" ? actor.actorId : null,
    },
    {
      allowClosedIssueForHuman: input.allowClosedIssueForHuman,
      afterResolveInTransaction: async (tx, resolved) => {
        if (resolved.kind !== "ask_user_questions") return;
        nativeRunId = await requestNativeQuestionRunCancellation(
          tx,
          resolved,
          {
            kind: "interaction_withdrawn",
            interactionId: resolved.id,
          },
        );
      },
    },
  );
  if (nativeRunId) {
    try {
      await heartbeat.cancelRun(
        nativeRunId,
        "Question withdrawn while waiting for operator input",
        {
          resultJson: {
            withdrawnInteractionId: interaction.id,
            withdrawnByActorType: actor.actorType,
            withdrawnByActorId: actor.actorId,
          },
        },
      );
    } catch (err) {
      logger.warn(
        { err, runId: nativeRunId, interactionId: interaction.id },
        "native question withdrawal cancellation deferred to recovery sweep",
      );
    }
  }
  await logActivity(db, {
    companyId: issue.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    action: "issue.thread_interaction_withdrawn",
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
      ...attentionHandledDetails(handledFor, "withdrawn", {
        reason: interaction.result && "reason" in interaction.result ? interaction.result.reason : null,
      }),
    },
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
