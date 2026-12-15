// Watch plan scheduler hook (ADR 0037 / MON-1768): the `watch_plan` monitor
// kind's `evaluate`, registered into the core monitor-kind registry
// (MON-1767) the same way the four built-in kinds are. Loads the plan row
// referenced by `executionPolicy.monitor.externalRef`, evaluates its current
// check through a per-type decider, and applies the pure engine
// (`engine.ts`) to decide whether to reschedule, wake the assignee with a
// report, or close the task with no wake once every check has passed.
//
// `pr_merge` / `workflow_on_sha` / `npm_version` / probe check types, the
// per-check flake-retry budget, and `headSha` invalidation while the plan is
// past its first check are not wired here yet (MON-1785, MON-1768-C/D).

import { and, eq, sql, type SQL } from "drizzle-orm";
import { issues, microvacWatchPlans, type Db, type WatchPlanRow } from "@paperclipai/db";
import { WATCH_PLAN_MONITOR_KIND } from "@paperclipai/shared";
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
import {
  advanceWatchPlan,
  type WatchPlanState,
  type WatchPlanWakeReport,
} from "./engine.js";
import type { WatchPlanCheckDecider } from "./check-deciders.js";

interface ClaimedMonitorRow {
  id: string;
  companyId: string;
  executionPolicy: Record<string, unknown> | null;
}

interface WatchPlanMonitorView {
  kind?: string | null;
  externalRef?: string | null;
}

export type WatchPlanEvaluation =
  | { outcome: "rescheduled"; nextCheckAt: string }
  | { outcome: "wake"; wakeContext: { watchPlan: WatchPlanWakeReport & { planId: string } } }
  /** Every check passed: the task is closed with no wake (MON-1665's "merged" shape, reused generically). */
  | { outcome: "merged"; watchPlan: { planId: string } };

type ClosedTask = { closed: true } | { closed: false; reason: string };

function rowToState(row: WatchPlanRow): WatchPlanState {
  return {
    status: row.status,
    currentCheckIndex: row.currentCheckIndex,
    checks: row.checks,
    outputs: row.outputs,
    headSha: row.headSha,
    pausedReason: row.pausedReason,
  };
}

export interface WatchPlanMonitorHookDeps {
  checkDeciders: Record<string, WatchPlanCheckDecider>;
}

