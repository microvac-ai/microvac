import type { Request, Response } from "express";
import { withAntigravitySwarmMarkers } from "../../services/antigravity-swarm.js";
import { getAccessibleResource } from "../authz.js";
import type { IssueCommentRouteDeps } from "./comment-route-deps.js";
import { readNonEmptyString } from "./json-values.js";

export const MAX_ISSUE_COMMENT_LIMIT = 500;

/** Finds the issue of a read request. Sends the answer and returns null when the actor cannot read it. */
export async function findReadableIssue(
  { getIssueById, assertIssueReadAllowed }: IssueCommentRouteDeps,
  req: Request,
  res: Response,
) {
  const issue = await getAccessibleResource(req, res, getIssueById(req, req.params.id as string), "Issue not found");
  if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return null;
  return issue;
}

export async function listRecentComments(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  const issue = await findReadableIssue(deps, req, res);
  if (!issue) return;
  res.json(await deps.readRecentComments(issue));
}

export async function listComments(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  const { db, svc, runRedactions } = deps;
  const issue = await findReadableIssue(deps, req, res);
  if (!issue) return;
  const comments = await svc.listComments(issue.id, {
    companyId: issue.companyId,
    afterCommentId: readNonEmptyString(req.query.after) ?? readNonEmptyString(req.query.afterCommentId),
    order: readNonEmptyString(req.query.order)?.toLowerCase() === "asc" ? "asc" : "desc",
    limit: readLimit(req.query.limit),
  });
  res.json(
    await runRedactions.redactForIssue(issue.companyId, issue.id,
      await withAntigravitySwarmMarkers(db, issue.companyId, issue.id, comments)),
  );
}

function readLimit(value: unknown) {
  const limit = Number(readNonEmptyString(value));
  return Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), MAX_ISSUE_COMMENT_LIMIT) : null;
}

export async function readComment(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  const { db, svc, runRedactions } = deps;
  const issue = await findReadableIssue(deps, req, res);
  if (!issue) return;
  const comment = await svc.getComment(req.params.commentId as string);
  if (!comment || comment.issueId !== req.params.id) {
    res.status(404).json({ error: "Comment not found" });
    return;
  }
  const [marked] = await withAntigravitySwarmMarkers(db, issue.companyId, issue.id, [comment]);
  res.json(await runRedactions.redactForIssue(issue.companyId, issue.id, marked));
}
