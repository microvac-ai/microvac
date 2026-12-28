import type { Db } from "@paperclipai/db";
import type { IssueThreadInteraction } from "@paperclipai/shared";
import { attentionHandledFor } from "../../services/attention-receipts.js";
import type { InteractionResolution } from "./interaction-route-deps.js";
import type { RouteActor } from "./issue-activity.js";

export function actorUserId(actor: RouteActor) {
  return actor.actorType === "user" ? actor.actorId : null;
}

/** Who the card was for (PAP-749 plan §6). Read it before the card changes. */
export function interactionHandledFor(
  db: Db,
  issue: { companyId: string },
  interactionId: string,
  actor: RouteActor,
) {
  return attentionHandledFor(
    db,
    issue.companyId,
    { sourceKind: "issue_thread_interaction", sourceId: interactionId },
    actorUserId(actor),
  );
}

export function interactionDetails(interaction: IssueThreadInteraction) {
  return {
    interactionId: interaction.id,
    interactionKind: interaction.kind,
    interactionStatus: interaction.status,
  };
}

export function resolverPolicyDetails(interaction: IssueThreadInteraction) {
  return {
    requestedResolverPolicy: interaction.requestedResolverPolicy,
    effectiveResolverPolicy: interaction.effectiveResolverPolicy,
    resolverPolicyProvenance: interaction.resolverPolicyProvenance,
    effectiveResolverPolicySource: interaction.effectiveResolverPolicySource,
  };
}

export function resolutionDetails(
  interaction: IssueThreadInteraction,
  actor: RouteActor,
  authorization: InteractionResolution["resolutionAuthorization"],
) {
  return {
    ...interactionDetails(interaction),
    resolutionActorKind: actor.actorType,
    ...resolverPolicyDetails(interaction),
    resolverAuthorizationReason: authorization.decision.reason,
  };
}

export function interactionResultReason(interaction: IssueThreadInteraction) {
  return interaction.result && "reason" in interaction.result ? (interaction.result.reason ?? null) : null;
}
