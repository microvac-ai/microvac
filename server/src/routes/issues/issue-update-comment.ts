import { enqueueFastResponse } from "../../services/fast-responses.js";
import { issueThreadInteractionService } from "../../services/index.js";
import { authenticatedActorResponsibleUserId } from "./comment-attribution.js";
import type { Db } from "@paperclipai/db";
import { logIssueUpdateComment, type IssueUpdateOutcome } from "./issue-update-activity.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { SavedComment } from "./issue-update-wakeup-queue.js";

type CommentDeps = Pick<
  UpdateIssueRouteDeps,
  | "db"
  | "svc"
  | "issueReferencesSvc"
  | "externalObjectsSvc"
  | "sourceTrustForActorWrite"
  | "steerAutomaticGoalComment"
  | "redactIssueReferenceEdges"
  | "logExpiredRequestConfirmations"
>;
type ReferenceSummary = Awaited<ReturnType<CommentDeps["issueReferencesSvc"]["listIssueReferenceSummary"]>>;

export type IssueUpdateCommentInput = {
  /** The id from the request path. */
  id: string;
  body: string;
  clientRequestId: string | undefined;
  /** The comment that the update transaction already saved, if any. */
  saved: SavedComment | null;
  referencesBefore: ReferenceSummary | null;
};

/** Saves the comment sent with a task update, then does its follow-up work. */
export async function addIssueUpdateComment(
  deps: CommentDeps,
  outcome: IssueUpdateOutcome,
  input: IssueUpdateCommentInput,
) {
  const { issueReferencesSvc } = deps;
  const { req, issue, actor } = outcome;
  const referencesBefore =
    input.referencesBefore ?? (await issueReferencesSvc.listIssueReferenceSummary(issue.id));
  const comment = input.saved ?? (await saveComment(deps, outcome, input));
  await issueReferencesSvc.syncComment(comment.id);
  await deps.externalObjectsSvc.syncCommentSafely(comment.id);
  const goalCommentSteered = await deps.steerAutomaticGoalComment(issue, actor, comment);
  const referencesAfter = await issueReferencesSvc.listIssueReferenceSummary(issue.id);
  const referenceDiff = issueReferencesSvc.diffIssueReferenceSummary(referencesBefore, referencesAfter);
  const references = await visibleReferences(deps, req, issue.companyId, referencesAfter);
  await logIssueUpdateComment(deps, outcome, comment, referenceDiff);
  const lostReviewPathRef = await expireSupersededConfirmations(deps, outcome, comment);
  return { comment, goalCommentSteered, lostReviewPathRef, references };
}

/** The references of a task, limited to what the reader may see. */
export async function visibleReferences(
  deps: Pick<CommentDeps, "redactIssueReferenceEdges">,
  req: IssueUpdateOutcome["req"],
  companyId: string,
  summary: ReferenceSummary,
) {
  const relatedWork = await deps.redactIssueReferenceEdges(req, companyId, summary);
  return {
    relatedWork,
    referencedIssueIdentifiers: relatedWork.outbound.map((item) => item.issue.identifier ?? item.issue.id),
  };
}

async function saveComment(deps: CommentDeps, outcome: IssueUpdateOutcome, input: IssueUpdateCommentInput) {
  const { issue, actor } = outcome;
  const agentId = issue.assigneeAgentId;
  if (actor.actorType !== "user" || !agentId || ["backlog", "done", "cancelled"].includes(issue.status)) {
    return insertComment(deps, outcome, input, deps.db);
  }
  // The comment and the request for a fast answer commit together.
  return deps.db.transaction(async (transaction) => {
    const tx = transaction as unknown as Db;
    const saved = await insertComment(deps, outcome, input, tx);
    await enqueueFastResponse(tx, {
      companyId: issue.companyId,
      issueId: issue.id,
      agentId,
      responsibleUserId: actor.actorId,
      sourceCommentId: saved.id,
      sourceKey: `comment:${saved.id}`,
      acceptedAt: new Date(saved.createdAt),
    });
    return saved;
  });
}

async function insertComment(
  { svc, sourceTrustForActorWrite }: CommentDeps,
  { req, issue, actor, authorizationReason }: IssueUpdateOutcome,
  { id, body, clientRequestId }: IssueUpdateCommentInput,
  db: Db,
) {
  const isUser = actor.actorType === "user";
  return svc.addComment(
    id,
    body,
    {
      agentId: actor.agentId ?? undefined,
      userId: isUser ? actor.actorId : undefined,
      runId: actor.runId,
      onBehalfOfUserId: authenticatedActorResponsibleUserId(req),
    },
    {
      authorizationReason,
      clientRequestId: isUser ? clientRequestId : undefined,
      mirrorToSlack: isUser,
      sourceTrust: await sourceTrustForActorWrite(issue, actor),
    },
    db,
  );
}

/** Returns the reference of the review path that this comment closed, if the review is now stuck. */
async function expireSupersededConfirmations(
  deps: CommentDeps,
  { issue, actor }: IssueUpdateOutcome,
  comment: SavedComment,
): Promise<string | null> {
  const interactions = await issueThreadInteractionService(deps.db).expireRequestConfirmationsSupersededByComment(
    issue,
    comment,
    { agentId: actor.agentId, userId: actor.actorType === "user" ? actor.actorId : null },
  );
  await deps.logExpiredRequestConfirmations({ issue, interactions, actor, source: "issue.comment" });
  if (issue.status !== "in_review" || interactions.length === 0) return null;
  const attention = await deps.svc.listReviewAttention(issue.companyId, [issue]).then((map) => map.get(issue.id));
  if (attention?.state !== "stalled") return null;
  const ids = interactions.map((interaction) => interaction.id).sort();
  return ids.length === 1 ? ids[0]! : `interactions:${ids.join(",")}`;
}
