// @ts-check
// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): the scheduler side.
// `heartbeat/scheduling.ts` calls `evaluate` for a claimed `github_pr_checks`
// monitor. A pending result moves the monitor forward without a wake; a final
// result posts one system comment and adds `prCi` to the wake context. A
// `mergeOnGreen` monitor whose CI passed is merged by the server, which closes
// the task without a wake (MON-1665, ADR 0032).
//
// The database and service access this needs (git credentials, secrets,
// comments, activity log, execution policy, quality review, issue updates)
// is injected as a `PrCiMonitorPort` (the server's `SalesPort`-style pattern,
// `server/src/microvac/pr-ci-monitor/port.ts`): this module holds only the
// decision-driven orchestration, decoupled from the server (MON-1851/MON-1872).

import { GITHUB_PR_CHECKS_MONITOR_KIND } from "@paperclipai/shared";
import { decidePrCiMonitor } from "./decide.js";
import { resolvePrCiCredential } from "./credential.js";

/**
 * @typedef {object} ClaimedMonitorRow
 * @property {string} id
 * @property {string} companyId
 * @property {Record<string, unknown> | null} executionPolicy
 */

/** @typedef {{ closed: true } | { closed: false, reason: string }} MergedTaskClose */

/**
 * What `evaluate` needs from the database and services it reaches. Matches
 * `PrCiMonitorPort` in `server/src/microvac/pr-ci-monitor/port.ts` structurally.
 * @typedef {object} PrCiMonitorPort
 * @property {() => import('./types.js').PrCiCredentialSources} credentialSources
 * @property {(claimed: ClaimedMonitorRow, claimCondition: unknown, input: {
 *   nextCheckAt: Date, nextAttemptCount: number, context: import('./types.js').PrCiWakeContext, now: Date, activitySource: string,
 *   extendLimits?: { maxAttempts: number, timeoutAt: Date },
 * }) => Promise<boolean>} reschedule
 * @property {(claimed: ClaimedMonitorRow, context: import('./types.js').PrCiWakeContext, scheduledAtIso: string) => Promise<string | null>} recordResultComment
 * @property {(claimed: ClaimedMonitorRow, claimCondition: unknown, input: {
 *   context: import('./types.js').PrCiWakeContext, now: Date, activitySource: string,
 * }) => Promise<MergedTaskClose>} closeMergedTask
 */

/**
 * @typedef {object} PrCiMonitorView
 * @property {string | null} [kind]
 * @property {string | null} [externalRef]
 * @property {number | null} [maxAttempts]
 * @property {string | null} [timeoutAt]
 * @property {boolean | null} [mergeOnGreen]
 */

/**
 * @typedef {object} PrCiMonitorHookDeps
 * @property {(companyId: string, issueId: string) => Promise<import('./types.js').PrCiCredential | null>} [resolveCredential]
 * @property {import('./types.js').PrCiFetch} [fetch]
 * @property {(err: unknown, issueId: string) => void} [onCloseMergedTaskError]
 */

/**
 * @typedef {{ outcome: "rescheduled", nextCheckAt: string }
 *   | { outcome: "wake", wakeContext: { prCi: import('./types.js').PrCiWakeContext, wakeCommentId?: string, wakeCommentIds?: string[] } }
 *   | { outcome: "merged", prCi: import('./types.js').PrCiWakeContext, commentId: string | null }
 * } PrCiEvaluation
 */

/**
 * @param {PrCiMonitorPort} port
 * @param {PrCiMonitorHookDeps} [deps]
 */
export function createPrCiMonitorHook(port, deps = {}) {
  const resolveCredential = deps.resolveCredential
    ?? ((/** @type {string} */ companyId, /** @type {string} */ issueId) =>
      resolvePrCiCredential(companyId, issueId, port.credentialSources()));

  /** @param {PrCiMonitorView | null | undefined} monitor */
  function isPrCiMonitor(monitor) {
    return monitor?.kind === GITHUB_PR_CHECKS_MONITOR_KIND;
  }

  /**
   * Evaluate a claimed monitor. Returns `null` for monitors that are not PR CI
   * monitors, so the upstream path runs unchanged.
   * @param {ClaimedMonitorRow} claimed
   * @param {{
   *   monitor: PrCiMonitorView | null,
   *   nextAttemptCount: number,
   *   scheduledAtIso: string,
   *   now: Date,
   *   activitySource: "manual" | "scheduled",
   *   claimCondition: unknown,
   * }} input
   * @returns {Promise<PrCiEvaluation | null>}
   */
  async function evaluate(claimed, input) {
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
      }).catch((/** @type {unknown} */ err) => {
        deps.onCloseMergedTaskError?.(err, claimed.id);
        return /** @type {MergedTaskClose} */ ({ closed: false, reason: "closing the task failed" });
      });
      const context = close.closed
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
