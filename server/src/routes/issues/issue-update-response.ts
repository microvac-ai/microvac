import type { Request, Response } from "express";
import {
  prCiWatchService,
  pullRequestUrl,
  type parsePullRequestReference,
} from "../../services/pr-ci-watch.js";
import type { RouteActor } from "./issue-activity.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { SavedComment, UpdatedIssue } from "./issue-update-wakeup-queue.js";

type PullRequestReference = NonNullable<ReturnType<typeof parsePullRequestReference>>;

function prefersMinimalResponse(req: Request) {
  return (req.get("Prefer") ?? "")
    .split(",")
    .some((preference) => preference.trim().toLowerCase() === "return=minimal");
}

/**
 * MON-1168: the PR's CI is watched natively once the update committed;
 * the agent can end its run, the watch wakes it when the CI finishes.
 */
export async function watchPullRequestCi(
  { db }: Pick<UpdateIssueRouteDeps, "db">,
  issue: UpdatedIssue,
  actor: RouteActor,
  reference: PullRequestReference | null,
) {
  const watch = reference
    ? await prCiWatchService(db).watchPullRequest({
        companyId: issue.companyId,
        issueId: issue.id,
        reference,
        requestedByAgentId: actor.agentId,
        requestedByUserId: actor.actorType === "user" ? actor.actorId : null,
      })
    : null;
  if (!watch) return {};
  const url = pullRequestUrl({ owner: watch.owner, repo: watch.repo, number: watch.prNumber });
  return { prCiWatch: { id: watch.id, status: watch.status, pullRequestUrl: url } };
}

/** Sends the updated task, or only its changes when the client prefers a minimal answer. */
export function sendUpdatedIssue(
  req: Request,
  res: Response,
  issue: UpdatedIssue,
  comment: SavedComment | null,
  extra: Record<string, unknown>,
) {
  const changes = issue.changes ?? {};
  if (!prefersMinimalResponse(req)) {
    res.json({ ...issue, changes, comment, ...extra });
    return;
  }
  res.setHeader("Preference-Applied", "return=minimal");
  res.json({ id: issue.id, identifier: issue.identifier, updatedAt: issue.updatedAt, changes, comment, ...extra });
}
