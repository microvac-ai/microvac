import type { Request, Response } from "express";
import type { IssueThreadInteraction } from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { type AttentionHandledFor, attentionHandledDetails } from "../../services/attention-receipts.js";
import { queueIssueAssignmentWakeup } from "../../services/issue-assignment-wakeup.js";
import { readAcceptedPlanConfirmationTarget } from "../../services/issues.js";
import { executeAcceptedConfirmation } from "./interaction-accept-execution.js";
import {
  type ResolvableInteraction,
  assertNotConnectionIntent,
  interactionAccess,
  interactionResolver,
} from "./interaction-access.js";
import { actorUserId, interactionHandledFor, resolutionDetails } from "./interaction-details.js";
import type { InteractionResolution, IssueInteractionRouteDeps } from "./interaction-route-deps.js";
import { queueResolvedInteractionContinuationWakeup } from "./interaction-wakeup.js";
import { logIssueActivity } from "./issue-activity.js";

type AcceptResult = Awaited<ReturnType<InteractionResolution["interactionSvc"]["acceptInteraction"]>>;

export function acceptInteraction(deps: IssueInteractionRouteDeps) {
  const { db, heartbeat } = deps;
  const access = interactionAccess(deps);

  return async (req: Request, res: Response) => {
    const target = await access.resolvableInteraction(req, res);
    if (!target) return;
    const { issue, interactionId, actor, interactionSvc, current, resolutionAuthorization } = target;
    assertNotConnectionIntent(current);
    const suggestedTaskEffectsAuthorized =
      current.kind !== "suggest_tasks" ||
      (await deps.assertSuggestedTaskEffectsAllowed(req, res, issue, current, req.body.selectedClientKeys));
    if (!suggestedTaskEffectsAuthorized) return;

    if (current.kind === "request_confirmation" && current.payload.toolAction) {
      const { actionRequestId } = current.payload.toolAction;
      await approveToolReview(deps, target, actionRequestId, req.body.rememberAction === true);
      res.json(await interactionSvc.getById(current.id));
      return;
    }
    if (req.body.rememberAction) {
      throw unprocessable("Remembered permission is only supported for tool reviews");
    }
    const handledFor = await interactionHandledFor(db, issue, interactionId, actor);
    const accepted = await interactionSvc.acceptInteraction(issue, interactionId, req.body, {
      ...interactionResolver(actor, resolutionAuthorization),
      suggestedTaskEffectsAuthorized,
    });
    const { interaction, createdIssues, continuationIssue } = accepted;
    const executed = await executeAcceptedConfirmation(deps, req, target, interaction);

    await logAcceptance(deps, target, interaction, handledFor);
    if (continuationIssue) await logContinuationIssue(deps, target, interaction.id, continuationIssue);
    for (const createdIssue of createdIssues) {
      void queueIssueAssignmentWakeup({
        heartbeat,
        issue: createdIssue,
        reason: "issue_assigned",
        mutation: "interaction_accept",
        contextSource: "issue.interaction.accept",
        requestedByActorType: actor.actorType,
        requestedByActorId: actor.actorId,
      });
    }
    const planAccepted = isAcceptedPlan(interaction, issue.id);
    await queueResolvedInteractionContinuationWakeup({
      db,
      heartbeat,
      issue: { ...(continuationIssue ?? issue), companyId: issue.companyId },
      interaction: executed,
      actor,
      source: "issue.interaction.accept",
      forceFreshSession: planAccepted,
      workspaceRefreshReason: planAccepted ? "accepted_plan_confirmation" : null,
    });

    res.json(executed);
  };
}

async function approveToolReview(
  deps: IssueInteractionRouteDeps,
  { issue, current, actor }: ResolvableInteraction,
  actionRequestId: string,
  rememberAction: boolean,
) {
  if (!deps.opts.approveToolActionRequest) throw unprocessable("Tool review resolution is unavailable");
  await deps.opts.approveToolActionRequest({
    companyId: issue.companyId,
    issueId: issue.id,
    interactionId: current.id,
    actionRequestId,
    rememberAction,
    actor: { agentId: actor.agentId, userId: actorUserId(actor) },
  });
}

async function logAcceptance(
  deps: IssueInteractionRouteDeps,
  { issue, actor, resolutionAuthorization }: ResolvableInteraction,
  interaction: IssueThreadInteraction,
  handledFor: AttentionHandledFor | null,
) {
  const expired = interaction.status === "expired";
  const tasks = interaction.kind === "suggest_tasks" ? interaction.result : null;
  // The receipt uses the history verb: an accepted card reads
  // "Approved by @x", an answered one "Answered by @x" (PAP-767).
  const outcome = interaction.status === "answered" ? "answered" : "approved";
  const action = expired ? "issue.thread_interaction_expired" : "issue.thread_interaction_accepted";
  await logIssueActivity(deps.db, issue, actor, action, {
    ...resolutionDetails(interaction, actor, resolutionAuthorization),
    createdTaskCount: tasks?.createdTasks?.length ?? 0,
    skippedTaskCount: tasks?.skippedClientKeys?.length ?? 0,
    ...(expired ? {} : attentionHandledDetails(handledFor, outcome)),
  });
}

/** The acceptance can also change the status, the mode or the assignee of the task. */
async function logContinuationIssue(
  deps: IssueInteractionRouteDeps,
  { issue, actor }: ResolvableInteraction,
  interactionId: string,
  next: NonNullable<AcceptResult["continuationIssue"]>,
) {
  await logIssueActivity(deps.db, issue, actor, "issue.updated", {
    identifier: issue.identifier,
    status: next.status,
    ...(next.workMode ? { workMode: next.workMode } : {}),
    assigneeAgentId: next.assigneeAgentId ?? null,
    assigneeUserId: next.assigneeUserId ?? null,
    source: "request_confirmation_accept",
    interactionId,
    _previous: {
      status: issue.status,
      workMode: issue.workMode,
      assigneeAgentId: issue.assigneeAgentId ?? null,
      assigneeUserId: issue.assigneeUserId ?? null,
    },
  });
}

function isAcceptedPlan(interaction: IssueThreadInteraction, issueId: string) {
  if (interaction.kind !== "request_confirmation" || interaction.status !== "accepted") return false;
  const target = readAcceptedPlanConfirmationTarget(interaction.payload, issueId);
  return target?.issueId === issueId && target.key === "plan";
}
