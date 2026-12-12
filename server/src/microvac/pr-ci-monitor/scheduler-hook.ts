// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): the scheduler side.
// `heartbeat/scheduling.ts` calls `evaluate` for a claimed `github_pr_checks`
// monitor. A pending result moves the monitor forward without a wake; a final
// result posts one system comment and adds `prCi` to the wake context. A
// `mergeOnGreen` monitor whose CI passed is merged by the server, which closes
// the task without a wake (MON-1665, ADR 0032).

import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { issueComments, issues, type Db } from "@paperclipai/db";
import { GITHUB_PR_CHECKS_MONITOR_KIND, type IssueCommentPresentationTone } from "@paperclipai/shared";
import { resolveGitHubApiCredential, resolveManagedGitHubCredential } from "../../services/git-credentials.js";
import { secretService } from "../../services/secrets.js";
import { insertIssueComment } from "../../services/issue-comment-writes.js";
import { notifyStatusCardIssueChange } from "../../services/status-card-notifications.js";
import { DELIVERY_QUEUES, notifyDeliveryWork } from "../../services/delivery-work-notifications.js";
import { logActivity, publishActivity, type ActivityPublication } from "../../services/activity-log.js";
import {
  buildIssueMonitorClearedPatch,
  completionReviewStageEntry,
  normalizeIssueExecutionPolicy,
} from "../../services/issue-execution-policy.js";
import { requiredQualityReview } from "../../services/required-quality-review.js";
import { logger } from "../../middleware/logger.js";
import type { IssuePostCommitAction } from "../../services/issues.js";
import { decidePrCiMonitor, type PrCiCredential, type PrCiWakeContext } from "./decide.js";
import type { PrCiFetch } from "./github.js";

export interface PrCiMonitorHookDeps {
  /** Default: `resolvePrCiCredential` (the GitHub connection, then secrets, then the server env token). */
  resolveCredential?: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
}

export interface PrCiCredentialSources {
  managed: (companyId: string, context: { issueId: string; responsibleUserId: string | null; agentId: string | null }) =>
    Promise<{ configured: boolean; credential?: { token: string }; error?: string }>;
  legacy: (companyId: string) => Promise<PrCiCredential | null>;
  issue: (companyId: string, issueId: string) => Promise<{ responsibleUserId: string | null; assigneeAgentId: string | null } | null>;
}

/**
 * The GitHub token a PR CI check uses: the company's GitHub connection (the one
 * the assignee pushes with: dedicated agent grant, the issue's responsible user,
 * or a standing delegation), then a `GITHUB_TOKEN`-like company secret, then the
 * server env token. A connection that is configured but unusable falls back:
 * this is a read-only status check, unlike a git push.
 */
export async function resolvePrCiCredential(
  companyId: string, issueId: string, sources: PrCiCredentialSources,
): Promise<PrCiCredential | null> {
  const issue = await sources.issue(companyId, issueId);
  const managed = await sources.managed(companyId, {
    issueId, responsibleUserId: issue?.responsibleUserId ?? null, agentId: issue?.assigneeAgentId ?? null,
  }).catch(() => ({ configured: false as const }));
  if (managed.configured && managed.credential?.token) {
    return { token: managed.credential.token, source: "managed_connection" };
  }
  return sources.legacy(companyId);
}

/** The production credential sources; the probe monitors reuse them. */
export function defaultPrCiCredentialSources(db: Db): PrCiCredentialSources {
  return {
    managed: (companyId, context) => resolveManagedGitHubCredential(db, secretService(db), companyId, context),
    legacy: (companyId) => resolveGitHubApiCredential(db, companyId),
    issue: async (companyId, issueId) => {
      const [row] = await db.select({ responsibleUserId: issues.responsibleUserId, assigneeAgentId: issues.assigneeAgentId })
        .from(issues).where(and(eq(issues.id, issueId), eq(issues.companyId, companyId))).limit(1);
      return row ?? null;
    },
  };
}

