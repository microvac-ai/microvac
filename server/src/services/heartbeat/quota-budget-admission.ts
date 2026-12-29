import { and, eq, inArray, or } from "drizzle-orm";
import { agents, aiAccountQuotaReadings, budgetPolicies, heartbeatRuns, type Db } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { parseObject } from "../../adapters/utils.js";
import { AI_CONNECTION_POOL_WAIT_RETRY_REASON } from "../../modules/run-dispatch/index.js";
import {
  linkedQuotaAccounts,
  quotaCollectorIntervalMs,
  quotaReadingIsStale,
  quotaReadingStaleMs,
  type QuotaWindowKind,
} from "../ai-connection-quota-collector.js";
import type { ProviderLimitWaitDependencies } from "./provider-limit-wait.js";
import { DELIVERY_QUEUES, notifyDeliveryWork } from "../delivery-work-notifications.js";
import type { HermesQuotaAdapter } from "../../microvac/hermes-quota/adapter.js";
import {
  HERMES_LOCAL_ADAPTER_TYPE,
  hermesAgentQuotaReadings,
  hermesQuotaReadFailure,
  hermesQuotaPollIntervalMs,
  hermesQuotaReadingStaleMs,
} from "../../microvac/hermes-quota/readings.js";

/**
 * Quota-budget admission (MON-1660, part 3/4 of MON-1618, ADR 0031).
 *
 * A budget policy with `metric = quota_percent` thresholds the percent used
 * of the provider account window(s) an agent's run would draw on. Admission
 * reads the effective threshold per window (the agent's own policy, else its
 * company default — `budgetPolicies`) and the last collected reading for the
 * agent's linked account(s) (`ai-connection-quota-collector.ts`, MON-1659).
 * At or over any thresholded window: the run waits until that window's
 * reset, through the same deferral path as `provider-limit-wait.ts`. A
 * missing or stale reading holds the run fail-closed, with no reset to wait
 * for, so the recheck is bounded by the collector's own interval instead.
 *
 * A `hermes_local` agent has no AI connection: its readings come from Hermes
 * itself (`microvac/hermes-quota/readings.ts`, ADR 0041), matched by the
 * agent's Hermes profile and provider, and go stale after 15 minutes instead
 * of the collector's 10. A missing or stale Hermes reading also wakes the
 * Hermes quota poll, which sleeps while it has no concerned agent.
 *
 * Router-mode agents (`runtimeConfig.aiConnection.mode === "router"`) are
 * exempt here: the ADR requires the pool to skip over-threshold members and
 * wait only when every member is over, which is a routing-time decision in
 * `ai-connection-router.ts`, not a dispatch-time deferral. That part of the
 * ticket is tracked as a follow-up (router pool quota filtering).
 */

type HeartbeatRun = typeof heartbeatRuns.$inferSelect;
type Agent = typeof agents.$inferSelect;

export type QuotaBudgetThresholds = Map<QuotaWindowKind, number>;

export type QuotaBudgetReading = {
  windowKind: QuotaWindowKind;
  usedPercent: number;
  observedAt: Date;
  resetsAt: Date | null;
};

export type QuotaBudgetVerdict =
  | { admissible: true }
  | { admissible: false; reason: "quota_budget_unknown" | "quota_budget_stale" }
  | { admissible: false; reason: "quota_budget_at_threshold"; windowKind: QuotaWindowKind; resetsAt: Date };

/**
 * Reads the effective quota_percent threshold per window for one agent: its
 * own policy replaces the company default for that window (ADR 0031); a
 * window with neither carries no threshold and is not checked.
 */
export async function effectiveQuotaThresholds(db: Db, companyId: string, agentId: string): Promise<QuotaBudgetThresholds> {
  const rows = await db
    .select({ scopeType: budgetPolicies.scopeType, windowKind: budgetPolicies.windowKind, amount: budgetPolicies.amount })
    .from(budgetPolicies)
    .where(and(
      eq(budgetPolicies.companyId, companyId),
      eq(budgetPolicies.metric, "quota_percent"),
      eq(budgetPolicies.isActive, true),
      or(
        and(eq(budgetPolicies.scopeType, "company"), eq(budgetPolicies.scopeId, companyId)),
        and(eq(budgetPolicies.scopeType, "agent"), eq(budgetPolicies.scopeId, agentId)),
      ),
    ));
  const thresholds: QuotaBudgetThresholds = new Map();
  for (const row of rows.filter((r) => r.scopeType === "company")) thresholds.set(row.windowKind as QuotaWindowKind, row.amount);
  for (const row of rows.filter((r) => r.scopeType === "agent")) thresholds.set(row.windowKind as QuotaWindowKind, row.amount);
  return thresholds;
}

