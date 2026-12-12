import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { heartbeatRuns, type Db } from "@paperclipai/db";
import { hasPendingRunCleanup } from "../execution-blocker.js";

/**
 * Durable reconciliation of an expired secondary-run cession (MON-1583).
 *
 * MON-1573 asks a secondary run to yield its instance slot by writing
 * `yield_deadline_at` (see secondary-run-yield.ts). Once that deadline has
 * passed, the run must stop and its work must continue in a fresh run,
 * without ever losing the continuation (stranding the work) or duplicating
 * it (running it twice). This module owns exactly that state machine; it
 * does not decide when to call it (the periodic coordinator) or how to turn
 * a seed into a live, dispatched run (the producer) — both are MON-1579's
 * integration responsibility. See "Interface for the parent" below.
 *
 * The state machine is entirely reconstructed from durable columns on the
 * run itself (plus the existing-run lookup keyed on the unique index), so it
 * survives a process restart with no in-memory state and tolerates being
 * called twice concurrently (double execution):
 *
 *   not_applicable / not_due   -- guard, no write
 *   -> intent recorded (resultJson.expiredSecondaryRunCession, CAS)   -- durable
 *      "intent before stop": the row below never records a stop was asked
 *      without this marker already being durable, so a crash between the
 *      two never loses the fact that this run owes a continuation.
 *   -> stop requested (delegated to `deps.requestStop`, only if not
 *      already requested)                                             -- stop_requested
 *   -> stop/workspace cleanup not settled yet (hasPendingRunCleanup)   -- awaiting_settlement
 *   -> settled, no continuation row exists yet                        -- continuation_ready (+ seed)
 *   -> a continuation row already exists for this predecessor          -- already_produced
 *
 * Interface for the parent (MON-1579):
 * - Call `reconcileExpiredSecondaryRunCession` for one secondary run at a
 *   time, on whatever cadence the coordinator chooses; this module adds no
 *   polling of its own.
 * - `deps.requestStop` MUST be idempotent (pass the existing
 *   `cancelRunInternal`): this module calls it at most once per
 *   not-yet-terminal observation, but a concurrent call, or a retry after a
 *   crash, can call it again for the same run.
 * - On `continuation_ready`, the parent inserts one `heartbeat_runs` row
 *   built from `seed`, in status `queued`. Insert it exactly as given
 *   (`retryOfRunId`/`scheduledRetryReason` included) so the unique index
 *   `heartbeat_runs_secondary_run_cession_continuation_uq` can do its job: a
 *   second, racing insert for the same predecessor fails with a unique
 *   violation instead of creating a duplicate continuation. On that
 *   violation (or on any other insert failure), call this function again —
 *   it recomputes the same seed from durable state (continuation failure /
 *   restart are both just "call again").
 * - This module never calls the wake queue, never notifies dispatch, and
 *   never produces the continuation row itself: the parent owns that insert
 *   and whatever makes the new run actually run.
 * - This module never touches a primary run (`not_applicable`) and never
 *   acts before `yieldDeadlineAt` (`not_due`): MON-1562/1573 own that
 *   decision.
 */

export const EXPIRED_SECONDARY_RUN_CESSION_SCHEMA = "paperclip.expired-secondary-run-cession.v1";
export const SECONDARY_RUN_YIELD_CESSION_RETRY_REASON = "secondary_run_yield_cession";

const HEARTBEAT_RUN_TERMINAL_STATUSES = new Set(["succeeded", "failed", "timed_out", "cancelled"]);

type HeartbeatRunRow = typeof heartbeatRuns.$inferSelect;

export interface ExpiredSecondaryRunCessionSeed {
  companyId: string;
  agentId: string;
  scopeKind: "company" | "issue";
  issueId: string | null;
  nativeIssueId: string | null;
  invocationSource: string;
  slotClass: "primary";
  retryOfRunId: string;
  scheduledRetryReason: typeof SECONDARY_RUN_YIELD_CESSION_RETRY_REASON;
  continuationAttempt: number;
  contextSnapshot: Record<string, unknown>;
}

export type ExpiredSecondaryRunCessionOutcome =
  | { kind: "not_applicable" }
  | { kind: "not_due"; deadlineAt: Date }
  | { kind: "stop_requested" }
  | { kind: "awaiting_settlement" }
  | { kind: "already_produced"; continuationRunId: string }
  | { kind: "continuation_ready"; intentId: string; seed: ExpiredSecondaryRunCessionSeed };

export interface ExpiredSecondaryRunCessionDependencies {
  /** Idempotent stop request (production: the existing `cancelRunInternal`). */
  requestStop(run: HeartbeatRunRow, reason: string): Promise<void>;
}

function isIntentMarker(value: unknown): value is { schema: string; intentId: string } {
  return !!value && typeof value === "object"
    && (value as Record<string, unknown>).schema === EXPIRED_SECONDARY_RUN_CESSION_SCHEMA
    && typeof (value as Record<string, unknown>).intentId === "string";
}

