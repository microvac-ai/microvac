import { issueExecutionDecisions, type Db } from "@paperclipai/db";
import { sql } from "drizzle-orm";
import type { Request } from "express";
import { HttpError } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { assertAgentInteraction } from "../../services/agent-interaction-policy.js";
import { enqueueFastResponse } from "../../services/fast-responses.js";
import { logActivity, type ActivityPublication } from "../../services/index.js";
import type { applyIssueExecutionPolicyTransition } from "../../services/issue-execution-policy.js";
import { assertIssueReviewVerdictActorAllowed } from "../../services/issue-review-policy.js";
import type { IssuePostCommitAction } from "../../services/issues.js";
import { authenticatedActorResponsibleUserId } from "./comment-attribution.js";
import type { CommentIssue } from "./comment-route-deps.js";
import type { RouteActor } from "./issue-activity.js";
import type { UpdateIssueRouteDeps } from "./issue-update-deps.js";
import type { SavedComment, UpdatedIssue } from "./issue-update-wakeup-queue.js";

type SaveDeps = Pick<UpdateIssueRouteDeps, "db" | "svc" | "assertMcpTaskParticipation" | "sourceTrustForActorWrite">;
type IssueService = UpdateIssueRouteDeps["svc"];
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Decision = NonNullable<ReturnType<typeof applyIssueExecutionPolicyTransition>["decision"]>;
type SourceTrust = Awaited<ReturnType<SaveDeps["sourceTrustForActorWrite"]>>;

export type SaveIssueUpdateInput = {
  /** The id from the request path. */
  id: string;
  req: Request;
  existing: CommentIssue;
  actor: RouteActor;
  authorizationReason: string | null | undefined;
  data: Parameters<IssueService["update"]>[1];
  nextStatus: unknown;
  comment: {
    body: string;
    clientRequestId: string | undefined;
    attachmentIds: string[] | undefined;
    /** The adapter settings and the comment must commit together. */
    withAdapterOverrides: boolean;
  } | null;
  decision: (Decision & { id: string }) | null;
  relayStop: boolean;
  /** Set when the change can decide a review, so the locked task is checked again. */
  reviewGuard: {
    fromMcp: boolean;
    requestedPolicy: CommentIssue["reviewPolicy"] | undefined;
    decidesReview: boolean;
  } | null;
  /** Set when the activity must commit with the task: its details that do not come from the saved task. */
  reviewActivity: Record<string, unknown> | null;
  /** The assignee as requested, for the log of a refused update. */
  requestedAssignee: { assigneeAgentId: unknown; assigneeUserId: unknown };
};

/** What the save produced, for the work that must wait for the commit. */
type SaveEffects = {
  comment: SavedComment | null;
  stopRelay: Awaited<ReturnType<IssueService["addStopRelayCommentIfNeeded"]>>;
  publications: ActivityPublication[];
  actions: IssuePostCommitAction[];
};

/** Saves the task, and everything that must commit or roll back with it. */
export async function saveIssueUpdate(
  deps: SaveDeps,
  input: SaveIssueUpdateInput,
): Promise<SaveEffects & { issue: UpdatedIssue | null }> {
  const effects: SaveEffects = { comment: null, stopRelay: null, publications: [], actions: [] };
  const sourceTrust = commentCommitsWithTask(input)
    ? await deps.sourceTrustForActorWrite(input.existing, input.actor)
    : undefined;
  try {
    const issue = needsTransaction(input)
      ? await deps.db.transaction((tx) => saveInTransaction(deps, input, effects, sourceTrust, tx))
      : await updateOutsideTransaction(deps, input, effects);
    return { ...effects, issue };
  } catch (err) {
    if (err instanceof HttpError && err.status === 422) logRefusedUpdate(input, err);
    throw err;
  }
}

function isAgentComment({ comment, actor }: SaveIssueUpdateInput) {
  return comment !== null && actor.actorType === "agent";
}