/** The agent's linked AI account(s) last reading per window, most recent first on overlap. */
export async function agentQuotaReadings(db: Db, agentId: string): Promise<QuotaBudgetReading[]> {
  const links = (await linkedQuotaAccounts(db)).filter((l) => l.agentId === agentId);
  if (links.length === 0) return [];
  const connectionIds = [...new Set(links.map((l) => l.connectionId))];
  const grantIds = new Set(links.map((l) => l.grantId));
  const rows = await db
    .select()
    .from(aiAccountQuotaReadings)
    .where(inArray(aiAccountQuotaReadings.connectionId, connectionIds));
  const byWindow = new Map<QuotaWindowKind, QuotaBudgetReading>();
  for (const row of rows) {
    if (!grantIds.has(row.grantId)) continue;
    const existing = byWindow.get(row.windowKind as QuotaWindowKind);
    if (!existing || row.observedAt.getTime() > existing.observedAt.getTime()) {
      byWindow.set(row.windowKind as QuotaWindowKind, {
        windowKind: row.windowKind as QuotaWindowKind,
        usedPercent: row.usedPercent,
        observedAt: row.observedAt,
        resetsAt: row.resetsAt,
      });
    }
  }
  return [...byWindow.values()];
}

/**
 * The pure verdict: every thresholded window needs a fresh reading under its
 * threshold. No threshold at all admits (no quota budget configured). A
 * missing or stale reading on any thresholded window is fail-closed
 * (ADR 0031): the run is held even if another window would pass. Among
 * windows at or over their threshold, the one that resets soonest is
 * reported, since the deferral reschedules a recheck at that time and a
 * still-violating window then defers again with its own reset.
 */
export function quotaBudgetVerdict(input: {
  thresholds: QuotaBudgetThresholds;
  readings: readonly QuotaBudgetReading[];
  now: Date;
  staleMs?: number;
}): QuotaBudgetVerdict {
  if (input.thresholds.size === 0) return { admissible: true };
  const staleMs = input.staleMs ?? quotaReadingStaleMs();
  const byWindow = new Map(input.readings.map((r) => [r.windowKind, r] as const));
  let atThreshold: { windowKind: QuotaWindowKind; resetsAt: Date } | null = null;
  for (const [windowKind, threshold] of input.thresholds) {
    const reading = byWindow.get(windowKind);
    if (!reading) return { admissible: false, reason: "quota_budget_unknown" };
    if (quotaReadingIsStale(reading.observedAt, input.now, staleMs)) return { admissible: false, reason: "quota_budget_stale" };
    if (reading.usedPercent >= threshold) {
      // Over threshold with no reported reset cannot be scheduled to clear on
      // its own: treat it like an unknown reading rather than wait forever.
      if (!reading.resetsAt) return { admissible: false, reason: "quota_budget_unknown" };
      if (!atThreshold || reading.resetsAt.getTime() < atThreshold.resetsAt.getTime()) {
        atThreshold = { windowKind, resetsAt: reading.resetsAt };
      }
    }
  }
  if (atThreshold) return { admissible: false, reason: "quota_budget_at_threshold", ...atThreshold };
  return { admissible: true };
}

export type QuotaBudgetWaitDependencies = Pick<
  ProviderLimitWaitDependencies,
  "setRunStatusIfRunning" | "setWakeupStatus" | "appendRunEvent" | "scheduleBoundedRetryForRun" | "releaseIssueExecutionAndPromote" | "finalizeAgentStatus"
> & {
  /** Test seam for the Hermes quota binding (ADR 0041); defaults to the Hermes adapter. */
  hermesQuota?: HermesQuotaAdapter;
};

const HERMES_QUOTA_FAILURE_DESCRIPTIONS = {
  spawn_failed: "the quota command could not start",
  timeout: "the quota command timed out",
  output_too_large: "the quota command produced too much output",
  command_failed: "the quota command failed",
  account_failed: "an account quota request failed",
  invalid_output: "the quota command returned invalid output",
};

