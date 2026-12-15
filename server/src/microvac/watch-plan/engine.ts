// Watch plan engine (ADR 0037 / MON-1768): a pure state machine for the
// ordered list of checks a `watch_plan` monitor walks through. No I/O here —
// `scheduler-hook.ts` evaluates one check (GitHub, npm...), then calls this
// module to decide what happens to the plan. Kept pure so the sequencing,
// wake-only-on-trouble and invalidation rules are unit-tested without a
// database.
import type { WatchPlanCheckRecord, WatchPlanCheckStatus, WatchPlanStatus } from "@paperclipai/db";

export interface WatchPlanCheckSpec {
  type: string;
  params: Record<string, unknown>;
}

export interface WatchPlanState {
  status: WatchPlanStatus;
  currentCheckIndex: number;
  checks: WatchPlanCheckRecord[];
  outputs: Record<string, unknown>;
  headSha: string | null;
  pausedReason: string | null;
}

export type WatchPlanCheckDecision =
  | { outcome: "pending"; nextCheckAt: Date; note?: string }
  | { outcome: "passed"; outputs: Record<string, unknown>; note?: string }
  | { outcome: "failed"; reason: string };

export interface WatchPlanWakeReport {
  failedCheckIndex: number;
  failedCheckType: string;
  reason: string;
  /** Check types that had already passed before this failure (in order). */
  passedCheckTypes: string[];
}

export type WatchPlanAdvanceSignal =
  | { kind: "reschedule"; nextCheckAt: Date }
  | { kind: "plan_passed" }
  | { kind: "wake"; report: WatchPlanWakeReport };

export interface WatchPlanAdvanceResult {
  state: WatchPlanState;
  signal: WatchPlanAdvanceSignal;
}

function freshCheck(spec: WatchPlanCheckSpec, status: WatchPlanCheckStatus = "pending"): WatchPlanCheckRecord {
  return { type: spec.type, params: spec.params, status, outputs: null, attempts: [] };
}

/** Builds the initial state of a watch plan: running, pinned to its first check. */
export function initWatchPlan(specs: WatchPlanCheckSpec[]): WatchPlanState {
  if (specs.length === 0) throw new Error("A watch plan needs at least one check");
  return {
    status: "running",
    currentCheckIndex: 0,
    checks: specs.map((spec) => freshCheck(spec)),
    outputs: {},
    headSha: null,
    pausedReason: null,
  };
}

function withAttempt(check: WatchPlanCheckRecord, now: Date, decision: WatchPlanCheckDecision): WatchPlanCheckRecord {
  const attempt = decision.outcome === "failed"
    ? { at: now.toISOString(), outcome: "failed" as const, reason: decision.reason }
    : decision.outcome === "passed"
      ? { at: now.toISOString(), outcome: "passed" as const }
      : { at: now.toISOString(), outcome: "pending" as const, reason: decision.note };
  return { ...check, attempts: [...check.attempts, attempt] };
}

/**
 * Applies the decision of the currently active check to the plan. The caller
 * (`scheduler-hook.ts`) persists `result.state` and acts on `result.signal`:
 * reschedule the monitor, close the issue with no wake (`plan_passed`), or
 * wake the assignee with the report.
 */
export function advanceWatchPlan(state: WatchPlanState, decision: WatchPlanCheckDecision, now: Date): WatchPlanAdvanceResult {
  if (state.status !== "running") {
    throw new Error(`Cannot advance a watch plan in a terminal or paused status (${state.status})`);
  }
  const index = state.currentCheckIndex;
  const current = state.checks[index];
  if (!current) throw new Error(`Watch plan has no check at index ${index}`);
  const checks = [...state.checks];
  checks[index] = withAttempt(current, now, decision);

  if (decision.outcome === "pending") {
    return { state: { ...state, checks }, signal: { kind: "reschedule", nextCheckAt: decision.nextCheckAt } };
  }

  if (decision.outcome === "failed") {
    checks[index] = { ...checks[index]!, status: "failed" };
    const passedCheckTypes = checks.slice(0, index).map((c) => c.type);
    return {
      state: { ...state, checks, status: "paused", pausedReason: decision.reason },
      signal: {
        kind: "wake",
        report: { failedCheckIndex: index, failedCheckType: current.type, reason: decision.reason, passedCheckTypes },
      },
    };
  }

  // decision.outcome === "passed"
  checks[index] = { ...checks[index]!, status: "passed", outputs: decision.outputs };
  const outputs = { ...state.outputs, ...decision.outputs };
  const nextIndex = index + 1;
  if (nextIndex >= checks.length) {
    return { state: { ...state, checks, outputs, status: "passed" }, signal: { kind: "plan_passed" } };
  }
  return {
    state: { ...state, checks, outputs, currentCheckIndex: nextIndex },
    signal: { kind: "reschedule", nextCheckAt: now },
  };
}

export interface WatchPlanResetResult {
  state: WatchPlanState;
  reset: boolean;
}

/**
 * Pins the plan to a PR head SHA, resetting it to the first check whenever
 * the head changes (a new commit), even while paused (MON-1785). The caller
 * never wakes the assignee for a reset by itself.
 */
export function resetWatchPlanForNewHead(state: WatchPlanState, headSha: string): WatchPlanResetResult {
  if (state.headSha === headSha) return { state, reset: false };
  if (state.headSha === null) return { state: { ...state, headSha }, reset: false };
  const checks = state.checks.map((check) => ({ ...check, status: "pending" as const, outputs: null }));
  return {
    state: { ...state, headSha, checks, status: "running", currentCheckIndex: 0, outputs: {}, pausedReason: null },
    reset: true,
  };
}