export function createWatchPlanMonitorHook(db: Db, deps: WatchPlanMonitorHookDeps) {
  function isWatchPlanMonitor(monitor: WatchPlanMonitorView | null | undefined) {
    return monitor?.kind === WATCH_PLAN_MONITOR_KIND;
  }

  async function persistState(planId: string, companyId: string, state: WatchPlanState) {
    await db.update(microvacWatchPlans).set({
      status: state.status,
      currentCheckIndex: state.currentCheckIndex,
      checks: state.checks,
      outputs: state.outputs,
      headSha: state.headSha,
      pausedReason: state.pausedReason,
      updatedAt: new Date(),
    }).where(and(eq(microvacWatchPlans.id, planId), eq(microvacWatchPlans.companyId, companyId)));
  }

  /** Moves a still-running plan forward one interval, under the caller's claim guard. */
  async function reschedule(claimed: ClaimedMonitorRow, claimCondition: SQL | undefined, input: { nextCheckAt: Date; nextAttemptCount: number }) {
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
    return updated.length > 0;
  }

  /** Closes the task once every check passed. Keeps the normal review-stage path untouched. */
  async function closePassedPlan(claimed: ClaimedMonitorRow, claimCondition: SQL | undefined, now: Date): Promise<ClosedTask> {
    const [row] = await db.select().from(issues).where(claimCondition).limit(1);
    if (!row || !row.assigneeAgentId) return { closed: false, reason: "the task changed while the monitor ran" };
    if (requiredQualityReview(row.executionPolicy)) return { closed: false, reason: "the task requires a quality review" };
    const reviewStage = completionReviewStageEntry(row, row.assigneeAgentId);
    if (reviewStage.kind !== "none") {
      return { closed: false, reason: reviewStage.kind === "starts" ? "completing the task starts its review stage" : reviewStage.message };
    }
    const { issueService, executeIssuePostCommitActions } = await import("../../services/issues.js");
    const publications: ActivityPublication[] = [];
    const postCommitActions: IssuePostCommitAction[] = [];
    const closed = await db.transaction(async (tx) => {
      await notifyStatusCardIssueChange(tx, claimed.companyId);
      await notifyDeliveryWork(tx, DELIVERY_QUEUES.issueMonitors);
      const policy = normalizeIssueExecutionPolicy(row.executionPolicy ?? null);
      const cleared = await tx.update(issues).set({
        ...buildIssueMonitorClearedPatch({ issue: row, policy, clearReason: "done", clearedAt: now }),
        updatedAt: new Date(),
      }).where(claimCondition).returning({ id: issues.id });
      if (cleared.length === 0) return false;
      const updated = await issueService(db).update(
        claimed.id, { status: "done", companyGuard: claimed.companyId }, tx, publications, postCommitActions,
      );
      if (!updated) throw new Error("The task disappeared while the watch plan closed it");
      await logActivity(tx as unknown as Db, {
        companyId: claimed.companyId,
        actorType: "system",
        actorId: "heartbeat_scheduler",
        action: "issue.updated",
        entityType: "issue",
        entityId: claimed.id,
        issueId: claimed.id,
        details: { status: "done", identifier: row.identifier, source: "watch_plan_monitor_all_passed", _previous: { status: row.status } },
      }, publications);
      return true;
    });
    for (const publication of publications) publishActivity(publication);
    if (postCommitActions.length > 0) await executeIssuePostCommitActions(db, postCommitActions);
    return closed ? { closed: true } : { closed: false, reason: "the task changed while the monitor ran" };
  }

  async function postSummaryComment(claimed: ClaimedMonitorRow, body: string, tone: "success" | "danger", title: string) {
    await insertIssueComment(db, {
      companyId: claimed.companyId,
      issueId: claimed.id,
      body,
      presentation: { kind: "system_notice", tone, title, detailsDefaultOpen: true, density: "compact" },
    }).catch((err) => {
      logger.warn({ err, issueId: claimed.id }, "watch plan could not post its summary comment");
    });
  }

  async function evaluate(claimed: ClaimedMonitorRow, input: {
    monitor: WatchPlanMonitorView | null;
    nextAttemptCount: number;
    scheduledAtIso: string;
    now: Date;
    activitySource: "manual" | "scheduled";
    claimCondition: SQL | undefined;
  }): Promise<WatchPlanEvaluation | null> {
    if (!isWatchPlanMonitor(input.monitor)) return null;
    const planId = input.monitor?.externalRef ?? null;
    if (!planId) {
      logger.warn({ issueId: claimed.id }, "watch_plan monitor has no plan reference (externalRef)");
      return { outcome: "wake", wakeContext: { watchPlan: { failedCheckIndex: -1, failedCheckType: "", reason: "The watch plan has no plan reference.", passedCheckTypes: [], planId: "" } } };
    }
    const [row] = await db.select().from(microvacWatchPlans)
      .where(and(eq(microvacWatchPlans.id, planId), eq(microvacWatchPlans.companyId, claimed.companyId))).limit(1);
    if (!row) {
      logger.warn({ issueId: claimed.id, planId }, "watch_plan monitor's plan row is missing");
      return { outcome: "wake", wakeContext: { watchPlan: { failedCheckIndex: -1, failedCheckType: "", reason: "The watch plan's record is missing.", passedCheckTypes: [], planId } } };
    }
    if (row.status !== "running") {
      // A paused or terminal plan is not re-evaluated here yet: MON-1785 adds
      // head-polling invalidation for a paused plan. Keep the monitor alive.
      return { outcome: "rescheduled", nextCheckAt: input.scheduledAtIso };
    }
    const state = rowToState(row);
    const current = state.checks[state.currentCheckIndex];
    if (!current) {
      logger.warn({ issueId: claimed.id, planId }, "watch_plan has no check at its current index");
      return { outcome: "wake", wakeContext: { watchPlan: { failedCheckIndex: state.currentCheckIndex, failedCheckType: "", reason: "The watch plan's current check is missing.", passedCheckTypes: [], planId } } };
    }
    const decider = deps.checkDeciders[current.type];
    const decision = decider
      ? await decider({
          companyId: claimed.companyId,
          issueId: claimed.id,
          params: current.params,
          nextAttemptCount: input.nextAttemptCount,
          now: input.now,
          manual: input.activitySource === "manual",
        })
      : { outcome: "failed" as const, reason: `No check decider is registered for type "${current.type}" yet.` };

    const { state: nextState, signal } = advanceWatchPlan(state, decision, input.now);

    if (signal.kind === "reschedule") {
      const moved = await reschedule(claimed, input.claimCondition, { nextCheckAt: signal.nextCheckAt, nextAttemptCount: input.nextAttemptCount });
      if (moved) await persistState(planId, claimed.companyId, nextState);
      return { outcome: "rescheduled", nextCheckAt: moved ? signal.nextCheckAt.toISOString() : input.scheduledAtIso };
    }

    if (signal.kind === "wake") {
      await persistState(planId, claimed.companyId, nextState);
      await postSummaryComment(
        claimed,
        `Watch plan check "${signal.report.failedCheckType}" failed: ${signal.report.reason}` +
          (signal.report.passedCheckTypes.length > 0 ? ` (already passed: ${signal.report.passedCheckTypes.join(", ")}).` : "."),
        "danger",
        "Watch plan paused",
      );
      return { outcome: "wake", wakeContext: { watchPlan: { ...signal.report, planId } } };
    }

    // signal.kind === "plan_passed"
    await persistState(planId, claimed.companyId, nextState);
    const closed = await closePassedPlan(claimed, input.claimCondition, input.now).catch((err): ClosedTask => {
      logger.warn({ err, issueId: claimed.id }, "watch plan passed but could not close the task");
      return { closed: false, reason: "closing the task failed" };
    });
    if (closed.closed) {
      await postSummaryComment(claimed, "Watch plan: every check passed. The task is done; nobody was woken.", "success", "Watch plan passed");
      return { outcome: "merged", watchPlan: { planId } };
    }
    await postSummaryComment(claimed, `Watch plan: every check passed, but the task stays open: ${closed.reason}.`, "success", "Watch plan passed");
    return {
      outcome: "wake",
      wakeContext: { watchPlan: { failedCheckIndex: -1, failedCheckType: "", reason: closed.reason, passedCheckTypes: nextState.checks.map((c) => c.type), planId } },
    };
  }

  return { isWatchPlanMonitor, evaluate };
}

export type WatchPlanMonitorHook = ReturnType<typeof createWatchPlanMonitorHook>;