interface ClaimedMonitorRow {
  id: string;
  companyId: string;
  executionPolicy: Record<string, unknown> | null;
}

interface PrCiMonitorView {
  kind?: string | null;
  externalRef?: string | null;
  maxAttempts?: number | null;
  timeoutAt?: string | null;
  mergeOnGreen?: boolean | null;
}

export type PrCiEvaluation =
  | { outcome: "rescheduled"; nextCheckAt: string }
  | { outcome: "wake"; wakeContext: { prCi: PrCiWakeContext; wakeCommentId?: string; wakeCommentIds?: string[] } }
  /** `mergeOnGreen`: the server merged the pull request and closed the task. No wake. */
  | { outcome: "merged"; prCi: PrCiWakeContext; commentId: string | null };

type MergedTaskClose = { closed: true } | { closed: false; reason: string };

const TONES: Record<PrCiWakeContext["status"], IssueCommentPresentationTone> = {
  passed: "success",
  failed: "danger",
  merged: "success",
  closed: "warning",
  pending: "warning",
  unchecked: "warning",
};

function commentTitle(context: PrCiWakeContext) {
  if (context.merge?.outcome === "merged") return "PR merged by Microvac";
  if (context.merge?.outcome === "failed") return "PR CI passed, merge failed";
  switch (context.status) {
    case "passed": return "PR CI passed";
    case "failed": return "PR CI failed";
    case "merged": return "PR merged";
    case "closed": return "PR closed";
    case "pending": return "PR CI still pending";
    case "unchecked": return "PR CI not checked";
  }
}

