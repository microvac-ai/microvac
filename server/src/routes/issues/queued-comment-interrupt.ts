import type { Request, Response } from "express";
import { eq } from "drizzle-orm";
import { agentWakeupRequests, type Db } from "@paperclipai/db";
import { conflict, forbidden } from "../../errors.js";
import { requireQueuedCommentMutationTarget } from "../../modules/wake-queue/index.js";
import { notifyDeferredExecutionWork } from "../../services/deferred-execution-notifications.js";
import { queuedCommentIdsFromWakePayload } from "../../services/issue-queued-comment-queue.js";
import {
  deferredWakeJoinsFirstTurn,
  firstTurnTakesAllQueuedComments,
  runAcceptsFirstTurnQueuedInput,
} from "../../services/native-runtime/first-turn-queued-input.js";
import { getActorInfo } from "../authz.js";
import type { CommentIssue, IssueCommentRouteDeps } from "./comment-route-deps.js";
import { logIssueActivity, type RouteActor } from "./issue-activity.js";
import { readObject } from "./json-values.js";
import { assertCommentAllowed, findBoardUserIssue, runQueuedCommentMutation } from "./queued-comment-command.js";

type InterruptTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type LockedQueue = Awaited<ReturnType<IssueCommentRouteDeps["queuedCommentQueue"]["lockBoardQueue"]>>;
type InterruptTarget = { queueId: string; revision: string; targetRunId: string | null };
/** At most one of the two run ids is set. */
type InterruptPlan = { firstTurnRunId: string | null; runToInterrupt: string | null };
type Interrupt = {
  deps: IssueCommentRouteDeps;
  issue: CommentIssue;
  actor: RouteActor;
  target: InterruptTarget;
};

export async function interruptQueuedComments(deps: IssueCommentRouteDeps, req: Request, res: Response) {
  const issue = await findBoardUserIssue(deps, req, res);
  if (!issue) return;
  await assertCommentAllowed(deps, req, issue);
  if (issue.conversationAgentId && req.actor.userId !== issue.conversationUserId) {
    throw forbidden("Only the conversation owner can interrupt a chat to send queued messages");
  }
  const target: InterruptTarget = req.body;
  const interrupt: Interrupt = { deps, issue, actor: getActorInfo(req), target };
  const plan = await runQueuedCommentMutation(() => deps.db.transaction((tx) => planInterrupt(interrupt, tx)));
  await applyInterrupt(interrupt, plan);
  await logIssueActivity(deps.db, issue, interrupt.actor, "issue.queued_comments_interrupted", {
    queueId: target.queueId, targetRunId: target.targetRunId,
    ...(plan.firstTurnRunId ? { deliveredWithFirstTurnOfRunId: plan.firstTurnRunId } : {}),
  });
  const queue = await readQueueAfterInterrupt(interrupt, plan);
  res.json(await deps.runRedactions.redactForIssue(issue.companyId, issue.id, queue));
}

async function planInterrupt({ deps, issue, actor, target }: Interrupt, tx: InterruptTx): Promise<InterruptPlan> {
  const locked = await deps.queuedCommentQueue.lockBoardQueue({
    tx, issue, actor, queueId: target.queueId, targetRunId: target.targetRunId ?? undefined,
    allowStoppedTarget: true,
  });
  requireQueuedCommentMutationTarget(locked.queue, target.queueId, target.revision);
  assertInterruptSupported(locked, target);
  const firstTurnRunId = await findFirstTurnRun(tx, issue, locked);
  if (firstTurnRunId) return { firstTurnRunId, runToInterrupt: null };
  const runToInterrupt = locked.activeRun?.status === "running" ? locked.activeRun.id : null;
  // The click is durable fresh user intent, including when the message
  // predates a failed run's stop. Keep its content and original attribution.
  await notifyDeferredExecutionWork(tx, { companyId: issue.companyId, requestId: locked.wake.id });
  await tx.update(agentWakeupRequests).set({
    payload: { ...readObject(locked.wake.payload), queuedCommentInterrupt: {
      actorId: actor.actorId, requestedAt: new Date().toISOString(),
      ...(locked.queue.protocol === "paperclip_runner_v1" && runToInterrupt ? { targetRunId: runToInterrupt } : {}),
    } },
    updatedAt: new Date(),
  }).where(eq(agentWakeupRequests.id, locked.wake.id));
  return { firstTurnRunId: null, runToInterrupt };
}

/**
 * Explicit Interrupt is also the fallback when a native turn cannot
 * accept steering. Cancellation and ordinary admission still own Stop
 * confirmation, cleanup, and delivery; this click only records intent.
 */
function assertInterruptSupported({ state, queue, activeRun, wake }: LockedQueue, target: InterruptTarget) {
  if (state !== "deferred" || !queue.entries.length || (activeRun && activeRun.agentId !== wake.agentId)) {
    throw conflict("This queue does not support interruption");
  }
  if (activeRun?.status === "running" && activeRun.id !== target.targetRunId) {
    throw conflict("The queued message targets a stale run", { code: "queued_comment_stale_target" });
  }
}

/**
 * A run that has not started its first provider turn takes these
 * messages into that turn. Stopping it would only discard its setup.
 */
async function findFirstTurnRun(tx: InterruptTx, issue: CommentIssue, { activeRun, wake }: LockedQueue) {
  if (!activeRun || issue.conversationAgentId || issue.executionRunId !== activeRun.id) return null;
  if (!deferredWakeJoinsFirstTurn(wake, activeRun)) return null;
  const takesAll = await firstTurnTakesAllQueuedComments(tx, { companyId: issue.companyId, issueId: issue.id,
    responsibleUserId: activeRun.responsibleUserId,
    commentIds: queuedCommentIdsFromWakePayload(wake.payload) });
  return takesAll && await runAcceptsFirstTurnQueuedInput(tx, activeRun) ? activeRun.id : null;
}

/**
 * Never hold the issue lock while joining the adapter. Queue edits and
 * discards stay authoritative until the dispatcher claims the successor.
 */
async function applyInterrupt({ deps, issue, actor, target }: Interrupt, { firstTurnRunId, runToInterrupt }: InterruptPlan) {
  if (runToInterrupt) {
    const options = deps.operatorInterruptCancelOptions({ issueId: issue.id, actor });
    await deps.heartbeat.cancelRun(runToInterrupt, "Interrupted to send queued messages", {
      ...options,
      suppressImmediateRecovery: true,
      resultJson: { ...options.resultJson, queuedCommentInterruptQueueId: target.queueId },
    });
  }
  if (!firstTurnRunId) {
    await deps.heartbeat.resumeQueuedCommentInterrupt(issue.companyId, target.queueId, { retryCleanup: true });
  }
}

async function readQueueAfterInterrupt({ deps, issue, actor }: Interrupt, { firstTurnRunId }: InterruptPlan) {
  const currentIssue = await deps.svc.getById(issue.id) ?? issue;
  const queue = await deps.queuedCommentQueue.readBoardQueue({
    executor: deps.db, issue: currentIssue,
    activeRun: await deps.resolveActiveIssueRun(currentIssue), actor,
  });
  if (firstTurnRunId && queue.state === "deferred" && queue.entries.length > 0) {
    queue.executionWait = { reason: "first_turn_pending",
      message: "The agent is still starting. These messages will be included in its first turn." };
  }
  return queue;
}
