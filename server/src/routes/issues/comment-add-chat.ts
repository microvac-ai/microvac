import { issueComments, issues as issueRows, type Db } from "@paperclipai/db";
import { and, eq } from "drizzle-orm";
import { forbidden, unprocessable } from "../../errors.js";
import { deliverConversationComments } from "../../services/agent-conversations.js";
import { enqueueFastResponse } from "../../services/fast-responses.js";
import { logActivity, publishActivity, type ActivityPublication } from "../../services/index.js";
import { getActorInfo } from "../authz.js";
import type { AddCommentRequest } from "./comment-add-context.js";

function requireConversationOwner({ req, issue }: AddCommentRequest): string {
  if (!req.actor.userId) throw forbidden("Board user access required");
  if (req.actor.userId !== issue.conversationUserId) throw forbidden("Only the conversation owner can send messages or start a new session");
  if (!req.body.clientRequestId) throw unprocessable("Chat messages require a clientRequestId for safe retries");
  return req.actor.userId;
}

async function saveChatMessage(request: AddCommentRequest, agentId: string, userId: string) {
  const { deps, req, issue } = request;
  const actor = getActorInfo(req);
  const publications: ActivityPublication[] = [];
  const comment = await deps.db.transaction(async (tx) => {
    await tx.select({ id: issueRows.id }).from(issueRows).where(and(
      eq(issueRows.id, issue.id), eq(issueRows.companyId, issue.companyId),
    )).for("update");
    const [existing] = await tx.select({ id: issueComments.id }).from(issueComments).where(and(
      eq(issueComments.issueId, issue.id), eq(issueComments.authorUserId, userId),
      eq(issueComments.clientRequestId, req.body.clientRequestId),
    ));
    const saved = await deps.svc.addComment(issue.id, req.body.body, { userId }, {
      clientRequestId: req.body.clientRequestId, authorType: "user", attachmentIds: req.body.attachmentIds,
    }, tx);
    if (existing) return saved;
    await logActivity(tx as unknown as Db, {
      companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
      action: "issue.comment_added", entityType: "issue", entityId: issue.id,
      details: { commentId: saved.id, identifier: issue.identifier },
    }, publications);
    await enqueueFastResponse(tx as unknown as Db, {
      companyId: issue.companyId, issueId: issue.id, agentId, responsibleUserId: userId,
      sourceCommentId: saved.id, sourceKey: `comment:${saved.id}`, acceptedAt: new Date(saved.createdAt),
      sessionGeneration: issue.conversationSessionGeneration,
    });
    return saved;
  });
  for (const publication of publications) publishActivity(publication);
  return comment;
}

export async function addChatMessage(request: AddCommentRequest, agentId: string) {
  const { deps, req, res, issue } = request;
  const userId = requireConversationOwner(request);
  if (!(await deps.assertAgentIssueCommentAllowed(req, res, issue))) return;
  if (req.body.body.trim() !== "/new" && !(await deps.assertBoardCommentNotPaused(req, res, issue))) return;
  const comment = await saveChatMessage(request, agentId, userId);
  await deps.issueReferencesSvc.syncComment(comment.id);
  await deliverConversationComments(deps.db, issue, deps.heartbeat.wakeup);
  res.status(201).json(comment);
}
