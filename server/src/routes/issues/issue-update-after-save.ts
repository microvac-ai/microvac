import { issues as issueRows } from "@paperclipai/db";
import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../../services/index.js";
import { deliverAgentUnblockNotification } from "../../services/routable-blocked.js";
import type { ActiveIssueRun, CommentIssue } from "./comment-route-deps.js";
import type { RouteActor } from "./issue-activity.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { UpdatedIssue } from "./issue-update-wakeup-queue.js";
import {
  buildIssueWorkspaceChangeActivityDetails,
  emptyWorkspaceNameMaps,
  hasIssueWorkspaceAuditChange,
  summarizeIssueWorkspaceForActivity,
} from "./workspace-activity.js";

type ReferenceSummary = Awaited<
  ReturnType<UpdateIssueRouteDeps["issueReferencesSvc"]["listIssueReferenceSummary"]>
>;

/** Tells the agent that can unblock the task, and records when it was told. */
export async function notifyUnblockOwner(
  { db, heartbeat }: Pick<UpdateIssueRouteDeps, "db" | "heartbeat">,
  issue: UpdatedIssue,
): Promise<UpdatedIssue> {
  const receipt: { at: Date | null } = { at: null };
  await deliverAgentUnblockNotification({
    issue,
    wakeup: heartbeat.wakeup,
    markNotified: async (notifiedAt) => {
      receipt.at = notifiedAt;
    },
  });
  if (!receipt.at) return issue;
  await db
    .update(issueRows)
    .set({ blockedOwnerNotifiedAt: receipt.at })
    .where(and(eq(issueRows.id, issue.id), eq(issueRows.companyId, issue.companyId)));
  return { ...issue, blockedOwnerNotifiedAt: receipt.at };
}

/** Stops the run of a task that was just cancelled. A failed stop is logged and does not fail the update. */
export async function cancelRunOfCancelledIssue(
  { db, heartbeat }: Pick<UpdateIssueRouteDeps, "db" | "heartbeat">,
  existing: CommentIssue,
  actor: RouteActor,
  run: ActiveIssueRun,
): Promise<string | null> {
  const logRun = (companyId: string, action: string, runId: string, details: Record<string, unknown>) =>
    logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId,
      action,
      entityType: "heartbeat_run",
      entityId: runId,
      issueId: existing.id,
      details: { ...details, source: "issue_status_cancelled", issueId: existing.id },
    });
  let cancelledRunId: string | null = null;
  try {
    const cancelled = await heartbeat.cancelRun(run.id);
    if (cancelled) {
      cancelledRunId = cancelled.id;
      await logRun(cancelled.companyId, "heartbeat.cancelled", cancelled.id, { agentId: cancelled.agentId });
    }
  } catch (err) {
    logger.warn({ err, issueId: existing.id, runId: run.id }, "failed to cancel run for cancelled issue");
    await logRun(existing.companyId, "heartbeat.cancel_failed", run.id, {});
  }
  return cancelledRunId;
}

/** Reads the references again after the title or the description changed. */
export async function syncIssueReferences(
  { issueReferencesSvc, externalObjectsSvc }: Pick<UpdateIssueRouteDeps, "issueReferencesSvc" | "externalObjectsSvc">,
  issueId: string,
  before: ReferenceSummary | null,
) {
  await issueReferencesSvc.syncIssue(issueId);
  await externalObjectsSvc.syncIssueSafely(issueId);
  const after = await issueReferencesSvc.listIssueReferenceSummary(issueId);
  return { after, diff: before && after ? issueReferencesSvc.diffIssueReferenceSummary(before, after) : null };
}

/** The new blockers of a task, with the part that the reader may see. */
export async function readUpdatedBlockers(
  { svc, redactIssueRelationEdges }: Pick<UpdateIssueRouteDeps, "svc" | "redactIssueRelationEdges">,
  req: Request,
  issue: UpdatedIssue,
  requestedBlockerIds: string[],
) {
  const relations = await svc.getRelationSummaries(issue.id);
  const visible = await redactIssueRelationEdges(req, issue.companyId, relations);
  return {
    relations,
    response: {
      blockedByIssueIds: issue.blockedByIssueIds ?? [...new Set(requestedBlockerIds)].sort(),
      blockedBy: visible.blockedBy,
      blocks: visible.blocks,
    },
  };
}

/** Shows that the run of the actor is alive. */
export async function reportActorRunActivity(
  { heartbeat }: Pick<UpdateIssueRouteDeps, "heartbeat">,
  runId: string | null | undefined,
) {
  if (!runId) return;
  await heartbeat
    .reportRunActivity(runId)
    .catch((err) => logger.warn({ err, runId }, "failed to clear detached run warning after issue activity"));
}

/** What changed in the workspace of the task, for the activity log. */
export async function describeWorkspaceChange(
  { db }: Pick<UpdateIssueRouteDeps, "db">,
  existing: CommentIssue,
  issue: UpdatedIssue,
  previous: Record<string, unknown>,
) {
  if (!hasIssueWorkspaceAuditChange(previous)) return null;
  try {
    return await buildIssueWorkspaceChangeActivityDetails(db, issue.companyId, existing, issue);
  } catch (err) {
    logger.warn({ err, issueId: issue.id }, "failed to enrich issue workspace change activity details");
    const names = emptyWorkspaceNameMaps();
    return {
      from: summarizeIssueWorkspaceForActivity(existing, names),
      to: summarizeIssueWorkspaceForActivity(issue, names),
    };
  }
}
