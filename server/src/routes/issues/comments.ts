import type { Router } from "express";
import { notifyDeferredExecutionWork } from "../../services/deferred-execution-notifications.js";
import {
  deferredWakeJoinsFirstTurn,
  firstTurnTakesAllQueuedComments,
  runAcceptsFirstTurnQueuedInput,
} from "../../services/native-runtime/first-turn-queued-input.js";
import { heldConversationComments } from "../../services/agent-conversations.js";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { withAntigravitySwarmMarkers } from "../../services/antigravity-swarm.js";
import { agentWakeupRequests } from "@paperclipai/db";
import { type IssueComment } from "@paperclipai/shared";
import { validate } from "../../middleware/validate.js";
import { type ActivityPublication, logActivity, publishActivity } from "../../services/index.js";
import { emitAgentTaskRunById } from "../../services/agent-task-run-telemetry.js";
import {
  requireQueuedCommentMutationTarget,
  QueuedCommentMutationError,
  QueuedCommentMutationForbiddenError,
  type QueuedCommentIssueContext,
} from "../../modules/wake-queue/index.js";
import { conflict, forbidden, notFound } from "../../errors.js";
import { assertBoard, getAccessibleResource, getActorInfo } from "../authz.js";
import { authorizationDeniedDetails } from "../../services/authorization.js";
import { NativeSessionSteeringError } from "../../services/native-runtime/native-session-executor.js";
import {
  buildQueuedCommentQueueSnapshot,
  queuedCommentIdsFromWakePayload,
} from "../../services/issue-queued-comment-queue.js";
import { readObject } from "./json-values.js";
import type { IssueCommentRouteDeps } from "./comment-route-deps.js";

