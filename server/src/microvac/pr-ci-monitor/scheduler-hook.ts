// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): the scheduler side.
// `heartbeat/scheduling.ts` calls `evaluate` for a claimed `github_pr_checks`
// monitor. A pending result moves the monitor forward without a wake; a final
// result posts one system comment and adds `prCi` to the wake context. A
// `mergeOnGreen` monitor whose CI passed is merged by the server, which closes
// the task without a wake (MON-1665, ADR 0032).
//
// The database and service access this needs (git credentials, secrets,
// comments, activity log, execution policy, quality review, issue updates)
// goes through the injected `PrCiMonitorPort` (`./port.js`, the `SalesPort`
// pattern): this file holds only the decision-driven orchestration
// (MON-1845/MON-1850 extraction prep, no behavior change).

import type { Db } from "@paperclipai/db";
import type { SQL } from "drizzle-orm";
import { GITHUB_PR_CHECKS_MONITOR_KIND } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { decidePrCiMonitor, type PrCiCredential, type PrCiWakeContext } from "./decide.js";
import type { PrCiFetch } from "./github.js";
import {
  databasePrCiMonitorPort,
  type ClaimedMonitorRow,
  type MergedTaskClose,
  type PrCiCredentialSources,
  type PrCiMonitorPort,
} from "./port.js";

export type { PrCiCredentialSources };

export interface PrCiMonitorHookDeps {
  /** Default: `resolvePrCiCredential` (the GitHub connection, then secrets, then the server env token). */
  resolveCredential?: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
  /** Default: `databasePrCiMonitorPort(db)`. Tests inject a fake port. */
  port?: PrCiMonitorPort;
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
  return databasePrCiMonitorPort(db).credentialSources();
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

export function createPrCiMonitorHook(db: Db, deps: PrCiMonitorHookDeps = {}) {
  const port = deps.port ?? databasePrCiMonitorPort(db);
  const resolveCredential = deps.resolveCredential
    ?? ((companyId: string, issueId: string) => resolvePrCiCredential(companyId, issueId, port.credentialSources()));

  function isPrCiMonitor(monitor: PrCiMonitorView | null | undefined) {
    return monitor?.kind === GITHUB_PR_CHECKS_MONITOR_KIND;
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
      const moved = await port.reschedule(claimed, input.claimCondition, {
        nextCheckAt: decision.nextCheckAt,
        nextAttemptCount: input.nextAttemptCount,
        context: decision.context,
        now: input.now,
        activitySource: input.activitySource,
        extendLimits: decision.extendLimits,
      });
      // A replaced monitor is not ours to wake; report it as rescheduled (skipped).
      return { outcome: "rescheduled", nextCheckAt: moved ? decision.nextCheckAt.toISOString() : input.scheduledAtIso };
    }
    if (decision.action === "merged") {
      // The merge happened: from here on, every failure wakes the assignee with it.
      const close = await port.closeMergedTask(claimed, input.claimCondition, {
        context: decision.context, now: input.now, activitySource: input.activitySource,
      }).catch((err): MergedTaskClose => {
        logger.warn({ err, issueId: claimed.id }, "PR CI monitor merged the PR but could not close the task");
        return { closed: false, reason: "closing the task failed" };
      });
      const context: PrCiWakeContext = close.closed
        ? { ...decision.context, summary: `${decision.context.summary} The task is done; nobody was woken.` }
        : { ...decision.context, summary: `${decision.context.summary} The task stays open: ${close.reason}. Finish it.` };
      const commentId = await port.recordResultComment(claimed, context, input.scheduledAtIso).catch(() => null);
      if (close.closed) return { outcome: "merged", prCi: context, commentId };
      return {
        outcome: "wake",
        wakeContext: { prCi: context, ...(commentId ? { wakeCommentId: commentId, wakeCommentIds: [commentId] } : {}) },
      };
    }
    const commentId = await port.recordResultComment(claimed, decision.context, input.scheduledAtIso).catch(() => null);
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
