import type { Request, Response } from "express";
import { forbidden } from "../../errors.js";
import { authorizationDeniedDetails } from "../../services/authorization.js";
import { assertBoard, getAccessibleResource, getActorInfo } from "../authz.js";
import type { IssueRecoveryRouteDeps, RecoveryIssue } from "./recovery-route-deps.js";

/** Finds the issue of a board command. Sends the answer and returns null when the actor cannot read it. */
export async function findBoardIssue({ svc, assertIssueReadAllowed }: IssueRecoveryRouteDeps, req: Request, res: Response) {
  assertBoard(req);
  const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
  if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return null;
  return issue;
}

/** Same as `findBoardIssue`, for a command that also needs a company permission. */
export async function findPermittedIssue(
  deps: IssueRecoveryRouteDeps,
  req: Request,
  res: Response,
  action: "runtime:manage" | "runtime:confirm_owner_stop",
) {
  const issue = await findBoardIssue(deps, req, res);
  if (!issue) return null;
  const decision = await deps.access.decide({ actor: req.actor, action, resource: { type: "company", companyId: issue.companyId } });
  if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
  return issue;
}

export async function assertIssueMutationAllowed(deps: IssueRecoveryRouteDeps, req: Request, issue: RecoveryIssue) {
  const decision = await deps.decideIssueAccess(req, issue, "issue:mutate");
  if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
}

/** The input that each recovery service receives. */
export function commandScope({ db }: IssueRecoveryRouteDeps, req: Request, issue: RecoveryIssue) {
  return { db, companyId: issue.companyId, issueId: issue.id, actorId: getActorInfo(req).actorId };
}