const MAX_ISSUE_COMMENT_LIMIT = 500;
function queuedCommentDiscardDenial(issue: { identifier?: string | null }, comment: { authorAgentId: string | null }) {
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

const queuedCommentMutationTargetSchema = z.object({
  queueId: z.string().min(1),
  revision: z.string().min(1),
});
const queuedCommentSteeringTargetSchema =
  queuedCommentMutationTargetSchema.extend({
    targetRunId: z.string().min(1),
  });
const queuedCommentInterruptTargetSchema = queuedCommentMutationTargetSchema.extend({
  targetRunId: z.string().min(1).nullable(),
});
const editQueuedCommentSchema = queuedCommentMutationTargetSchema.extend({
  body: z
    .string()
    .min(1)
    .max(200_000)
    .refine(
      (value) => value.trim().length > 0,
      "Queued message cannot be empty",
    ),
});
const reorderQueuedCommentsSchema = queuedCommentMutationTargetSchema.extend({
  orderedCommentIds: z.array(z.string().min(1)).max(MAX_ISSUE_COMMENT_LIMIT),
});

export function registerIssueCommentRoutes(router: Router, deps: IssueCommentRouteDeps) {
  const {
    db,
    svc,
    heartbeat,
    runRedactions,
    documentAnnotationsSvc,
    decisionTrainingSvc,
    issueReferencesSvc,
    externalObjectsSvc,
    queuedCommentQueue,
    getIssueById,
    decideIssueAccess,
    assertIssueReadAllowed,
    assertAgentIssueMutationAllowed,
    resolveActiveIssueRun,
    operatorInterruptCancelOptions,
    readRecentComments,
  } = deps;

  function toValidTimestamp(value: Date | string | null | undefined) {
    if (!value) return null;
    const timestamp =
      value instanceof Date ? value.getTime() : new Date(value).getTime();
    return Number.isFinite(timestamp) ? timestamp : null;
  }

  function isQueuedIssueCommentForActiveRun(params: {
    comment: {
      authorAgentId?: string | null;
      createdAt?: Date | string | null;
    };
    activeRun: {
      agentId?: string | null;
      startedAt?: Date | string | null;
      createdAt?: Date | string | null;
    };
  }) {
    const activeRunStartedAtMs =
      toValidTimestamp(params.activeRun.startedAt) ??
      toValidTimestamp(params.activeRun.createdAt);
    const commentCreatedAtMs = toValidTimestamp(params.comment.createdAt);

    if (activeRunStartedAtMs === null || commentCreatedAtMs === null)
      return false;
    if (
      params.comment.authorAgentId &&
      params.comment.authorAgentId === params.activeRun.agentId
    )
      return false;
    return commentCreatedAtMs >= activeRunStartedAtMs;
  }

  router.get("/issues/:id/recent-comments", async (req, res) => {
    const issue = await getAccessibleResource(req, res, getIssueById(req, req.params.id as string), "Issue not found");
    if (!issue || !(await assertIssueReadAllowed(req, res, issue))) return;
    res.json(await readRecentComments(issue));
  });

  router.get("/issues/:id/comments", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      getIssueById(req, id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertIssueReadAllowed(req, res, issue))) return;
    const afterCommentId =
      typeof req.query.after === "string" && req.query.after.trim().length > 0
        ? req.query.after.trim()
        : typeof req.query.afterCommentId === "string" &&
            req.query.afterCommentId.trim().length > 0
          ? req.query.afterCommentId.trim()
          : null;
    const order =
      typeof req.query.order === "string" &&
      req.query.order.trim().toLowerCase() === "asc"
        ? "asc"
        : "desc";
    const limitRaw =
      typeof req.query.limit === "string" && req.query.limit.trim().length > 0
        ? Number(req.query.limit)
        : null;
    const limit =
      limitRaw && Number.isFinite(limitRaw) && limitRaw > 0
        ? Math.min(Math.floor(limitRaw), MAX_ISSUE_COMMENT_LIMIT)
        : null;
    const comments = await svc.listComments(issue.id, {
      companyId: issue.companyId,
      afterCommentId,
      order,
      limit,
    });
    res.json(
      await runRedactions.redactForIssue(issue.companyId, issue.id,
        await withAntigravitySwarmMarkers(db, issue.companyId, issue.id, comments)),
    );
  });

  /** Maps a wake-queue queued-comment mutation error onto the same HTTP error the route threw before this mutation moved into the module. */
  function throwForQueuedCommentMutationError(error: unknown): never {
    if (error instanceof QueuedCommentMutationError) {
      if (error.code === "queued_comment_issue_not_found") throw notFound(error.message);
      throw conflict(error.message, { code: error.code });
    }
    if (error instanceof QueuedCommentMutationForbiddenError) {
      throw forbidden(error.message);
    }
    if (error instanceof NativeSessionSteeringError) {
      throw conflict(error.message, { code: error.code, retryable: true });
    }
    throw error;
  }

  /** Builds the four-field issue context every queued-comment queue mutation call site passes, from the route's already-loaded issue. */
  function buildQueuedCommentIssueContext(issue: {
    id: string;
    companyId: string;
    assigneeAgentId: string | null;
    executionRunId: string | null | undefined;
  }): QueuedCommentIssueContext {
    return {
      id: issue.id,
      companyId: issue.companyId,
      assigneeAgentId: issue.assigneeAgentId,
      executionRunId: issue.executionRunId ?? null,
    };
  }

  /** Runs a queued-comment queue mutation and maps its error onto the route's HTTP error, so each call site is a `const`. */
  async function runQueuedCommentMutation<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throwForQueuedCommentMutationError(error);
    }
  }

  router.get("/issues/:id/queued-comments", async (req, res) => {
    const id = req.params.id as string;
    const issue = await getAccessibleResource(
      req,
      res,
      getIssueById(req, id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertIssueReadAllowed(req, res, issue))) return;
    const actor = getActorInfo(req);
    let queue = await queuedCommentQueue.readBoardQueue({
      executor: db,
      issue,
      activeRun: await resolveActiveIssueRun(issue, { queueStateOnly: true }),
      actor,
    });
    // A chat message held by the agent's daily limit has no wake receipt yet:
    // show it as saved and waiting, with the reason, instead of as sent.
    const held = await heldConversationComments(db, issue);
    if (held && (queue.state !== null || queue.entries.length > 0)) {
      // Earlier queued work keeps its controls; held messages join it read-only.
      const queuedIds = new Set(queue.entries.map(entry => entry.comment.id));
      const extra = held.comments.filter(comment => !queuedIds.has(comment.id));
      const snapshot = buildQueuedCommentQueueSnapshot({
        issueId: issue.id, queueId: null, state: "deferred", activeRunId: null,
        protocol: queue.protocol, steeringDisposition: "unsupported", comments: extra,
        actorType: actor.actorType, actorId: actor.actorId,
      });
      queue = { ...queue, executionWait: queue.executionWait ?? { reason: held.hold.reason, message: held.hold.message },
        entries: [...queue.entries, ...snapshot.entries.map((entry, index) => ({
          ...entry, position: queue.entries.length + index, canEdit: false, canDiscard: false }))] };
    } else if (held) {
      const snapshot = buildQueuedCommentQueueSnapshot({
        issueId: issue.id, queueId: null, state: "deferred", activeRunId: null,
        protocol: queue.protocol, steeringDisposition: "unsupported", comments: held.comments,
        executionWait: { reason: held.hold.reason, message: held.hold.message },
        actorType: actor.actorType, actorId: actor.actorId,
      });
      // The outbox owns delivery; there is no queue to edit, send or discard.
      queue = { ...snapshot, entries: snapshot.entries.map(entry => ({ ...entry, canEdit: false, canDiscard: false })) };
    }
    res.json(
      await runRedactions.redactForIssue(issue.companyId, issue.id, queue),
    );
  });

  router.patch(
    "/issues/:id/queued-comments/:commentId",
    validate(editQueuedCommentSchema),
    async (req, res) => {
      assertBoard(req);
      if (!req.actor.userId) throw forbidden("Board user context required");
      const id = req.params.id as string;
      const commentId = req.params.commentId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      const actor = getActorInfo(req);
      const { queue, activityPublication } = await runQueuedCommentMutation(() =>
        queuedCommentQueue.editQueuedComment({
          issue: buildQueuedCommentIssueContext(issue),
          actor,
          commentId,
          queueId: req.body.queueId,
          revision: req.body.revision,
          body: req.body.body,
          now: new Date(),
        }),
      );
      publishActivity(activityPublication as ActivityPublication);
      res.json(await runRedactions.redactForIssue(issue.companyId, issue.id, queue));
    },
  );

  router.put(
    "/issues/:id/queued-comments/order",
    validate(reorderQueuedCommentsSchema),
    async (req, res) => {
      assertBoard(req);
      if (!req.actor.userId) throw forbidden("Board user context required");
      const id = req.params.id as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      const actor = getActorInfo(req);
      const { queue, activityPublication } = await runQueuedCommentMutation(() =>
        queuedCommentQueue.reorderQueuedComments({
          issue: buildQueuedCommentIssueContext(issue),
          actor,
          queueId: req.body.queueId,
          revision: req.body.revision,
          orderedCommentIds: req.body.orderedCommentIds as string[],
          now: new Date(),
        }),
      );
      publishActivity(activityPublication as ActivityPublication);
      res.json(await runRedactions.redactForIssue(issue.companyId, issue.id, queue));
    },
  );

  router.post(
    "/issues/:id/queued-comments/interrupt",
    validate(queuedCommentInterruptTargetSchema),
    async (req, res) => {
      assertBoard(req);
      if (!req.actor.userId) throw forbidden("Board user context required");
      const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
      if (!issue) return;
      const decision = await decideIssueAccess(req, issue, "issue:comment");
      if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
      if (issue.conversationAgentId) {
        if (req.actor.userId !== issue.conversationUserId) {
          throw forbidden("Only the conversation owner can interrupt a chat to send queued messages");
        }
      }
      const actor = getActorInfo(req);
      const interruptPlan = await runQueuedCommentMutation(() => db.transaction(async (tx): Promise<{ firstTurnRunId: string } | { runToInterrupt: string | null }> => {
        const locked = await queuedCommentQueue.lockBoardQueue({
          tx, issue, actor, queueId: req.body.queueId, targetRunId: req.body.targetRunId ?? undefined,
          allowStoppedTarget: true,
        });
        requireQueuedCommentMutationTarget(locked.queue, req.body.queueId, req.body.revision);
        // Explicit Interrupt is also the fallback when a native turn cannot
        // accept steering. Cancellation and ordinary admission still own Stop
        // confirmation, cleanup, and delivery; this click only records intent.
        if (locked.state !== "deferred" ||
            !locked.queue.entries.length ||
            (locked.activeRun && locked.activeRun.agentId !== locked.wake.agentId)) {
          throw conflict("This queue does not support interruption");
        }
        if (locked.activeRun?.status === "running" && locked.activeRun.id !== req.body.targetRunId) {
          throw conflict("The queued message targets a stale run", { code: "queued_comment_stale_target" });
        }
        // A run that has not started its first provider turn takes these
        // messages into that turn. Stopping it would only discard its setup.
        if (locked.activeRun && !issue.conversationAgentId && issue.executionRunId === locked.activeRun.id &&
            deferredWakeJoinsFirstTurn(locked.wake, locked.activeRun) &&
            await firstTurnTakesAllQueuedComments(tx, { companyId: issue.companyId, issueId: issue.id,
              responsibleUserId: locked.activeRun.responsibleUserId,
              commentIds: queuedCommentIdsFromWakePayload(locked.wake.payload) }) &&
            await runAcceptsFirstTurnQueuedInput(tx, locked.activeRun)) {
          return { firstTurnRunId: locked.activeRun.id };
        }
        // The click is durable fresh user intent, including when the message
        // predates a failed run's stop. Keep its content and original attribution.
        await notifyDeferredExecutionWork(tx, { companyId: issue.companyId, requestId: locked.wake.id });
        await tx.update(agentWakeupRequests).set({
          payload: { ...readObject(locked.wake.payload), queuedCommentInterrupt: {
            actorId: actor.actorId, requestedAt: new Date().toISOString(),
            ...(locked.queue.protocol === "paperclip_runner_v1" && locked.activeRun?.status === "running"
              ? { targetRunId: locked.activeRun.id } : {}),
          } },
          updatedAt: new Date(),
        }).where(eq(agentWakeupRequests.id, locked.wake.id));
        return { runToInterrupt: locked.activeRun?.status === "running" ? locked.activeRun.id : null };
      }));
      const firstTurnRunId = "firstTurnRunId" in interruptPlan ? interruptPlan.firstTurnRunId : null;
      const runToInterrupt = "runToInterrupt" in interruptPlan ? interruptPlan.runToInterrupt : null;
      // Never hold the issue lock while joining the adapter. Queue edits and
      // discards stay authoritative until the dispatcher claims the successor.
      const options = operatorInterruptCancelOptions({ issueId: issue.id, actor });
      if (runToInterrupt) await heartbeat.cancelRun(runToInterrupt, "Interrupted to send queued messages", {
        ...options,
        suppressImmediateRecovery: true,
        resultJson: { ...options.resultJson, queuedCommentInterruptQueueId: req.body.queueId },
      });
      if (!firstTurnRunId) await heartbeat.resumeQueuedCommentInterrupt(issue.companyId, req.body.queueId, { retryCleanup: true });
      await logActivity(db, {
        companyId: issue.companyId, actorType: actor.actorType, actorId: actor.actorId,
        agentId: actor.agentId, runId: actor.runId, agentApiKeyId: actor.agentApiKeyId,
        action: "issue.queued_comments_interrupted", entityType: "issue", entityId: issue.id,
        details: { queueId: req.body.queueId, targetRunId: req.body.targetRunId,
          ...(firstTurnRunId ? { deliveredWithFirstTurnOfRunId: firstTurnRunId } : {}) },
      });
      const currentIssue = await svc.getById(issue.id);
      const queue = await queuedCommentQueue.readBoardQueue({
        executor: db, issue: currentIssue ?? issue,
        activeRun: await resolveActiveIssueRun(currentIssue ?? issue), actor,
      });
      if (firstTurnRunId && queue.state === "deferred" && queue.entries.length > 0) {
        queue.executionWait = { reason: "first_turn_pending",
          message: "The agent is still starting. These messages will be included in its first turn." };
      }
      res.json(await runRedactions.redactForIssue(issue.companyId, issue.id, queue));
    },
  );

  router.post(
    "/issues/:id/queued-comments/:commentId/steer",
    validate(queuedCommentSteeringTargetSchema),
    async (req, res) => {
      assertBoard(req);
      if (!req.actor.userId) throw forbidden("Board user context required");
      const id = req.params.id as string;
      const commentId = req.params.commentId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      if (issue.conversationAgentId) throw conflict("Conversation messages are processed in order at turn boundaries");
      const decision = await decideIssueAccess(req, issue, "issue:comment");
      if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
      const actor = getActorInfo(req);
      const { queue, turnId, duplicate } = await runQueuedCommentMutation(() =>
        queuedCommentQueue.steerQueuedComment({
          issue, actor, commentId, queueId: req.body.queueId, revision: req.body.revision, targetRunId: req.body.targetRunId,
        }),
      );
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.queued_comment_steered",
        entityType: "issue",
        entityId: issue.id,
        details: {
          commentId,
          targetRunId: req.body.targetRunId,
          turnId,
          duplicate,
        },
      });
      res.json(
        await runRedactions.redactForIssue(issue.companyId, issue.id, queue),
      );
    },
  );

  router.delete(
    "/issues/:id/queued-comments/:commentId",
    validate(queuedCommentMutationTargetSchema),
    async (req, res) => {
      if (req.actor.type === "agent") {
        // Agents never use this board route. Check visibility first so a denial
        // never confirms a task the agent cannot read.
        const issue = await getAccessibleResource(req, res, svc.getById(req.params.id as string), "Issue not found");
        if (!issue) return;
        if (!(await assertIssueReadAllowed(req, res, issue))) return;
        const comment = await svc.getComment(req.params.commentId as string);
        if (!comment || comment.issueId !== issue.id) {
          res.status(404).json({ error: "Comment not found" });
          return;
        }
        if (comment.authorAgentId && comment.authorAgentId === req.actor.agentId) {
          throw forbidden(
            "Agents discard their own queued comments with "
              + `DELETE /api/issues/${issue.id}/comments/${comment.id}?mode=cancel, not this board route.`,
          );
        }
        throw forbidden(queuedCommentDiscardDenial(issue, comment));
      }
      assertBoard(req);
      if (!req.actor.userId) throw forbidden("Board user context required");
      const id = req.params.id as string;
      const commentId = req.params.commentId as string;
      const issue = await getAccessibleResource(
        req,
        res,
        svc.getById(id),
        "Issue not found",
      );
      if (!issue) return;
      if (!(await assertIssueReadAllowed(req, res, issue))) return;
      const actor = getActorInfo(req);
      const result = await runQueuedCommentMutation(() =>
        queuedCommentQueue.discardQueuedComment({
          issue: buildQueuedCommentIssueContext(issue),
          actor,
          commentId,
          queueId: req.body.queueId,
          revision: req.body.revision,
          now: new Date(),
          logActivity: true,
        }),
      );
      publishActivity(result.activityPublication as ActivityPublication);
      // Telemetry is best-effort background work; it must not delay the
      // response with a slow lookup, so fire it and do not await it.
      if (result.cancelledRun) {
        void emitAgentTaskRunById(db, { runId: result.cancelledRun.id, companyId: issue.companyId });
      }
      res.json(await runRedactions.redactForIssue(issue.companyId, issue.id, result.queue));
    },
  );

  router.get("/issues/:id/comments/:commentId", async (req, res) => {
    const id = req.params.id as string;
    const commentId = req.params.commentId as string;
    const issue = await getAccessibleResource(
      req,
      res,
      getIssueById(req, id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertIssueReadAllowed(req, res, issue))) return;
    const comment = await svc.getComment(commentId);
    if (!comment || comment.issueId !== id) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }
    const [marked] = await withAntigravitySwarmMarkers(db, issue.companyId, issue.id, [comment]);
    res.json(
      await runRedactions.redactForIssue(issue.companyId, issue.id, marked),
    );
  });

  router.delete("/issues/:id/comments/:commentId", async (req, res) => {
    const id = req.params.id as string;
    const commentId = req.params.commentId as string;
    const issue = await getAccessibleResource(
      req,
      res,
      svc.getById(id),
      "Issue not found",
    );
    if (!issue) return;
    if (!(await assertAgentIssueMutationAllowed(req, res, issue))) return;

    const comment = await svc.getComment(commentId);
    if (!comment || comment.issueId !== id) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }

    const actor = getActorInfo(req);
    const actorOwnsComment =
      actor.actorType === "agent"
        ? comment.authorAgentId === actor.agentId
        : comment.authorUserId === actor.actorId;
    const deleteMode = req.query.mode === "cancel" ? "cancel" : "delete";

    const authoritativeQueueWake = issue.assigneeAgentId
      ? await db
          .select()
          .from(agentWakeupRequests)
          .where(
            and(
              eq(agentWakeupRequests.companyId, issue.companyId),
              eq(agentWakeupRequests.agentId, issue.assigneeAgentId),
              inArray(agentWakeupRequests.status, [
                "deferred_issue_execution",
                "queued",
                "claimed",
                "succeeded",
                "failed",
              ]),
            ),
          )
          .orderBy(desc(agentWakeupRequests.requestedAt))
          .then(
            (rows) =>
              rows.find(
                (wake) =>
                  readObject(wake.payload).issueId === issue.id &&
                  queuedCommentIdsFromWakePayload(wake.payload).includes(
                    commentId,
                  ),
              ) ?? null,
          )
      : null;
    const activeRun = await resolveActiveIssueRun(issue);
    const pendingQueueWake =
      authoritativeQueueWake &&
      ["deferred_issue_execution", "queued"].includes(
        authoritativeQueueWake.status,
      )
        ? authoritativeQueueWake
        : null;
    const isLegacyQueuedComment = activeRun
      ? isQueuedIssueCommentForActiveRun({ comment, activeRun })
      : false;
    if (deleteMode === "cancel" || pendingQueueWake || isLegacyQueuedComment) {
      if (!actorOwnsComment) {
        if (!(await assertIssueReadAllowed(req, res, issue))) return;
        res.status(403).json({
          error: queuedCommentDiscardDenial(issue, comment),
        });
        return;
      }

      const queueWakeForCancellation = deleteMode === "cancel"
        ? authoritativeQueueWake
        : pendingQueueWake;
      let removed: IssueComment | null;
      if (queueWakeForCancellation) {
        removed = (
          await runQueuedCommentMutation(() =>
            queuedCommentQueue.discardQueuedComment({
              issue: buildQueuedCommentIssueContext(issue),
              actor,
              commentId,
              queueId: queueWakeForCancellation.id,
              now: new Date(),
            }),
          )
        ).deleted;
      } else {
        removed = activeRun && isLegacyQueuedComment ? await svc.removeComment(commentId) : null;
      }
      if (!removed) {
        res.status(409).json({
          error: activeRun
            ? "Only queued comments can be canceled"
            : "Queued comment can no longer be canceled",
        });
        return;
      }
      await logActivity(db, {
        companyId: issue.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "issue.comment_cancelled",
        entityType: "issue",
        entityId: issue.id,
        details: {
          commentId: removed.id,
          bodySnippet: removed.body.slice(0, 120),
          identifier: issue.identifier,
          issueTitle: issue.title,
          source: "queue_cancel",
          queueId: queueWakeForCancellation?.id ?? null,
          queueTargetRunId:
            activeRun?.id ?? queueWakeForCancellation?.runId ?? null,
        },
      });

      res.json(removed);
      return;
    }

    if (!actorOwnsComment) {
      res
        .status(403)
        .json({ error: "Only the comment author can delete comments" });
      return;
    }

    if (comment.deletedAt) {
      res.json(comment);
      return;
    }

    let annotationCleanup = {
      deletedCommentIds: [] as string[],
      resolvedThreadIds: [] as string[],
    };
    const deleted = await svc.tombstoneComment(
      commentId,
      {
        actorType: actor.actorType,
        agentId: actor.agentId,
        userId: actor.actorType === "user" ? actor.actorId : null,
        runId: actor.runId,
      },
      {
        afterTombstone: async (deletedComment, tx) => {
          await issueReferencesSvc.syncComment(deletedComment.id, tx);
          await externalObjectsSvc.syncCommentSafely(deletedComment.id, tx);
          annotationCleanup =
            await documentAnnotationsSvc.cleanupForIssueCommentDeletion(
              issue.id,
              deletedComment.id,
              {
                actorType: actor.actorType,
                actorId: actor.actorId,
                agentId: actor.agentId,
                userId: actor.actorType === "user" ? actor.actorId : null,
                runId: actor.runId,
              },
              tx,
            );
          await Promise.all(
            annotationCleanup.deletedCommentIds.map((annotationCommentId) =>
              Promise.all([
                issueReferencesSvc.deleteCommentSource(annotationCommentId, tx),
                externalObjectsSvc.syncCommentSafely(annotationCommentId, tx),
              ]),
            ),
          );
          await decisionTrainingSvc.scrubDeletedComments(
            {
              companyId: issue.companyId,
              issueId: issue.id,
              commentIds: [
                deletedComment.id,
                ...annotationCleanup.deletedCommentIds,
              ],
              deletedAt: deletedComment.deletedAt ?? new Date(),
            },
            tx,
          );
        },
      },
    );
    if (!deleted) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }

    await logActivity(db, {
      companyId: issue.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      agentApiKeyId: actor.agentApiKeyId,
      action: "issue.comment_deleted",
      entityType: "issue",
      entityId: issue.id,
      details: {
        commentId: deleted.id,
        identifier: issue.identifier,
        issueTitle: issue.title,
        source: "author_delete",
        deletedByType: actor.actorType,
        deletedByAgentId: actor.actorType === "agent" ? actor.agentId : null,
        deletedByUserId: actor.actorType === "user" ? actor.actorId : null,
        deletedByRunId: actor.runId,
        deletedAt: deleted.deletedAt,
        deletedAnnotationCommentIds: annotationCleanup.deletedCommentIds,
        resolvedAnnotationThreadIds: annotationCleanup.resolvedThreadIds,
      },
    });

    res.json(deleted);
  });
}
