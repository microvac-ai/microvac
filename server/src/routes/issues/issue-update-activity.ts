import { logActivity } from "../../services/index.js";
import { authenticatedActorResponsibleUserId } from "./comment-attribution.js";
import { summarizeIssueReferenceActivityDetails, summarizeIssueRelationForActivity } from "./reference-activity.js";
import type { Request } from "express";
import type { RouteActor } from "./issue-activity.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { SavedComment, UpdatedIssue } from "./issue-update-wakeup-queue.js";

type ReferenceDiff = ReturnType<UpdateIssueRouteDeps["issueReferencesSvc"]["diffIssueReferenceSummary"]>;

/** What a committed task update did, as the activity log tells it. */
export type IssueUpdateOutcome = {
  req: Request;
  issue: UpdatedIssue;
  actor: RouteActor;
  authorizationReason: string | null | undefined;
  resumeRequested: boolean;
  reopened: boolean;
  reopenFromStatus: string | null;
  /** The scheduled retry that the comment replaced, if any. */
  supersededRetry: { runId: string | null; cancelledRunId: string | null } | null;
  interruptedRunId: string | null;
};

export type IssueUpdatedActivity = {
  hasComment: boolean;
  /** The saved fields and the parent correction. */
  fields: Record<string, unknown>;
  previous: Record<string, unknown>;
  reviewInteractionId: string | null;
  cancelledStatusRunId: string | null;
  workspaceChange: unknown;
  referenceDiff: ReferenceDiff | null;
};

function referenceDetails(diff: ReferenceDiff | null) {
  return summarizeIssueReferenceActivityDetails(
    diff && {
      addedReferencedIssues: diff.addedReferencedIssues.map(summarizeIssueRelationForActivity),
      removedReferencedIssues: diff.removedReferencedIssues.map(summarizeIssueRelationForActivity),
      currentReferencedIssues: diff.currentReferencedIssues.map(summarizeIssueRelationForActivity),
    },
  );
}

function resumeDetails({ resumeRequested, reopened, reopenFromStatus }: IssueUpdateOutcome) {
  return {
    ...(resumeRequested ? { resumeIntent: true, followUpRequested: true } : {}),
    ...(reopened ? { reopened: true, reopenedFrom: reopenFromStatus } : {}),
  };
}

function runDetails({ supersededRetry, interruptedRunId }: IssueUpdateOutcome) {
  return {
    ...(supersededRetry
      ? {
          scheduledRetrySupersededByComment: true,
          scheduledRetryRunId: supersededRetry.runId,
          ...(supersededRetry.cancelledRunId ? { cancelledScheduledRetryRunId: supersededRetry.cancelledRunId } : {}),
        }
      : {}),
    ...(interruptedRunId ? { interruptedRunId } : {}),
  };
}

function logOutcome(
  { db }: Pick<UpdateIssueRouteDeps, "db">,
  { req, issue, actor }: IssueUpdateOutcome,
  action: string,
  details: Record<string, unknown>,
) {
  return logActivity(db, {
    companyId: issue.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    responsibleUserIdOverride: authenticatedActorResponsibleUserId(req),
    action,
    entityType: "issue",
    entityId: issue.id,
    details,
  });
}

export async function logIssueUpdated(
  deps: Pick<UpdateIssueRouteDeps, "db">,
  outcome: IssueUpdateOutcome,
  activity: IssueUpdatedActivity,
) {
  const { issue } = outcome;
  const changes = issue.changes ?? {};
  await logOutcome(deps, outcome, "issue.updated", {
    ...activity.fields,
    identifier: issue.identifier,
    authorizationReason: outcome.authorizationReason,
    changes,
    ...(activity.reviewInteractionId ? { reviewInteractionId: activity.reviewInteractionId } : {}),
    ...(activity.hasComment ? { source: "comment" } : {}),
    ...resumeDetails(outcome),
    ...runDetails(outcome),
    ...(activity.cancelledStatusRunId ? { cancelledStatusRunId: activity.cancelledStatusRunId } : {}),
    ...(activity.workspaceChange ? { workspaceChange: activity.workspaceChange } : {}),
    _previous: Object.keys(changes).length > 0 ? activity.previous : undefined,
    ...referenceDetails(activity.referenceDiff),
  });
}

export async function logIssueUpdateComment(
  deps: Pick<UpdateIssueRouteDeps, "db">,
  outcome: IssueUpdateOutcome,
  comment: SavedComment,
  referenceDiff: ReferenceDiff,
) {
  const { issue } = outcome;
  const changes = issue.changes ?? {};
  await logOutcome(deps, outcome, "issue.comment_added", {
    commentId: comment.id,
    bodySnippet: comment.body.slice(0, 120),
    identifier: issue.identifier,
    issueTitle: issue.title,
    authorizationReason: outcome.authorizationReason,
    ...resumeDetails(outcome),
    ...(outcome.reopened ? { source: "comment" } : {}),
    ...runDetails(outcome),
    ...(Object.keys(changes).length > 0 ? { updated: true, changes } : {}),
    ...referenceDetails(referenceDiff),
  });
}