function commentCommitsWithTask(input: SaveIssueUpdateInput) {
  const { comment } = input;
  return Boolean(comment?.attachmentIds?.length) || Boolean(comment?.withAdapterOverrides) || isAgentComment(input);
}

function needsTransaction(input: SaveIssueUpdateInput) {
  const { decision, relayStop, reviewActivity, reviewGuard } = input;
  return commentCommitsWithTask(input) || relayStop || Boolean(decision ?? reviewActivity ?? reviewGuard);
}

async function saveInTransaction(
  deps: SaveDeps,
  input: SaveIssueUpdateInput,
  effects: SaveEffects,
  sourceTrust: SourceTrust | undefined,
  tx: Transaction,
): Promise<UpdatedIssue | null> {
  if (isAgentComment(input)) await lockForAgentComment(input, tx);
  if (input.reviewGuard && !(await lockedTaskAllowsUpdate(deps, input, input.reviewGuard, tx))) return null;
  const updated = await updateInTransaction(deps, input, effects, tx);
  if (!updated) return null;
  if (commentCommitsWithTask(input)) {
    // Adapter settings, reassignment, comment and upload binding commit together.
    // A failed comment or invalid receipt rolls back the issue update.
    effects.comment = await saveCommentWithTask(deps, input, updated, sourceTrust, tx);
  }
  if (input.decision) await saveDecision(input, input.decision, updated, tx);
  if (input.relayStop) effects.stopRelay = await deps.svc.addStopRelayCommentIfNeeded(updated, tx);
  if (input.reviewActivity) await logReviewTransition(input, input.reviewActivity, updated, effects, tx);
  return updated;
}

async function lockForAgentComment({ id, existing, actor, comment }: SaveIssueUpdateInput, tx: Transaction) {
  if (existing.conversationAgentId && existing.conversationAgentId !== actor.agentId) {
    // Acquire the company privacy-tree lock before assertAgentInteraction
    // locks the destination conversation row so concurrent peer PATCH and
    // POST comment requests follow the same global lock order.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`issue-privacy-tree:${existing.companyId}`}, 0))`,
    );
  }
  await assertAgentInteraction(tx, {
    companyId: existing.companyId,
    actorAgentId: actor.agentId,
    operation: "comment",
    issueId: id,
    texts: [comment!.body],
    lock: true,
  });
}

/** Checks the review rules again on the locked task. Returns false when the task is gone. */
async function lockedTaskAllowsUpdate(
  { svc, assertMcpTaskParticipation }: SaveDeps,
  { id, actor }: SaveIssueUpdateInput,
  { fromMcp, requestedPolicy, decidesReview }: NonNullable<SaveIssueUpdateInput["reviewGuard"]>,
  tx: Transaction,
) {
  const locked = await svc.getByIdForUpdate(id, tx);
  if (!locked) return false;
  if (fromMcp) await assertMcpTaskParticipation(tx, locked);
  const changesPolicy = requestedPolicy !== undefined && requestedPolicy !== locked.reviewPolicy;
  const givesVerdict = locked.status === "in_review" && decidesReview;
  if ((givesVerdict || changesPolicy) && locked.reviewPolicy != null && locked.reviewPolicy !== "anyone") {
    await assertIssueReviewVerdictActorAllowed(tx as unknown as Db, {
      issue: locked,
      actor: { type: actor.actorType, id: actor.actorId },
      reviewPolicy: locked.reviewPolicy,
    });
  }
  return true;
}

function publishesCompletion({ actor, existing, nextStatus }: SaveIssueUpdateInput) {
  return actor.actorType === "user" && existing.status !== "done" && nextStatus === "done";
}

function updateInTransaction({ svc }: SaveDeps, input: SaveIssueUpdateInput, effects: SaveEffects, tx: Transaction) {
  const { id, data, nextStatus } = input;
  if (publishesCompletion(input)) return svc.update(id, data, tx, effects.publications, effects.actions);
  return nextStatus === "done" || nextStatus === "cancelled"
    ? svc.update(id, data, tx, undefined, effects.actions)
    : svc.update(id, data, tx);
}

