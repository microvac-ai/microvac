import type { Request } from "express";
import type { IssueThreadInteraction } from "@paperclipai/shared";
import { HttpError, notFound } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { assertCanResolveProposal } from "../../services/secret-proposal-authorization.js";
import type { ResolvableInteraction } from "./interaction-access.js";
import { actorUserId } from "./interaction-details.js";
import type { IssueInteractionRouteDeps } from "./interaction-route-deps.js";
import { readToolActionExecutionStatus } from "./interaction-wake-context.js";
import { readNonEmptyString, readObject } from "./json-values.js";

/**
 * Runs what an accepted confirmation approves: a tool action or a secret
 * binding. Returns the interaction with the result of the execution.
 */
export async function executeAcceptedConfirmation(
  deps: IssueInteractionRouteDeps,
  req: Request,
  target: ResolvableInteraction,
  interaction: IssueThreadInteraction,
): Promise<IssueThreadInteraction> {
  if (interaction.kind !== "request_confirmation" || interaction.status !== "accepted") return interaction;
  const payload = readObject(interaction.payload);
  let executed: IssueThreadInteraction = interaction;
  const { actionRequestId } = readObject(payload.toolAction);
  if (typeof actionRequestId === "string") {
    executed = await executeToolAction(deps, target, interaction, actionRequestId);
  }
  const { proposalId, configPath } = readObject(payload.secretProposal);
  if (typeof proposalId === "string") {
    executed = await executeSecretProposal(deps, req, target, {
      interactionId: interaction.id,
      proposalId,
      configPath: typeof configPath === "string" ? configPath : "unknown",
    });
  }
  return executed;
}

async function executeToolAction(
  deps: IssueInteractionRouteDeps,
  { issue, actor }: ResolvableInteraction,
  interaction: IssueThreadInteraction,
  actionRequestId: string,
): Promise<IssueThreadInteraction> {
  if (!deps.opts.approveToolActionRequest) return interaction;
  const approval = readObject(
    await deps.opts.approveToolActionRequest({
      companyId: issue.companyId,
      issueId: issue.id,
      interactionId: interaction.id,
      actionRequestId,
      actor: { agentId: actor.agentId, userId: actorUserId(actor) },
    }),
  );
  const status = readToolActionExecutionStatus(approval.status);
  if (!status) return interaction;
  return {
    ...interaction,
    result: {
      ...readObject(interaction.result),
      toolAction: {
        version: 1,
        status,
        errorMessage: readNonEmptyString(approval.error),
        resultSummary: readNonEmptyString(approval.resultSummary),
        updatedAt: new Date().toISOString(),
      },
    },
  } as IssueThreadInteraction;
}

type SecretProposalRef = { interactionId: string; proposalId: string; configPath: string };

async function executeSecretProposal(
  deps: IssueInteractionRouteDeps,
  req: Request,
  target: ResolvableInteraction,
  ref: SecretProposalRef,
): Promise<IssueThreadInteraction> {
  const { issue, interactionSvc } = target;
  const record = (execution: Parameters<typeof interactionSvc.recordSecretProposalExecutionResult>[3]) =>
    interactionSvc.recordSecretProposalExecutionResult(issue, ref.interactionId, ref.proposalId, execution);
  try {
    await approveSecretProposal(deps, req, target, ref);
    return await record({ status: "executed" });
  } catch (error) {
    const errorCode = secretProposalExecutionErrorCode(error);
    const recorded = await record({ status: "failed", errorCode });
    // The binding can exist although a later step failed.
    if (readObject(readObject(recorded.result).secretProposal).status !== "executed") {
      await commentSecretProposalFailure(deps, target, ref, errorCode);
    }
    return recorded;
  }
}

async function approveSecretProposal(
  deps: IssueInteractionRouteDeps,
  req: Request,
  { issue, actor }: ResolvableInteraction,
  { interactionId, proposalId }: SecretProposalRef,
) {
  if (deps.opts.approveSecretProposal) {
    await deps.opts.approveSecretProposal({
      companyId: issue.companyId,
      issueId: issue.id,
      interactionId,
      proposalId,
      actor: { agentId: actor.agentId, userId: actorUserId(actor) },
    });
    return;
  }
  const proposal = await deps.secretProposals.getById(issue.companyId, proposalId);
  if (
    !proposal ||
    proposal.kind !== "binding" ||
    proposal.originIssueId !== issue.id ||
    proposal.interactionId !== interactionId
  ) {
    throw notFound("Secret proposal not found");
  }
  await deps.secretProposals.approve(issue.companyId, proposal.id, {
    resolvedByUserId: actorUserId(actor) ?? "board",
    assertCanResolve: (lockedProposal, txDb) =>
      assertCanResolveProposal({
        db: txDb,
        actor: req.actor,
        companyId: issue.companyId,
        proposal: lockedProposal,
      }),
  });
}

async function commentSecretProposalFailure(
  deps: IssueInteractionRouteDeps,
  { issue, actor }: ResolvableInteraction,
  { interactionId, configPath }: SecretProposalRef,
  errorCode: string,
) {
  try {
    await deps.svc.addComment(
      issue.id,
      `Secret binding execution failed\n\n- Config path: \`${configPath}\`\n- Error code: \`${errorCode}\`\n- Binding created: **no**`,
      { userId: actorUserId(actor) ?? "board" },
    );
  } catch (err) {
    logger.warn(
      { err, issueId: issue.id, interactionId, errorCode },
      "failed to post secret proposal execution failure comment",
    );
  }
}

function secretProposalExecutionErrorCode(error: unknown) {
  if (error instanceof HttpError) {
    return readNonEmptyString(readObject(error.details).code) ?? `http_${error.status}`;
  }
  return "secret_proposal_execution_failed";
}
