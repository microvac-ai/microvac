import type { Request, Response } from "express";
import { agents, approvals, companyMemberships, issueApprovals, issueThreadInteractions, issues as issueRows } from "@paperclipai/db";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { forbidden, unprocessable } from "../../errors.js";
import { activeIssueInteractionCondition } from "../../services/issue-question-context.js";
import type { CommentIssue } from "./comment-route-deps.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";

type BlockedDeps = Pick<UpdateIssueRouteDeps, "db" | "svc">;
type UnblockOwner = "board" | { agentId: string } | { userId: string };
type UnblockDescriptor = { owner: UnblockOwner };

const SELF_ONLY = "Agents may only name themselves as an unblock owner";

/** Refuses an unblock owner that the actor may not name or that is not in the company. */
export async function assertUnblockOwnerAllowed(
  deps: BlockedDeps,
  req: Request,
  companyId: string,
  descriptor: UnblockDescriptor | null | undefined,
  nextStatus: string,
) {
  if (!descriptor) return;
  if (nextStatus !== "blocked") throw unprocessable("unblockDescriptor requires blocked status");
  const { owner } = descriptor;
  if (req.actor.type === "agent" && (owner === "board" || "userId" in owner)) throw forbidden(SELF_ONLY);
  if (owner === "board") return;
  if ("agentId" in owner) await assertUnblockAgent(deps, req, companyId, owner.agentId);
  else if ("userId" in owner) await assertUnblockUser(deps, companyId, owner.userId);
}

async function assertUnblockAgent({ db }: BlockedDeps, req: Request, companyId: string, agentId: string) {
  const [target] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
    .limit(1);
  if (!target) throw unprocessable("Unblock owner agent must belong to the issue company");
  if (req.actor.type === "agent" && req.actor.agentId !== agentId) throw forbidden(SELF_ONLY);
}

async function assertUnblockUser({ db }: BlockedDeps, companyId: string, userId: string) {
  const [member] = await db
    .select({ id: companyMemberships.id })
    .from(companyMemberships)
    .where(
      and(
        eq(companyMemberships.companyId, companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.principalId, userId),
        eq(companyMemberships.status, "active"),
      ),
    )
    .limit(1);
  if (!member) throw unprocessable("Unblock owner user must be an active company member");
}

/** A task may only become blocked when something can unblock it. Answers the request when nothing can. */
export async function assertBlockedHasWayOut(
  deps: BlockedDeps,
  res: Response,
  issue: CommentIssue,
  requestedBlockerIds: string[] | null,
  hasDescriptor: boolean,
): Promise<boolean> {
  const unresolvedBlocker = await hasUnresolvedBlocker(deps, issue, requestedBlockerIds);
  const [interaction, approval] = await Promise.all([
    hasPendingInteraction(deps, issue),
    hasPendingApproval(deps, issue),
  ]);
  if (unresolvedBlocker || interaction || approval || hasDescriptor) return true;
  res.status(422).json({
    error: "Entering blocked requires unresolved blockers, a pending interaction/approval, or unblockDescriptor",
  });
  return false;
}

async function hasUnresolvedBlocker({ db, svc }: BlockedDeps, issue: CommentIssue, requestedIds: string[] | null) {
  if (!requestedIds) return (await svc.getDependencyReadiness(issue.id)).unresolvedBlockerCount > 0;
  const ids = [...new Set(requestedIds)];
  if (ids.length === 0) return false;
  const rows = await db
    .select({ id: issueRows.id })
    .from(issueRows)
    .where(
      and(
        eq(issueRows.companyId, issue.companyId),
        inArray(issueRows.id, ids),
        notInArray(issueRows.status, ["done", "cancelled"]),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

async function hasPendingInteraction({ db }: BlockedDeps, issue: CommentIssue) {
  const rows = await db
    .select({ id: issueThreadInteractions.id })
    .from(issueThreadInteractions)
    .where(
      and(
        eq(issueThreadInteractions.companyId, issue.companyId),
        eq(issueThreadInteractions.issueId, issue.id),
        eq(issueThreadInteractions.status, "pending"),
        activeIssueInteractionCondition(),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

async function hasPendingApproval({ db }: BlockedDeps, issue: CommentIssue) {
  const rows = await db
    .select({ id: approvals.id })
    .from(issueApprovals)
    .innerJoin(approvals, eq(issueApprovals.approvalId, approvals.id))
    .where(
      and(
        eq(issueApprovals.companyId, issue.companyId),
        eq(issueApprovals.issueId, issue.id),
        eq(approvals.status, "pending"),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
