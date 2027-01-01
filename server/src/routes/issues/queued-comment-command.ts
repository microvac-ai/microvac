import type { Request, Response } from "express";
import { z } from "zod";
import { conflict, forbidden, notFound } from "../../errors.js";
import {
  QueuedCommentMutationError,
  QueuedCommentMutationForbiddenError,
  type QueuedCommentIssueContext,
} from "../../modules/wake-queue/index.js";
import { authorizationDeniedDetails } from "../../services/authorization.js";
import { NativeSessionSteeringError } from "../../services/native-runtime/native-session-executor.js";
import { assertBoard, getAccessibleResource } from "../authz.js";
import { MAX_ISSUE_COMMENT_LIMIT } from "./comment-read.js";
import type { CommentIssue, IssueCommentRouteDeps } from "./comment-route-deps.js";

export const queuedCommentMutationTargetSchema = z.object({
  queueId: z.string().min(1),
  revision: z.string().min(1),
});
export const queuedCommentSteeringTargetSchema = queuedCommentMutationTargetSchema.extend({
  targetRunId: z.string().min(1),
});
export const queuedCommentInterruptTargetSchema = queuedCommentMutationTargetSchema.extend({
  targetRunId: z.string().min(1).nullable(),
});
export const editQueuedCommentSchema = queuedCommentMutationTargetSchema.extend({
  body: z
    .string()
    .min(1)
    .max(200_000)
    .refine(
      (value) => value.trim().length > 0,
      "Queued message cannot be empty",
    ),
});
export const reorderQueuedCommentsSchema = queuedCommentMutationTargetSchema.extend({
  orderedCommentIds: z.array(z.string().min(1)).max(MAX_ISSUE_COMMENT_LIMIT),
});

/** Finds the issue of a board user's queue command. Sends the answer and returns null when there is no access. */
export async function findBoardUserIssue({ svc }: IssueCommentRouteDeps, req: Request, res: Response) {
  assertBoard(req);
  if (!req.actor.userId) throw forbidden("Board user context required");
  return getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
}

export async function assertCommentAllowed(deps: IssueCommentRouteDeps, req: Request, issue: CommentIssue) {
  const decision = await deps.decideIssueAccess(req, issue, "issue:comment");
  if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
}

/** Builds the four-field issue context that the queue mutations receive. */
export function buildQueuedCommentIssueContext(issue: CommentIssue): QueuedCommentIssueContext {
  return {
    id: issue.id,
    companyId: issue.companyId,
    assigneeAgentId: issue.assigneeAgentId,
    executionRunId: issue.executionRunId ?? null,
  };
}

/** Runs a queue mutation and maps its error onto the HTTP error of the route. */
export async function runQueuedCommentMutation<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toHttpError(error);
  }
}

function toHttpError(error: unknown) {
  if (error instanceof QueuedCommentMutationError) {
    return error.code === "queued_comment_issue_not_found"
      ? notFound(error.message)
      : conflict(error.message, { code: error.code });
  }
  if (error instanceof QueuedCommentMutationForbiddenError) return forbidden(error.message);
  if (error instanceof NativeSessionSteeringError) {
    return conflict(error.message, { code: error.code, retryable: true });
  }
  return error;
}

export function queuedCommentDiscardDenial(issue: { identifier?: string | null }, comment: { authorAgentId: string | null }) {
  const identifier = issue.identifier ?? null;
  const prefix = identifier && /^[A-Z][A-Z0-9]*-\d+$/.test(identifier) ? identifier.split("-")[0] : null;
  const where = identifier && prefix ? `[${identifier}](/${prefix}/issues/${identifier})` : "its task";
  if (comment.authorAgentId) {
    return `A board user with access to ${where} can discard this agent-authored queued message from its queue. `
      + "The authoring agent can also cancel its own message. Do not try other agent routes.";
  }
  return `Only the author of a queued comment can discard it, from that queued message's menu on ${where}. `
    + "This denial is final: no board, admin or agent override exists, so do not try other routes. "
    + `Tell the author to discard it there.`;
}
