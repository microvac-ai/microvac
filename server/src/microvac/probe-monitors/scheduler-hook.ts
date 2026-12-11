// Microvac probe monitors (docs/microvac/probe-monitors.md): the scheduler side.
// `heartbeat/scheduling.ts` calls `evaluate` for a claimed `http_content_match` or
// `github_workflow_run` monitor. A pending result moves the monitor forward without
// a wake; a final result posts one system comment and adds `probe` to the wake context.

import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { issueComments, issues, type Db } from "@paperclipai/db";
import {
  GITHUB_WORKFLOW_RUN_MONITOR_KIND,
  isProbeMonitorKind,
  type IssueCommentPresentationTone,
  type ProbeMonitorMatch,
} from "@paperclipai/shared";
import { insertIssueComment } from "../../services/issue-comment-writes.js";
import { notifyStatusCardIssueChange } from "../../services/status-card-notifications.js";
import { DELIVERY_QUEUES, notifyDeliveryWork } from "../../services/delivery-work-notifications.js";
import { logActivity } from "../../services/activity-log.js";
import type { PrCiCredential } from "../pr-ci-monitor/decide.js";
import type { PrCiFetch } from "../pr-ci-monitor/github.js";
import { defaultPrCiCredentialSources, resolvePrCiCredential } from "../pr-ci-monitor/scheduler-hook.js";
import { decideProbeMonitor, type HttpProbe, type ProbeWakeContext } from "./decide.js";

export interface ProbeMonitorHookDeps {
  /** Default: `resolvePrCiCredential`, as for the PR CI monitor. `github_workflow_run` only. */
  resolveCredential?: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  /** GitHub API fetch. `github_workflow_run` only. */
  fetch?: PrCiFetch;
  /** Default: `fetchHttpProbe` (SSRF guard). `http_content_match` only. */
  httpProbe?: HttpProbe;
}

interface ClaimedMonitorRow {
  id: string;
  companyId: string;
  executionPolicy: Record<string, unknown> | null;
}

interface ProbeMonitorView {
  kind?: string | null;
  externalRef?: string | null;
  maxAttempts?: number | null;
  timeoutAt?: string | null;
  match?: ProbeMonitorMatch | null;
}

export type ProbeEvaluation =
  | { outcome: "rescheduled"; nextCheckAt: string }
  | { outcome: "wake"; wakeContext: { probe: ProbeWakeContext; wakeCommentId?: string; wakeCommentIds?: string[] } };

function tone(context: ProbeWakeContext): IssueCommentPresentationTone {
  if (context.status === "matched") return "success";
  if (context.status === "completed") return context.conclusion === "success" ? "success" : context.conclusion === "failure" ? "danger" : "warning";
  return "warning";
}

function commentTitle(context: ProbeWakeContext) {
  const workflow = context.kind === GITHUB_WORKFLOW_RUN_MONITOR_KIND;
  switch (context.status) {
    case "matched": return "URL matched";
    case "completed": return `Workflow run ${context.conclusion ?? "completed"}`;
    case "pending": return workflow ? "Workflow run still running" : "URL not matched yet";
    case "unchecked": return workflow ? "Workflow run not checked" : "URL not checked";
  }
}

export function createProbeMonitorHook(db: Db, deps: ProbeMonitorHookDeps = {}) {
  const resolveCredential = deps.resolveCredential
    ?? ((companyId: string, issueId: string) => resolvePrCiCredential(companyId, issueId, defaultPrCiCredentialSources(db)));

  function isProbeMonitor(monitor: ProbeMonitorView | null | undefined) {
    return isProbeMonitorKind(monitor?.kind);
  }

  /** Move a pending monitor forward one interval. Keeps the claim guard of the caller. */
  async function reschedule(claimed: ClaimedMonitorRow, claimCondition: SQL | undefined, input: {
    nextCheckAt: Date; nextAttemptCount: number; context: ProbeWakeContext; now: Date; activitySource: string;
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
        probeKind: input.context.kind,
        probeStatus: input.context.status,
        probeReason: input.context.reason,
        httpStatus: input.context.httpStatus,
        runStatus: input.context.runStatus,
        source: input.activitySource,
      },
    }).catch(() => undefined);
    return true;
  }

  /**
   * Post the result as a system comment, once per scheduled check. A deferred wake
   * retries the same check, so an equal comment for this check is reused.
   */
  async function recordResultComment(claimed: ClaimedMonitorRow, context: ProbeWakeContext, scheduledAtIso: string) {
    const clientRequestId = `microvac-probe:${scheduledAtIso}`;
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
        tone: tone(context),
        title: commentTitle(context),
        detailsDefaultOpen: true,
        density: "compact",
      },
    });
    return comment?.id ?? null;
  }

  /**
   * Evaluate a claimed monitor. Returns `null` for monitors that are not probe
   * monitors, so the upstream path runs unchanged.
   */
  async function evaluate(claimed: ClaimedMonitorRow, input: {
    monitor: ProbeMonitorView | null;
    nextAttemptCount: number;
    scheduledAtIso: string;
    now: Date;
    activitySource: "manual" | "scheduled";
    claimCondition: SQL | undefined;
  }): Promise<ProbeEvaluation | null> {
    const kind = input.monitor?.kind;
    if (!isProbeMonitorKind(kind)) return null;
    const decision = await decideProbeMonitor({
      kind,
      externalRef: input.monitor?.externalRef,
      match: input.monitor?.match,
      nextAttemptCount: input.nextAttemptCount,
      maxAttempts: input.monitor?.maxAttempts,
      timeoutAt: input.monitor?.timeoutAt,
      now: input.now,
      manual: input.activitySource === "manual",
      httpProbe: deps.httpProbe,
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
    const commentId = await recordResultComment(claimed, decision.context, input.scheduledAtIso).catch(() => null);
    return {
      outcome: "wake",
      wakeContext: {
        probe: decision.context,
        ...(commentId ? { wakeCommentId: commentId, wakeCommentIds: [commentId] } : {}),
      },
    };
  }

  return { isProbeMonitor, evaluate };
}

export type ProbeMonitorHook = ReturnType<typeof createProbeMonitorHook>;