/** Holds new work while the agent's quota budget is at its threshold or unreadable. */
export function createQuotaBudgetWait(db: Db, deps: QuotaBudgetWaitDependencies) {
  const {
    setRunStatusIfRunning, setWakeupStatus, appendRunEvent, scheduleBoundedRetryForRun,
    releaseIssueExecutionAndPromote, finalizeAgentStatus, hermesQuota,
  } = deps;

  /**
   * Before any provider work, holds the run when its agent's quota budget is
   * at or over a thresholded window, or that window's reading is missing or
   * stale. The run in progress (if any) is never interrupted: only the
   * admission of a new run defers here, so a resuming or conversational run,
   * and an explicit manual retry, skip the check — mirroring
   * `deferRunForProviderLimit`. Router-mode agents are out of scope (see
   * module doc).
   */
  async function deferRunForQuotaBudget(
    run: HeartbeatRun,
    agent: Agent,
    options: { resumingAdmittedRun: boolean; conversation: boolean },
  ): Promise<boolean> {
    if (options.resumingAdmittedRun || options.conversation) return false;
    if (run.invocationSource === "on_demand" && run.triggerDetail === "manual") return false;
    if (parseObject(parseObject(agent.runtimeConfig).aiConnection).mode === "router") return false;
    const now = new Date();
    const thresholds = await effectiveQuotaThresholds(db, run.companyId, agent.id);
    if (thresholds.size === 0) return false;
    const hermes = agent.adapterType === HERMES_LOCAL_ADAPTER_TYPE;
    const staleMs = hermes ? hermesQuotaReadingStaleMs() : undefined;
    const readings = hermes
      ? await hermesAgentQuotaReadings(db, agent, now, { adapter: hermesQuota, staleMs })
      : await agentQuotaReadings(db, agent.id);
    const verdict = quotaBudgetVerdict({ thresholds, readings, now, staleMs });
    if (verdict.admissible) return false;
    if (hermes && verdict.reason !== "quota_budget_at_threshold") {
      // The poll may be asleep (e.g. this agent became concerned after its
      // last pass): a held run is a real consumer of a reading, so wake it.
      await db.transaction((tx) => notifyDeliveryWork(tx, DELIVERY_QUEUES.hermesQuotaPoll))
        .catch((err: unknown) => logger.warn({ err, runId: run.id }, "failed to wake the Hermes quota poll"));
    }

    const retryAt = verdict.reason === "quota_budget_at_threshold"
      ? verdict.resetsAt
      : new Date(now.getTime() + Math.max(1000, hermes ? hermesQuotaPollIntervalMs() : quotaCollectorIntervalMs()));
    const failure = hermes && verdict.reason !== "quota_budget_at_threshold" ? hermesQuotaReadFailure(agent, hermesQuota) : null;
    const message = verdict.reason === "quota_budget_at_threshold"
      ? `This agent's quota budget is at or over its threshold for its ${verdict.windowKind} window. Paperclip will try again after ${retryAt.toISOString()}; the run in progress, if any, keeps running.`
      : failure
      ? `This profile's latest quota read failed: ${HERMES_QUOTA_FAILURE_DESCRIPTIONS[failure]} (ADR 0031: fail-closed). Work is held until a fresh reading arrives.`
      : verdict.reason === "quota_budget_stale"
      ? `This agent's quota budget reading is too old to trust (ADR 0031: fail-closed). Work is held until a fresh reading arrives.`
      : hermes
      ? `This agent's quota budget has no reading from Hermes for its provider account (ADR 0031: fail-closed). Hermes must load the microvac-guard plugin and support \`hermes microvac quota\` (ADR 0041). Work is held until a reading arrives.`
      : `This agent's quota budget has no reading yet (ADR 0031: fail-closed). Work is held until a reading arrives.`;

    const cancelled = await setRunStatusIfRunning(run.id, "cancelled", {
      error: message, errorCode: "quota_budget_wait", finishedAt: now,
      resultJson: {
        executionRecovery: { kind: "ai_connection_wait", providerWorkStarted: false },
        quotaBudgetWait: {
          reason: verdict.reason,
          retryAt: retryAt.toISOString(),
          ...(verdict.reason === "quota_budget_at_threshold" ? { windowKind: verdict.windowKind, resetsAt: verdict.resetsAt.toISOString() } : {}),
          actionUrl: `/agents/${agent.id}/runtime`,
        },
        cancellation: {
          source: "control_plane", expected: true, initiator: { type: "system" },
          reason: "Waiting for the agent's quota budget to clear", recordedAt: now.toISOString(),
        },
        retryAt: retryAt.toISOString(),
      },
    });
    if (!cancelled.updated) return true;
    const deferred = cancelled.run ?? run;
    let scheduled = false;
    try {
      for (let attempt = 1; attempt <= 2 && !scheduled; attempt += 1) {
        try {
          const retry = await scheduleBoundedRetryForRun(deferred, agent, {
            now, retryReason: AI_CONNECTION_POOL_WAIT_RETRY_REASON, wakeReason: "quota_budget_retry",
            maxAttempts: (run.scheduledRetryAttempt ?? 0) + 1,
            delayMs: Math.max(1000, retryAt.getTime() - now.getTime() + 1000),
          });
          scheduled = retry.outcome === "scheduled";
          if (!scheduled) break;
        } catch (err) {
          logger.warn({ err, runId: run.id, attempt }, "failed to schedule the quota budget wait retry");
        }
      }
      await appendRunEvent(deferred, {
        eventType: "lifecycle", stream: "system", level: scheduled ? "info" : "warn",
        message: scheduled
          ? `Waiting to recheck the quota budget after ${retryAt.toISOString()} before starting work`
          : "Waiting for the quota budget to clear; this wake could not schedule its recheck and released the task",
        payload: { reason: verdict.reason, retryAt: retryAt.toISOString(), retryScheduled: scheduled },
      }).catch((err: unknown) => logger.warn({ err, runId: run.id }, "failed to record the quota budget wait"));
      await setWakeupStatus(run.wakeupRequestId, "cancelled", { finishedAt: now, error: message })
        .catch((err: unknown) => logger.warn({ err, runId: run.id }, "failed to settle the quota budget wakeup"));
    } finally {
      try {
        if (!scheduled) await releaseIssueExecutionAndPromote(deferred);
      } finally {
        await finalizeAgentStatus(run.agentId, "cancelled");
      }
    }
    return true;
  }

  return { deferRunForQuotaBudget };
}
