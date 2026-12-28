import type { IssueThreadInteraction } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import type { heartbeatService } from "../../services/index.js";
import { requestNativeQuestionRunCancellation } from "../../services/native-runtime/native-question-bridge.js";

type Transaction = Parameters<typeof requestNativeQuestionRunCancellation>[0];

/**
 * Cancels the native run that waits on a question. `request` marks the run in
 * the transaction that closes the question. `cancel` stops it after the commit.
 * If the stop fails, the recovery sweep does it later.
 */
export function nativeQuestionCancellation(kind: "interaction_withdrawn" | "interaction_cancelled") {
  let runId: string | null = null;

  async function request(tx: Transaction, resolved: IssueThreadInteraction) {
    if (resolved.kind !== "ask_user_questions") return;
    runId = await requestNativeQuestionRunCancellation(tx, resolved, { kind, interactionId: resolved.id });
  }

  async function cancel(
    heartbeat: ReturnType<typeof heartbeatService>,
    input: {
      interactionId: string;
      reason: string;
      resultJson: Record<string, unknown>;
      deferredMessage: string;
    },
  ) {
    if (!runId) return;
    try {
      await heartbeat.cancelRun(runId, input.reason, { resultJson: input.resultJson });
    } catch (err) {
      logger.warn({ err, runId, interactionId: input.interactionId }, input.deferredMessage);
    }
  }

  return { request, cancel };
}
