import { type Db, chatPublications } from "@paperclipai/db";
import { and, eq, sql } from "drizzle-orm";
import { logger } from "../../middleware/logger.js";
import { type heartbeatService, issueService } from "../../services/index.js";
import { REVIEW_PATH_RECOVERY_INSTRUCTION } from "../../services/recovery/review-path-recovery.js";
import {
  readCheckboxSelectionForWake,
  readConfirmationResultForWake,
  readNativeCompletionReviewForWake,
  readPlanConfirmationTargetForIssue,
  readSecretProposalContinuationContext,
  readToolActionContinuationContext,
} from "./interaction-wake-context.js";
import { isClosedIssueStatus } from "./issue-status.js";
import { readNonEmptyString, readObject } from "./json-values.js";

export const REQUEST_ITEM_VERDICTS_WAKE_COALESCE_WINDOW_MS = 2_000;

export function buildRequestItemVerdictsWakeIdempotencyKey(args: {
  issueId: string;
  interactionId: string;
  at?: Date;
}) {
  const now = args.at ?? new Date();
  const bucket = Math.floor(
    now.getTime() / REQUEST_ITEM_VERDICTS_WAKE_COALESCE_WINDOW_MS,
  );
  return `request_item_verdicts:${args.issueId}:${args.interactionId}:${bucket}`;
}