export function createPrCiMonitorHook(db: Db, deps: PrCiMonitorHookDeps = {}) {
  const resolveCredential = deps.resolveCredential
    ?? ((companyId: string, issueId: string) => resolvePrCiCredential(companyId, issueId, defaultPrCiCredentialSources(db)));

  function isPrCiMonitor(monitor: PrCiMonitorView | null | undefined) {
    return monitor?.kind === GITHUB_PR_CHECKS_MONITOR_KIND;
  }

  /** Move a pending monitor forward one interval. Keeps the claim guard of the caller. */
  async function reschedule(claimed: ClaimedMonitorRow, claimCondition: SQL | undefined, input: {
    nextCheckAt: Date; nextAttemptCount: number; context: PrCiWakeContext; now: Date; activitySource: string;
  }) {
    const nextIso = input.nextCheckAt.toISOString();
    const updated = await db.transaction(async (tx) => {
      await notifyStatusCardIssueChange(tx, claimed.companyId);
      await notifyDeliveryWork(tx, DELIVERY_QUEUES.issueMonitors);
      return tx.update(issues).set({
        monitorNextCheckAt: input.nextCheckAt,
        monitorAttemptCount: input.nextAttemptCount,
        monitorWakeRequestedAt: null,
        executionPolicy: sql`jsonb_set(${issues.executionPolicy}, '{monitor,nextCheckAt}', to_jsonb(${nextIso}::text))`,
        executionState: sql`case
          when jsonb_typeof(${issues.executionState}->'monitor') = 'object'
          then jsonb_set(jsonb_set(${issues.executionState} - 'monitorDeferral',
            '{monitor,nextCheckAt}', to_jsonb(${nextIso}::text)),
            '{monitor,attemptCount}', to_jsonb(${input.nextAttemptCount}::int))
          else ${issues.executionState} - 'monitorDeferral' end`,
      }).where(claimCondition).returning({ id: issues.id });
    });
    if (updated.length === 0) return false;
    await logActivity(db, {
      companyId: claimed.companyId,
      actorType: "system",
      actorId: "heartbeat_scheduler",
      action: "issue.monitor_rescheduled",
      entityType: "issue",
      entityId: claimed.id,
      details: {
        nextCheckAt: nextIso,
        checkedAt: input.now.toISOString(),
        attemptCount: input.nextAttemptCount,
        prCiStatus: input.context.status,
        prCiReason: input.context.reason,
        pendingChecks: input.context.pendingChecks.slice(0, 20),
        source: input.activitySource,
      },
    }).catch(() => undefined);
    return true;
  }

  /**
   * Post the CI result as a system comment, once per scheduled check. A deferred
   * wake retries the same check, so an equal comment for this check is reused.
   */
  async function recordResultComment(claimed: ClaimedMonitorRow, context: PrCiWakeContext, scheduledAtIso: string) {
    const clientRequestId = `microvac-pr-ci:${scheduledAtIso}`;
    const [existing] = await db.select({ id: issueComments.id, body: issueComments.body }).from(issueComments).where(and(
      eq(issueComments.companyId, claimed.companyId), eq(issueComments.issueId, claimed.id),
      eq(issueComments.clientRequestId, clientRequestId),
      isNull(issueComments.authorAgentId), isNull(issueComments.authorUserId),
    )).limit(1);
    if (existing && existing.body === context.summary) return existing.id;
    const [comment] = await insertIssueComment(db, {
      companyId: claimed.companyId,
      issueId: claimed.id,
      body: context.summary,
      clientRequestId,
      presentation: {
        kind: "system_notice",
        tone: TONES[context.status],
        title: commentTitle(context),
        detailsDefaultOpen: true,
        density: "compact",
      },
    });
    return comment?.id ?? null;
  }

  /**
   * Close the task after the server merged its pull request (`mergeOnGreen`), so
   * no sweep wakes the assignee for a finished task. Only when completing it is
   * plain: a required quality review or a configured review stage keeps the
   * ordinary path (the assignee is woken with the merge in `prCi`). The monitor
   * is cleared under the caller's claim guard, so a replaced monitor or a task
   * that moved meanwhile is left alone.
   */
  async function closeMergedTask(claimed: ClaimedMonitorRow, claimCondition: SQL | undefined, input: {
    context: PrCiWakeContext; now: Date; activitySource: string;
  }): Promise<MergedTaskClose> {
    const [row] = await db.select().from(issues).where(claimCondition).limit(1);
    if (!row || !row.assigneeAgentId) return { closed: false, reason: "the task changed while the monitor ran" };
    if (requiredQualityReview(row.executionPolicy)) return { closed: false, reason: "the task requires a quality review" };
    const reviewStage = completionReviewStageEntry(row, row.assigneeAgentId);
    if (reviewStage.kind !== "none") {
      return { closed: false, reason: reviewStage.kind === "starts" ? "completing the task starts its review stage" : reviewStage.message };
    }
    // Lazy import: issues.ts reaches the heartbeat, which loads this hook.
    const { issueService, executeIssuePostCommitActions } = await import("../../services/issues.js");
    const publications: ActivityPublication[] = [];
    const postCommitActions: IssuePostCommitAction[] = [];
    const closed = await db.transaction(async (tx) => {
      await notifyStatusCardIssueChange(tx, claimed.companyId);
      await notifyDeliveryWork(tx, DELIVERY_QUEUES.issueMonitors);
      const policy = normalizeIssueExecutionPolicy(row.executionPolicy ?? null);
      const cleared = await tx.update(issues).set({
        ...buildIssueMonitorClearedPatch({ issue: row, policy, clearReason: "done", clearedAt: input.now }),
        updatedAt: new Date(),
      }).where(claimCondition).returning({ id: issues.id });
      if (cleared.length === 0) return false;
      const updated = await issueService(db).update(
        claimed.id, { status: "done", companyGuard: claimed.companyId }, tx, publications, postCommitActions,
      );
      if (!updated) throw new Error("The task disappeared while the merged PR closed it");
      await logActivity(tx as unknown as Db, {
        companyId: claimed.companyId,
        actorType: "system",
        actorId: "heartbeat_scheduler",
        action: "issue.updated",
        entityType: "issue",
        entityId: claimed.id,
        issueId: claimed.id,
        details: {
          status: "done",
          identifier: row.identifier,
          source: "pr_ci_monitor_merge_on_green",
          prUrl: input.context.prUrl,
          mergeSha: input.context.merge?.mergeSha ?? null,
          monitorSource: input.activitySource,
          _previous: { status: row.status },
        },
      }, publications);
      return true;
    });
    for (const publication of publications) publishActivity(publication);
    if (postCommitActions.length > 0) await executeIssuePostCommitActions(db, postCommitActions);
    return closed ? { closed: true } : { closed: false, reason: "the task changed while the monitor ran" };
  }

  /**
   * Evaluate a claimed monitor. Returns `null` for monitors that are not PR CI
   * monitors, so the upstream path runs unchanged.
   */
  async function evaluate(claimed: ClaimedMonitorRow, input: {
    monitor: PrCiMonitorView | null;
    nextAttemptCount: number;
    scheduledAtIso: string;
    now: Date;
    activitySource: "manual" | "scheduled";
    claimCondition: SQL | undefined;
  }): Promise<PrCiEvaluation | null> {
    if (!isPrCiMonitor(input.monitor)) return null;
    const decision = await decidePrCiMonitor({
      externalRef: input.monitor?.externalRef,
      nextAttemptCount: input.nextAttemptCount,
      maxAttempts: input.monitor?.maxAttempts,
      timeoutAt: input.monitor?.timeoutAt,
      now: input.now,
      manual: input.activitySource === "manual",
      mergeOnGreen: input.monitor?.mergeOnGreen === true,
      resolveCredential: () => resolveCredential(claimed.companyId, claimed.id),
      fetch: deps.fetch,
    });
    if (decision.action === "reschedule") {
      const moved = await reschedule(claimed, input.claimCondition, {
        nextCheckAt: decision.nextCheckAt,
        nextAttemptCount: input.nextAttemptCount,
        context: decision.context,
        now: input.now,
        activitySource: input.activitySource,
      });
      // A replaced monitor is not ours to wake; report it as rescheduled (skipped).
      return { outcome: "rescheduled", nextCheckAt: moved ? decision.nextCheckAt.toISOString() : input.scheduledAtIso };
    }
    if (decision.action === "merged") {
      // The merge happened: from here on, every failure wakes the assignee with it.
      const close = await closeMergedTask(claimed, input.claimCondition, {
        context: decision.context, now: input.now, activitySource: input.activitySource,
      }).catch((err): MergedTaskClose => {
        logger.warn({ err, issueId: claimed.id }, "PR CI monitor merged the PR but could not close the task");
        return { closed: false, reason: "closing the task failed" };
      });
      const context: PrCiWakeContext = close.closed
        ? { ...decision.context, summary: `${decision.context.summary} The task is done; nobody was woken.` }
        : { ...decision.context, summary: `${decision.context.summary} The task stays open: ${close.reason}. Finish it.` };
      const commentId = await recordResultComment(claimed, context, input.scheduledAtIso).catch(() => null);
      if (close.closed) return { outcome: "merged", prCi: context, commentId };
      return {
        outcome: "wake",
        wakeContext: { prCi: context, ...(commentId ? { wakeCommentId: commentId, wakeCommentIds: [commentId] } : {}) },
      };
    }
    const commentId = await recordResultComment(claimed, decision.context, input.scheduledAtIso).catch(() => null);
    return {
      outcome: "wake",
      wakeContext: {
        prCi: decision.context,
        ...(commentId ? { wakeCommentId: commentId, wakeCommentIds: [commentId] } : {}),
      },
    };
  }

  return { isPrCiMonitor, evaluate };
}

export type PrCiMonitorHook = ReturnType<typeof createPrCiMonitorHook>;
