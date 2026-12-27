import type { Db } from "@paperclipai/db";
import { forbidden } from "../../errors.js";
import {
  ANTIGRAVITY_SWARM_UNAVAILABLE,
  antigravitySwarmCommentRefusal,
  antigravitySwarmRequestFromComment,
  antigravitySwarmRequestRefusal,
  recordAntigravitySwarmRequest,
} from "../../services/antigravity-swarm.js";
import type { AddCommentRequest, CommentPlan, CommentState } from "./comment-add-context.js";
import { findAcceptedComment } from "./comment-add-receipt.js";

async function swarmRefusal({ deps, req, issue }: AddCommentRequest, userId: string) {
  // A resend of an already accepted request returns its original receipt later; availability
  // applies only to new requests (the setting may have changed since the first send).
  const { clientRequestId } = req.body;
  if (clientRequestId && (await findAcceptedComment(deps.db, issue, userId, clientRequestId))) return null;
  if (issue.conversationAgentId) return "Swarm works in task comments, not in chats.";
  return await antigravitySwarmCommentRefusal(deps.db, issue)
    ?? antigravitySwarmRequestRefusal(antigravitySwarmRequestFromComment(String(req.body.body ?? "")));
}

/** Returns false when the request got a refusal. */
export async function admitSwarmRequest(request: AddCommentRequest): Promise<boolean> {
  const { req, res } = request;
  if (req.actor.type !== "board" || !req.actor.userId) throw forbidden("Only a signed-in user can start a swarm");
  const refusal = await swarmRefusal(request, req.actor.userId);
  if (!refusal) return true;
  res.status(422).json({ error: refusal, code: ANTIGRAVITY_SWARM_UNAVAILABLE });
  return false;
}

/** The swarm request commits with its comment or not at all. */
export async function recordSwarmRequest(tx: Db, plan: CommentPlan, state: CommentState, commentId: string) {
  if (!plan.swarmRequested || plan.actor.actorType !== "user") return;
  await recordAntigravitySwarmRequest(tx, {
    companyId: state.currentIssue.companyId, issueId: state.currentIssue.id, commentId, userId: plan.actor.actorId,
  });
}
