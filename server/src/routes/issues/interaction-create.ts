import type { Request, Response } from "express";
import type { CreateIssueThreadInteraction, IssueThreadInteraction } from "@paperclipai/shared";
import { badRequest, unprocessable } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { issueThreadInteractionService } from "../../services/index.js";
import { issueThreadInteractionAttentionAgentAllowed } from "../../services/issue-thread-interaction-resolution.js";
import { assertBoard, getActorInfo } from "../authz.js";
import { interactionAccess } from "./interaction-access.js";
import { actorUserId, interactionDetails, resolverPolicyDetails } from "./interaction-details.js";
import type { InteractionIssue, IssueInteractionRouteDeps } from "./interaction-route-deps.js";
import { type RouteActor, logIssueActivity } from "./issue-activity.js";
import { readObject } from "./json-values.js";

export function createInteraction(deps: IssueInteractionRouteDeps) {
  const { db } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    const issue = await access.findIssue(req, res);
    if (!issue || !(await assertCreationAllowed(deps, req, res, issue))) return;
    const actor = getActorInfo(req);
    const isAgent = req.actor.type === "agent";
    const agentRunId = isAgent ? deps.requireAgentRunId(req, res) : null;
    if (isAgent && !agentRunId) return;
    assertNoServerOwnedMetadata(req.body);

    // Plan-document confirmation targets are validated authoritatively inside
    // issueThreadInteractionService.create, which re-reads the plan document's
    // latest revision and rejects a stale/missing target under the same insert
    // transaction (see assertRequestConfirmationTargetIsCurrent). We deliberately
    // do not pre-check the revision here: a separate route-level read would be
    // non-atomic with the insert and only duplicate the service gate.
    const interaction = await issueThreadInteractionService(db).create(
      issue,
      { ...req.body, sourceRunId: isAgent ? agentRunId : (req.body.sourceRunId ?? null) },
      {
        identityContextId: req.actor.identityContextId,
        agentId: actor.agentId,
        userId: actorUserId(actor),
      },
    );
    await logIssueActivity(db, issue, actor, "issue.thread_interaction_created", {
      ...interactionDetails(interaction),
      continuationPolicy: interaction.continuationPolicy,
      addresseeAgentId: interaction.addresseeAgentId ?? null,
      addresseeUserId: interaction.addresseeUserId ?? null,
      ...resolverPolicyDetails(interaction),
    });
    wakeAddressee(deps, issue, interaction, actor);
    res.status(201).json(interaction);
  };
}

async function assertCreationAllowed(
  deps: IssueInteractionRouteDeps,
  req: Request,
  res: Response,
  issue: InteractionIssue,
) {
  if (req.actor.type !== "agent") {
    assertBoard(req);
    return true;
  }
  if (!(await deps.assertAgentIssueMutationAllowed(req, res, issue, { allowVisibleIssueWrite: true }))) {
    return false;
  }
  return !(await deps.assertLowTrustControlPlaneDenied(req, res, issue.companyId, issue));
}

function assertNoServerOwnedMetadata(body: CreateIssueThreadInteraction) {
  if (body.kind !== "request_confirmation") return;
  const payload = readObject(body.payload);
  if (payload.toolAction !== undefined) {
    if (body.addresseeAgentId) throw badRequest("Tool-action confirmations cannot be addressed to agents");
    throw unprocessable(
      "payload.toolAction is server-owned metadata and cannot be supplied when creating an interaction",
    );
  }
  if (payload.secretProposal !== undefined) {
    throw unprocessable(
      "payload.secretProposal is server-owned metadata and cannot be supplied when creating an interaction",
    );
  }
}

/** The wake runs in the background. A failure is logged. */
function wakeAddressee(
  deps: IssueInteractionRouteDeps,
  issue: InteractionIssue,
  interaction: IssueThreadInteraction,
  actor: RouteActor,
) {
  const agentId = interaction.addresseeAgentId;
  if (!agentId) return;
  const governedAction =
    interaction.kind === "request_confirmation" && readObject(interaction.payload).toolAction !== undefined;
  if (!issueThreadInteractionAttentionAgentAllowed({ agentId, interaction, governedAction })) return;
  const shared = {
    issueId: issue.id,
    interactionId: interaction.id,
    interactionKind: interaction.kind,
    sourceCommentId: interaction.sourceCommentId ?? null,
    sourceRunId: interaction.sourceRunId ?? null,
  };
  void deps.heartbeat
    .wakeup(agentId, {
      source: "automation",
      triggerDetail: "system",
      reason: "interaction_pending",
      payload: { ...shared, mutation: "interaction" },
      idempotencyKey: `interaction-pending:${interaction.id}`,
      requestedByActorType: actor.actorType,
      requestedByActorId: actor.actorId,
      contextSnapshot: {
        ...shared,
        taskId: issue.id,
        wakeReason: "interaction_pending",
        source: "issue.interaction.created",
      },
    })
    .catch((err) =>
      logger.warn(
        { err, issueId: issue.id, interactionId: interaction.id, agentId },
        "failed to wake addressee on issue interaction creation",
      ),
    );
}