function updateOutsideTransaction({ db, svc }: SaveDeps, input: SaveIssueUpdateInput, effects: SaveEffects) {
  const { id, data } = input;
  return publishesCompletion(input) ? svc.update(id, data, db, effects.publications) : svc.update(id, data);
}

async function saveCommentWithTask(
  { svc }: SaveDeps,
  { id, req, actor, comment, authorizationReason }: SaveIssueUpdateInput,
  updated: UpdatedIssue,
  sourceTrust: SourceTrust | undefined,
  tx: Transaction,
) {
  const isUser = actor.actorType === "user";
  const saved = await svc.addComment(
    id,
    comment!.body,
    {
      agentId: actor.agentId ?? undefined,
      userId: isUser ? actor.actorId : undefined,
      runId: actor.runId,
      onBehalfOfUserId: authenticatedActorResponsibleUserId(req),
    },
    {
      attachmentIds: comment!.attachmentIds,
      clientRequestId: isUser ? comment!.clientRequestId : undefined,
      mirrorToSlack: isUser,
      authorizationReason,
      sourceTrust,
    },
    tx,
  );
  const agentId = updated.assigneeAgentId;
  if (isUser && agentId && !["backlog", "done", "cancelled"].includes(updated.status)) {
    await enqueueFastResponse(tx as unknown as Db, {
      companyId: updated.companyId,
      issueId: updated.id,
      agentId,
      responsibleUserId: actor.actorId,
      sourceCommentId: saved.id,
      sourceKey: `comment:${saved.id}`,
      acceptedAt: new Date(saved.createdAt),
    });
  }
  return saved;
}

async function saveDecision(
  { actor }: SaveIssueUpdateInput,
  decision: Decision & { id: string },
  updated: UpdatedIssue,
  tx: Transaction,
) {
  await tx.insert(issueExecutionDecisions).values({
    id: decision.id,
    companyId: updated.companyId,
    issueId: updated.id,
    stageId: decision.stageId,
    stageType: decision.stageType,
    actorAgentId: actor.agentId ?? null,
    actorUserId: actor.actorType === "user" ? actor.actorId : null,
    outcome: decision.outcome,
    body: decision.body,
    createdByRunId: actor.runId ?? null,
  });
}

async function logReviewTransition(
  { req, actor, authorizationReason }: SaveIssueUpdateInput,
  details: Record<string, unknown>,
  updated: UpdatedIssue,
  effects: SaveEffects,
  tx: Transaction,
) {
  const changes = updated.changes ?? {};
  const previous = Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change.from]));
  await logActivity(
    tx as unknown as Db,
    {
      companyId: updated.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId,
      responsibleUserIdOverride: authenticatedActorResponsibleUserId(req),
      action: "issue.updated",
      entityType: "issue",
      entityId: updated.id,
      details: {
        ...details,
        identifier: updated.identifier,
        authorizationReason,
        changes,
        _previous: Object.keys(changes).length > 0 ? previous : undefined,
      },
    },
    effects.publications,
  );
}

function logRefusedUpdate({ id, existing, requestedAssignee }: SaveIssueUpdateInput, err: HttpError) {
  const orOmitted = (value: unknown) => (value === undefined ? "__omitted__" : value);
  logger.warn(
    {
      issueId: id,
      companyId: existing.companyId,
      assigneePatch: {
        assigneeAgentId: orOmitted(requestedAssignee.assigneeAgentId),
        assigneeUserId: orOmitted(requestedAssignee.assigneeUserId),
      },
      currentAssignee: { assigneeAgentId: existing.assigneeAgentId, assigneeUserId: existing.assigneeUserId },
      error: err.message,
      details: err.details,
    },
    "issue update rejected with 422",
  );
}
