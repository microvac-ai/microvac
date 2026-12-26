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

type ContinuationWakeInput = {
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
};
type WakeIssue = ContinuationWakeInput["issue"];
type WakeInteraction = ContinuationWakeInput["interaction"];

// Microvac (ADR 0019): exported for the secret request routes.
export async function queueResolvedInteractionContinuationWakeup(input: ContinuationWakeInput) {
  const { db, issue, interaction, actor } = input;
  const agentId = issue.assigneeAgentId;
  if (!agentId || isClosedIssueStatus(issue.status)) return;

  const reviewPathLost = await isReviewPathLost(db, issue, interaction.id);
  const continues =
    continuationPolicyAllowsWake(interaction) || rejectedPlanNeedsRevision(interaction, issue.id);
  if (!continues && !reviewPathLost) return;
  if (interaction.status === "expired" && !reviewPathLost) return;

  const shared = {
    ...interactionWakeContext(input),
    // A normal interaction continuation is itself the durable recovery path.
    // Do not contaminate that wake with the fallback "review path lost"
    // instruction merely because the just-consumed interaction now appears
    // stalled before its continuation has had a chance to run.
    ...(continues
      ? {}
      : {
          reviewPathLost: true,
          reviewPathConsumedRef: interaction.id,
          reviewPathInstruction: REVIEW_PATH_RECOVERY_INSTRUCTION,
        }),
  };
  const workspaceRefreshReason = readNonEmptyString(input.workspaceRefreshReason);
  const hasExternalPrompt = await hasExternalPromptBinding(db, issue, interaction.id);
  await input.heartbeat
    .wakeup(agentId, {
      source: "automation",
      triggerDetail: "system",
      reason: "issue_commented",
      payload: { ...shared, mutation: "interaction" },
      idempotencyKey: input.idempotencyKey ?? `interaction:${interaction.id}:${interaction.status}`,
      allowRunCoalescing: !hasExternalPrompt,
      requestedByActorType: actor.actorType,
      requestedByActorId: actor.actorId,
      contextSnapshot: {
        ...shared,
        taskId: issue.id,
        wakeReason: "issue_commented",
        source: input.source,
        ...(input.forceFreshSession === true ? { forceFreshSession: true } : {}),
        ...(workspaceRefreshReason ? { workspaceRefreshReason } : {}),
      },
    })
    .catch((err) =>
      logger.warn(
        { err, issueId: issue.id, interactionId: interaction.id, agentId },
        "failed to wake assignee on issue interaction resolution",
      ),
    );
}

async function isReviewPathLost(db: Db, issue: WakeIssue, interactionId: string) {
  if (issue.status !== "in_review") return false;
  return issueService(db)
    .listReviewAttention(issue.companyId, [issue])
    .then((attention) => attention.get(issue.id)?.state === "stalled")
    .catch((err) => {
      logger.warn(
        { err, issueId: issue.id, interactionId },
        "failed to classify review path after issue interaction resolution",
      );
      return false;
    });
}

function continuationPolicyAllowsWake({ continuationPolicy, status }: WakeInteraction) {
  if (continuationPolicy === "wake_assignee") return true;
  // Question interactions resolve as `answered`, not `accepted`. An
  // authoritative answer is the positive resolution that this policy is
  // waiting for, just as acceptance is for confirmation interactions.
  return continuationPolicy === "wake_assignee_on_accept" && (status === "accepted" || status === "answered");
}

/**
 * A plan confirmation presents rejection as "Request changes". That action
 * is incomplete unless the plan author receives the requested revisions,
 * even when an adapter/model selected the accept-only continuation policy.
 * Keep this as a resolution-time invariant so existing pending interactions
 * and future providers receive the same behavior.
 */
function rejectedPlanNeedsRevision(interaction: WakeInteraction, issueId: string) {
  return (
    interaction.status === "rejected" &&
    interaction.kind === "request_confirmation" &&
    readPlanConfirmationTargetForIssue(interaction.payload, issueId) !== null
  );
}

/** What the agent must know about the resolved interaction. */
function interactionWakeContext({ issue, interaction, newlyResolvedItemIds = [] }: ContinuationWakeInput) {
  const planReviewInteraction = readPlanReview(interaction, issue.id);
  const nativeCompletionReview = readNativeCompletionReviewForWake({
    payload: interaction.payload,
    result: interaction.result,
    status: interaction.status,
  });
  const checkboxSelection = readCheckboxSelectionForWake(interaction);
  const toolAction = readToolActionContinuationContext(interaction);
  const secretProposal = readSecretProposalContinuationContext(interaction);
  const rejectionReason =
    planReviewInteraction || nativeCompletionReview ? null : readConfirmationRejectionReason(interaction);
  return {
    issueId: issue.id,
    interactionId: interaction.id,
    interactionKind: interaction.kind,
    interactionStatus: interaction.status,
    sourceCommentId: interaction.sourceCommentId ?? null,
    sourceRunId: interaction.sourceRunId ?? null,
    ...(planReviewInteraction ? { planReviewInteraction } : {}),
    ...(nativeCompletionReview ? { nativeCompletionReview } : {}),
    ...(checkboxSelection ? { checkboxSelection } : {}),
    ...(toolAction ? { toolAction } : {}),
    ...(secretProposal ? { secretProposal } : {}),
    ...itemVerdictsContext(newlyResolvedItemIds.filter((value) => value.length > 0)),
    ...(rejectionReason
      ? {
          paperclipAgentMessage: {
            text: rejectionReason,
            source: "interaction_rejection",
            sessionId: interaction.id,
          },
        }
      : {}),
  };
}

function itemVerdictsContext(newlyResolvedItemIds: string[]) {
  if (newlyResolvedItemIds.length === 0) return {};
  return {
    itemVerdicts: {
      newlyResolvedItemIds,
      coalesceWindowMs: REQUEST_ITEM_VERDICTS_WAKE_COALESCE_WINDOW_MS,
    },
    newlyResolvedItemIds,
  };
}

function readPlanReview(interaction: WakeInteraction, issueId: string) {
  const target = readPlanConfirmationTargetForIssue(interaction.payload, issueId);
  if (!target || interaction.kind !== "request_confirmation") return null;
  return {
    id: interaction.id,
    kind: interaction.kind,
    status: interaction.status,
    target,
    acceptedTargetRevision: interaction.status === "accepted" ? target : null,
    result: readConfirmationResultForWake(interaction.result),
  };
}

function readConfirmationRejectionReason({ kind, status, result }: WakeInteraction) {
  const isConfirmation = kind === "request_confirmation" || kind === "request_checkbox_confirmation";
  return isConfirmation && status === "rejected" ? readNonEmptyString(readObject(result).reason) : null;
}

/** True when the prompt was also published in an external chat. */
async function hasExternalPromptBinding(db: Db, issue: WakeIssue, interactionId: string) {
  const publications = await db
    .select({
      endpointId: chatPublications.endpointId,
      idempotencyKey: chatPublications.idempotencyKey,
      payload: chatPublications.payload,
    })
    .from(chatPublications)
    .where(
      and(
        eq(chatPublications.companyId, issue.companyId),
        eq(chatPublications.issueId, issue.id),
        eq(sql<string>`${chatPublications.payload}->>'interactionId'`, interactionId),
      ),
    );
  return publications.some(
    (publication) => publication.idempotencyKey === `interaction:${interactionId}:${publication.endpointId}`,
  );
}