// Microvac (ADR 0019): exported for the secret request routes.
export async function queueResolvedInteractionContinuationWakeup(input: {
  db: Db;
  heartbeat: ReturnType<typeof heartbeatService>;
  issue: {
    id: string;
    companyId: string;
    assigneeAgentId: string | null;
    status: string;
  };
  interaction: {
    id: string;
    kind: string;
    status: string;
    continuationPolicy: string;
    sourceCommentId?: string | null;
    sourceRunId?: string | null;
    payload?: unknown;
    result?: unknown;
  };
  actor: { actorType: "user" | "agent"; actorId: string };
  source: string;
  forceFreshSession?: boolean;
  workspaceRefreshReason?: string | null;
  newlyResolvedItemIds?: string[];
  idempotencyKey?: string | null;
}) {
  if (!input.issue.assigneeAgentId || isClosedIssueStatus(input.issue.status))
    return;

  const reviewPathLost =
    input.issue.status === "in_review" &&
    (await issueService(input.db)
      .listReviewAttention(input.issue.companyId, [input.issue])
      .then((attention) => attention.get(input.issue.id)?.state === "stalled")
      .catch((err) => {
        logger.warn(
          { err, issueId: input.issue.id, interactionId: input.interaction.id },
          "failed to classify review path after issue interaction resolution",
        );
        return false;
      }));
  const continuationPolicyAllowsWake =
    input.interaction.continuationPolicy === "wake_assignee" ||
    (input.interaction.continuationPolicy === "wake_assignee_on_accept" &&
      // Question interactions resolve as `answered`, not `accepted`. An
      // authoritative answer is the positive resolution that this policy is
      // waiting for, just as acceptance is for confirmation interactions.
      (input.interaction.status === "accepted" ||
        input.interaction.status === "answered"));
  const rejectedPlanNeedsRevision =
    input.interaction.status === "rejected" &&
    input.interaction.kind === "request_confirmation" &&
    readPlanConfirmationTargetForIssue(
      input.interaction.payload,
      input.issue.id,
    ) !== null;
  // A plan confirmation presents rejection as "Request changes". That action
  // is incomplete unless the plan author receives the requested revisions,
  // even when an adapter/model selected the accept-only continuation policy.
  // Keep this as a resolution-time invariant so existing pending interactions
  // and future providers receive the same behavior.
  if (
    !continuationPolicyAllowsWake &&
    !rejectedPlanNeedsRevision &&
    !reviewPathLost
  )
    return;
  if (input.interaction.status === "expired" && !reviewPathLost) return;
  // A normal interaction continuation is itself the durable recovery path.
  // Do not contaminate that wake with the fallback "review path lost"
  // instruction merely because the just-consumed interaction now appears
  // stalled before its continuation has had a chance to run.
  const reviewPathContext =
    reviewPathLost &&
    !continuationPolicyAllowsWake &&
    !rejectedPlanNeedsRevision
      ? {
          reviewPathLost: true,
          reviewPathConsumedRef: input.interaction.id,
          reviewPathInstruction: REVIEW_PATH_RECOVERY_INSTRUCTION,
        }
      : null;

  const forceFreshSession = input.forceFreshSession === true;
  const workspaceRefreshReason = readNonEmptyString(
    input.workspaceRefreshReason,
  );
  const planTarget = readPlanConfirmationTargetForIssue(
    input.interaction.payload,
    input.issue.id,
  );
  const interactionResult = readConfirmationResultForWake(
    input.interaction.result,
  );
  const nativeCompletionReview = readNativeCompletionReviewForWake({
    payload: input.interaction.payload,
    result: input.interaction.result,
    status: input.interaction.status,
  });
  const checkboxSelection = readCheckboxSelectionForWake(input.interaction);
  const toolAction = readToolActionContinuationContext(input.interaction);
  const secretProposal = readSecretProposalContinuationContext(
    input.interaction,
  );
  const newlyResolvedItemIds =
    input.newlyResolvedItemIds?.filter((value) => value.length > 0) ?? [];
  const itemVerdicts =
    newlyResolvedItemIds.length > 0
      ? {
          newlyResolvedItemIds,
          coalesceWindowMs: REQUEST_ITEM_VERDICTS_WAKE_COALESCE_WINDOW_MS,
        }
      : null;
  const planReviewInteraction =
    planTarget && input.interaction.kind === "request_confirmation"
      ? {
          id: input.interaction.id,
          kind: input.interaction.kind,
          status: input.interaction.status,
          target: planTarget,
          acceptedTargetRevision:
            input.interaction.status === "accepted" ? planTarget : null,
          result: interactionResult,
        }
      : null;
  const genericRejectionReason =
    !planReviewInteraction &&
    !nativeCompletionReview &&
    input.interaction.status === "rejected" &&
    (input.interaction.kind === "request_confirmation" ||
      input.interaction.kind === "request_checkbox_confirmation")
      ? readNonEmptyString(readObject(input.interaction.result).reason)
      : null;
  const rejectionAgentMessage = genericRejectionReason
    ? {
        text: genericRejectionReason,
        source: "interaction_rejection",
        sessionId: input.interaction.id,
      }
    : null;
  const externalPromptPublications = await input.db
    .select({
      endpointId: chatPublications.endpointId,
      idempotencyKey: chatPublications.idempotencyKey,
      payload: chatPublications.payload,
    })
    .from(chatPublications)
    .where(
      and(
        eq(chatPublications.companyId, input.issue.companyId),
        eq(chatPublications.issueId, input.issue.id),
        eq(
          sql<string>`${chatPublications.payload}->>'interactionId'`,
          input.interaction.id,
        ),
      ),
    );
  const hasExternalPromptBinding = externalPromptPublications.some(
    (publication) =>
      publication.idempotencyKey ===
      `interaction:${input.interaction.id}:${publication.endpointId}`,
  );
  await input.heartbeat
    .wakeup(input.issue.assigneeAgentId, {
      source: "automation",
      triggerDetail: "system",
      reason: "issue_commented",
      payload: {
        issueId: input.issue.id,
        interactionId: input.interaction.id,
        interactionKind: input.interaction.kind,
        interactionStatus: input.interaction.status,
        sourceCommentId: input.interaction.sourceCommentId ?? null,
        sourceRunId: input.interaction.sourceRunId ?? null,
        ...(planReviewInteraction ? { planReviewInteraction } : {}),
        ...(nativeCompletionReview ? { nativeCompletionReview } : {}),
        ...(checkboxSelection ? { checkboxSelection } : {}),
        ...(toolAction ? { toolAction } : {}),
        ...(secretProposal ? { secretProposal } : {}),
        ...(itemVerdicts ? { itemVerdicts, newlyResolvedItemIds } : {}),
        ...(rejectionAgentMessage
          ? { paperclipAgentMessage: rejectionAgentMessage }
          : {}),
        ...(reviewPathContext ?? {}),
        mutation: "interaction",
      },
      idempotencyKey:
        input.idempotencyKey ??
        `interaction:${input.interaction.id}:${input.interaction.status}`,
      allowRunCoalescing: !hasExternalPromptBinding,
      requestedByActorType: input.actor.actorType,
      requestedByActorId: input.actor.actorId,
      contextSnapshot: {
        issueId: input.issue.id,
        taskId: input.issue.id,
        interactionId: input.interaction.id,
        interactionKind: input.interaction.kind,
        interactionStatus: input.interaction.status,
        sourceCommentId: input.interaction.sourceCommentId ?? null,
        sourceRunId: input.interaction.sourceRunId ?? null,
        ...(planReviewInteraction ? { planReviewInteraction } : {}),
        ...(nativeCompletionReview ? { nativeCompletionReview } : {}),
        ...(checkboxSelection ? { checkboxSelection } : {}),
        ...(toolAction ? { toolAction } : {}),
        ...(secretProposal ? { secretProposal } : {}),
        ...(itemVerdicts ? { itemVerdicts, newlyResolvedItemIds } : {}),
        ...(rejectionAgentMessage
          ? { paperclipAgentMessage: rejectionAgentMessage }
          : {}),
        ...(reviewPathContext ?? {}),
        wakeReason: "issue_commented",
        source: input.source,
        ...(forceFreshSession ? { forceFreshSession: true } : {}),
        ...(workspaceRefreshReason ? { workspaceRefreshReason } : {}),
      },
    })
    .catch((err) =>
      logger.warn(
        {
          err,
          issueId: input.issue.id,
          interactionId: input.interaction.id,
          agentId: input.issue.assigneeAgentId,
        },
        "failed to wake assignee on issue interaction resolution",
      ),
    );
}
