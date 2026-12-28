import type { Request, Response } from "express";
import { issueDocumentKeySchema } from "@paperclipai/shared";
import { getAccessibleResource } from "../authz.js";
import type { IssueDocumentRouteDeps } from "./document-route-deps.js";

/** Answers 400 and returns null when the key in the path is not valid. */
function readDocumentKey(req: Request, res: Response) {
  const parsed = parseDocumentKey(req);
  if (parsed.success) return parsed.data;
  res.status(400).json({ error: "Invalid document key", details: parsed.error.issues });
  return null;
}

export function parseDocumentKey(req: Request) {
  return issueDocumentKeySchema.safeParse(String(req.params.key ?? "").trim().toLowerCase());
}

/**
 * The access checks of the document routes. Each function returns null after it
 * has sent the refusal. The access check always comes before the key check, so
 * that a bad key does not reveal that a task exists.
 */
export function issueDocumentAccess(deps: IssueDocumentRouteDeps) {
  const findIssue = (req: Request, res: Response) =>
    getAccessibleResource(req, res, deps.svc.getById(req.params.id as string), "Issue not found");

  async function readableIssue(req: Request, res: Response) {
    const issue = await getAccessibleResource(
      req,
      res,
      deps.getIssueById(req, req.params.id as string),
      "Issue not found",
    );
    if (!issue || !(await deps.assertIssueReadAllowed(req, res, issue))) return null;
    return issue;
  }

  async function readableDocument(req: Request, res: Response) {
    const issue = await readableIssue(req, res);
    const key = issue && readDocumentKey(req, res);
    return issue && key ? { issue, key } : null;
  }

  /** For annotations. They stay open to runs that cannot change deliverables. */
  async function annotatableDocument(
    req: Request,
    res: Response,
    options?: { allowVisibleIssueWrite?: boolean },
  ) {
    const issue = await findIssue(req, res);
    if (!issue || !(await deps.assertAgentIssueMutationAllowed(req, res, issue, options))) return null;
    const key = readDocumentKey(req, res);
    return key ? { issue, key } : null;
  }

  async function writableDocument(req: Request, res: Response) {
    const issue = await findIssue(req, res);
    if (!issue || !(await deps.assertAgentIssueMutationAllowed(req, res, issue))) return null;
    if (!(await deps.assertDeliverableMutationAllowedByRunContext(req, res, issue))) return null;
    const key = readDocumentKey(req, res);
    return key ? { issue, key } : null;
  }

  async function boardDocument(req: Request, res: Response) {
    const issue = await findIssue(req, res);
    if (!issue) return null;
    if (req.actor.type !== "board") {
      res.status(403).json({ error: "Board authentication required" });
      return null;
    }
    const key = readDocumentKey(req, res);
    return key ? { issue, key } : null;
  }

  return { readableIssue, readableDocument, annotatableDocument, writableDocument, boardDocument };
}