function recordedIntentId(run: Pick<HeartbeatRunRow, "resultJson">): string | null {
  const marker = (run.resultJson as Record<string, unknown> | null)?.expiredSecondaryRunCession;
  return isIntentMarker(marker) ? marker.intentId : null;
}

function isStopAlreadyRequested(run: Pick<HeartbeatRunRow, "resultJson">): boolean {
  const cancellation = (run.resultJson as Record<string, unknown> | null)?.executionCancellation;
  return !!cancellation && typeof cancellation === "object" && "state" in cancellation;
}

async function readRun(db: Db, companyId: string, id: string): Promise<HeartbeatRunRow | undefined> {
  const [row] = await db.select().from(heartbeatRuns)
    .where(and(eq(heartbeatRuns.id, id), eq(heartbeatRuns.companyId, companyId)));
  return row;
}

/** CAS: records the intent only if absent, so a race never overwrites it or loses it. */
async function recordContinuationIntent(db: Db, run: HeartbeatRunRow, now: Date): Promise<string> {
  const existing = recordedIntentId(run);
  if (existing) return existing;
  const intentId = randomUUID();
  const marker = { schema: EXPIRED_SECONDARY_RUN_CESSION_SCHEMA, intentId, recordedAt: now.toISOString() };
  const updated = await db.update(heartbeatRuns)
    .set({
      resultJson: sql`coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb)
        || ${JSON.stringify({ expiredSecondaryRunCession: marker })}::jsonb`,
      updatedAt: now,
    })
    .where(and(
      eq(heartbeatRuns.id, run.id),
      eq(heartbeatRuns.companyId, run.companyId),
      sql`not (coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb) ? 'expiredSecondaryRunCession')`,
    ))
    .returning({ id: heartbeatRuns.id });
  if (updated.length === 1) return intentId;
  // Lost the race: another caller (or an earlier pass) already recorded it.
  const fresh = await readRun(db, run.companyId, run.id);
  const freshIntentId = fresh ? recordedIntentId(fresh) : null;
  if (freshIntentId) return freshIntentId;
  throw new Error(`expired-secondary-run-cession: could not record continuation intent for run ${run.id}`);
}

function buildContinuationSeed(run: HeartbeatRunRow, intentId: string): ExpiredSecondaryRunCessionSeed {
  const source = (run.contextSnapshot as Record<string, unknown> | null) ?? {};
  const {
    expiredSecondaryRunCession: _intentMarker,
    executionCancellation: _cancellation,
    startupCancellation: _startupCancellation,
    ...forwardedContext
  } = source;
  return {
    companyId: run.companyId,
    agentId: run.agentId,
    scopeKind: run.scopeKind as "company" | "issue",
    issueId: run.issueId,
    nativeIssueId: run.nativeIssueId,
    invocationSource: run.invocationSource,
    slotClass: "primary",
    retryOfRunId: run.id,
    scheduledRetryReason: SECONDARY_RUN_YIELD_CESSION_RETRY_REASON,
    continuationAttempt: (run.continuationAttempt ?? 0) + 1,
    contextSnapshot: { ...forwardedContext, expiredSecondaryRunCessionIntentId: intentId },
  };
}

export async function reconcileExpiredSecondaryRunCession(
  db: Db,
  deps: ExpiredSecondaryRunCessionDependencies,
  run: HeartbeatRunRow,
  now: Date = new Date(),
): Promise<ExpiredSecondaryRunCessionOutcome> {
  if (run.slotClass !== "secondary" || !run.yieldDeadlineAt) return { kind: "not_applicable" };
  if (run.yieldDeadlineAt.getTime() > now.getTime()) return { kind: "not_due", deadlineAt: run.yieldDeadlineAt };

  const [existingContinuation] = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, run.companyId),
    eq(heartbeatRuns.retryOfRunId, run.id),
    eq(heartbeatRuns.scheduledRetryReason, SECONDARY_RUN_YIELD_CESSION_RETRY_REASON),
  ));
  if (existingContinuation) return { kind: "already_produced", continuationRunId: existingContinuation.id };

  const intentId = await recordContinuationIntent(db, run, now);
  const current = await readRun(db, run.companyId, run.id);
  if (!current) return { kind: "not_applicable" };

  if (!HEARTBEAT_RUN_TERMINAL_STATUSES.has(current.status)) {
    if (!isStopAlreadyRequested(current)) await deps.requestStop(current, "secondary_run_yield_cession_deadline");
    return { kind: "stop_requested" };
  }

  if (await hasPendingRunCleanup(db, current.companyId, current.id)) return { kind: "awaiting_settlement" };

  return { kind: "continuation_ready", intentId, seed: buildContinuationSeed(current, intentId) };
}
