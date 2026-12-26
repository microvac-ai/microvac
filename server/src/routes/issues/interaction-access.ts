import type { Request, Response } from "express";
import type { IssueThreadInteraction } from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { assertBoard, getAccessibleResource, getActorInfo } from "../authz.js";
import { actorUserId } from "./interaction-details.js";
import type { InteractionResolution, IssueInteractionRouteDeps } from "./interaction-route-deps.js";
import type { RouteActor } from "./issue-activity.js";

/** Each function returns null after it has sent the refusal. */
export function interactionAccess(deps: IssueInteractionRouteDeps) {
  const findIssue = (req: Request, res: Response) =>
    getAccessibleResource(req, res, deps.svc.getById(req.params.id as string), "Issue not found");

  async function resolvableInteraction(req: Request, res: Response) {
    const issue = await findIssue(req, res);
    if (!issue) return null;
    const interactionId = req.params.interactionId as string;
    const authorization = await deps.getIssueThreadInteractionResolutionAuthorization(
      req,
      res,
      issue,
      interactionId,
    );
    if (!authorization) return null;
    return { issue, interactionId, actor: getActorInfo(req), ...authorization };
  }

  async function boardInteraction(req: Request, res: Response, verb: "skip" | "cancel") {
    const issue = await findIssue(req, res);
    if (!issue) return null;
    if (req.actor.type === "agent") {
      res.status(403).json({
        error: `Agent actors cannot ${verb} issue-thread interactions through this board-only route`,
      });
      return null;
    }
    assertBoard(req);
    return { issue, interactionId: req.params.interactionId as string, actor: getActorInfo(req) };
  }

  return { findIssue, resolvableInteraction, boardInteraction };
}

export type ResolvableInteraction = NonNullable<
  Awaited<ReturnType<ReturnType<typeof interactionAccess>["resolvableInteraction"]>>
>;

/** The resolver, in the form that the interaction service expects. */
export function interactionResolver(
  actor: RouteActor,
  authorization: InteractionResolution["resolutionAuthorization"],
) {
  return {
    agentId: actor.agentId,
    runId: actor.runId,
    userId: actorUserId(actor),
    resolverPolicyRestriction: authorization.resolverPolicyRestriction,
  };
}

export function assertNotConnectionIntent(interaction: IssueThreadInteraction) {
  if (interaction.kind === "connection_intent") {
    throw unprocessable("Connection intents must be resolved through the connection intent endpoints");
  }
}
