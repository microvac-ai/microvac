// The server side of the pr-ci-monitor's database and service access (the
// `SalesPort` pattern, `server/src/microvac/sales/port.ts`): `scheduler-hook.ts`
// takes this port injected instead of importing these services directly
// (MON-1845/MON-1850 extraction prep, no behavior change).

import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { issueComments, issues, type Db } from "@paperclipai/db";
import type { IssueCommentPresentationTone } from "@paperclipai/shared";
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
import type { IssuePostCommitAction } from "../../services/issues.js";
import type { PrCiCredential, PrCiWakeContext } from "@microvac/plugin-pr-ci-monitor";

export interface ClaimedMonitorRow {
  id: string;
  companyId: string;
  executionPolicy: Record<string, unknown> | null;
}

export interface PrCiCredentialSources {
  managed: (companyId: string, context: { issueId: string; responsibleUserId: string | null; agentId: string | null }) =>
    Promise<{ configured: boolean; credential?: { token: string }; error?: string }>;
  legacy: (companyId: string) => Promise<PrCiCredential | null>;
  issue: (companyId: string, issueId: string) => Promise<{ responsibleUserId: string | null; assigneeAgentId: string | null } | null>;
}

export type MergedTaskClose = { closed: true } | { closed: false; reason: string };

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

/** What `scheduler-hook.ts`'s `evaluate` needs from the database and services. */
export interface PrCiMonitorPort {
  /** The production credential sources: the company's GitHub connection, then secrets, then the server env token. */
  credentialSources(): PrCiCredentialSources;
  /** Move a pending monitor forward one interval. Keeps the claim guard of the caller. */
  reschedule(claimed: ClaimedMonitorRow, claimCondition: SQL | undefined, input: {
    nextCheckAt: Date; nextAttemptCount: number; context: PrCiWakeContext; now: Date; activitySource: string;
    /** MON-1867: also raise the monitor's `maxAttempts` and set its `timeoutAt`. */
    extendLimits?: { maxAttempts: number; timeoutAt: Date };
  }): Promise<boolean>;
  /**
   * Post the CI result as a system comment, once per scheduled check. A deferred
   * wake retries the same check, so an equal comment for this check is reused.
   */
  recordResultComment(claimed: ClaimedMonitorRow, context: PrCiWakeContext, scheduledAtIso: string): Promise<string | null>;
  /**
   * Close the task after the server merged its pull request (`mergeOnGreen`), so
   * no sweep wakes the assignee for a finished task. Only when completing it is
   * plain: a required quality review or a configured review stage keeps the
   * ordinary path (the assignee is woken with the merge in `prCi`). The monitor
   * is cleared under the caller's claim guard, so a replaced monitor or a task
   * that moved meanwhile is left alone.
   */
  closeMergedTask(claimed: ClaimedMonitorRow, claimCondition: SQL | undefined, input: {
    context: PrCiWakeContext; now: Date; activitySource: string;
  }): Promise<MergedTaskClose>;
}

/** The production credential sources; the probe monitors reuse them. */
function defaultCredentialSources(db: Db): PrCiCredentialSources {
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

/** The port over the attached database and the services it reaches (`databaseSalesPort`'s pattern). */
export function databasePrCiMonitorPort(db: Db): PrCiMonitorPort {
  return {
    credentialSources: () => defaultCredentialSources(db),

    async reschedule(claimed, claimCondition, input) {
      const nextIso = input.nextCheckAt.toISOString();
      // MON-1867: the limit extension is merged into the same monitor objects, so
      // liveness and recovery see a monitor that is still within its limits.
      const limits = input.extendLimits
        ? JSON.stringify({ maxAttempts: input.extendLimits.maxAttempts, timeoutAt: input.extendLimits.timeoutAt.toISOString() })
        : "{}";
      const updated = await db.transaction(async (tx) => {
        await notifyStatusCardIssueChange(tx, claimed.companyId);
        await notifyDeliveryWork(tx, DELIVERY_QUEUES.issueMonitors);
        return tx.update(issues).set({
          monitorNextCheckAt: input.nextCheckAt,
          monitorAttemptCount: input.nextAttemptCount,
          monitorWakeRequestedAt: null,
          executionPolicy: sql`jsonb_set(${issues.executionPolicy}, '{monitor}',
            (${issues.executionPolicy}->'monitor') || ${limits}::jsonb || jsonb_build_object('nextCheckAt', ${nextIso}::text))`,
          executionState: sql`case
            when jsonb_typeof(${issues.executionState}->'monitor') = 'object'
            then jsonb_set(${issues.executionState} - 'monitorDeferral', '{monitor}',
              (${issues.executionState}->'monitor') || ${limits}::jsonb
                || jsonb_build_object('nextCheckAt', ${nextIso}::text, 'attemptCount', ${input.nextAttemptCount}::int))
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
          ...(input.extendLimits
            ? { extendedMaxAttempts: input.extendLimits.maxAttempts, extendedTimeoutAt: input.extendLimits.timeoutAt.toISOString() }
            : {}),
          source: input.activitySource,
        },
      }).catch(() => undefined);
      return true;
    },

    async recordResultComment(claimed, context, scheduledAtIso) {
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
    },

    async closeMergedTask(claimed, claimCondition, input) {
      const [row] = await db.select().from(issues).where(claimCondition).limit(1);
      if (!row || !row.assigneeAgentId) return { closed: false, reason: "the task changed while the monitor ran" };
      if (requiredQualityReview(row.executionPolicy)) return { closed: false, reason: "the task requires a quality review" };
      const reviewStage = completionReviewStageEntry(row, row.assigneeAgentId);
      if (reviewStage.kind !== "none") {
        return { closed: false, reason: reviewStage.kind === "starts" ? "completing the task starts its review stage" : reviewStage.message };
      }
      // Lazy import: issues.ts reaches the heartbeat, which loads this port.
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
    },
  };
}
