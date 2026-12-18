// Monitor kind registry (ADR 0037, MON-1767): the core dispatch extension
// point. `heartbeat/scheduling.ts` looks up a claimed monitor's definition by
// `kind` instead of calling the PR CI and probe monitor hooks directly. A
// trusted, in-process Microvac plugin (bundled; never an isolated SDK plugin)
// registers its own kind the same way the four built-in kinds do.
//
// Registering a kind also opens `executionPolicy.monitor.kind` validation to it
// (`@paperclipai/shared`'s `registerMonitorKind`), and documents whether a live
// monitor of that kind counts as a wake path for the issue disposition guard
// (`services/recovery/issue-graph-liveness.ts`).

import type { SQL } from "drizzle-orm";
import {
  registerMonitorKind as openMonitorKindValidation,
  closeMonitorKindValidation,
} from "@paperclipai/shared";

export interface MonitorRegistryClaimedRow {
  id: string;
  companyId: string;
  executionPolicy: Record<string, unknown> | null;
}

export interface MonitorRegistryEvaluateInput {
  monitor: unknown;
  nextAttemptCount: number;
  scheduledAtIso: string;
  now: Date;
  activitySource: "manual" | "scheduled";
  claimCondition: SQL | undefined;
}

export type MonitorRegistryEvaluation =
  | { outcome: "rescheduled"; nextCheckAt: string }
  | {
      outcome: "wake";
      wakeContext: Record<string, unknown>;
      /**
       * MON-1785: keep the monitor alive past this wake instead of clearing it
       * (the normal behavior for every other kind). Dispatch re-arms
       * `monitorNextCheckAt` to this time atomically with the wake, so a
       * paused watch plan keeps polling its PR for invalidation.
       */
      rearm?: { nextCheckAt: string };
    }
  /** Only a kind whose `mergedSkipReason` is set may return this (MON-1665). */
  | { outcome: "merged"; [key: string]: unknown };

export interface MonitorKindDefinition {
  /** The `executionPolicy.monitor.kind` value this definition owns. */
  kind: string;
  /**
   * Runs the monitor's check for a claimed task: reschedules a pending result,
   * or returns the final wake (or merge) outcome. The scheduler's claim guard
   * still applies: `evaluate` must use `input.claimCondition` for any write.
   */
  evaluate: (
    claimed: MonitorRegistryClaimedRow,
    input: MonitorRegistryEvaluateInput,
  ) => Promise<MonitorRegistryEvaluation | null>;
  /** `dispatchClaimedIssueMonitor`'s skip reason while this kind reschedules. */
  pendingSkipReason: string;
  /** Only for a kind whose `evaluate` can return `merged` (MON-1665). */
  mergedSkipReason?: string;
  /**
   * Redacts `executionPolicy.monitor.externalRef` for a viewer who is not the
   * monitor's owner. Return the displayable value, or `null`/`undefined` to
   * redact it (the caller then shows `REDACTED_ISSUE_MONITOR_EXTERNAL_REF`).
   * Omit to always redact a non-empty value.
   */
  redactExternalRef?: (value: string, kind: string) => string | null | undefined;
  /**
   * Whether a live (unconsumed or scheduled) monitor of this kind counts as a
   * wake path for the issue disposition guard. Defaults to `true`, matching
   * every kind's behavior before this registry existed.
   */
  countsAsWakePath?: boolean;
}

const registry = new Map<string, MonitorKindDefinition>();

/**
 * Register (or replace) a monitor kind's definition in the core dispatch
 * registry. Returns a disposer that withdraws this exact definition: it is a
 * no-op if a later `registerMonitorKind` call for the same `kind` has since
 * replaced it (so an earlier registration's teardown can never clobber a
 * newer one — the same guard `serveSalesDesk`/`serveWatchPlanPlugin` apply to
 * a plugin's own active handle).
 */
export function registerMonitorKind(definition: MonitorKindDefinition): () => void {
  registry.set(definition.kind, definition);
  openMonitorKindValidation(definition.kind);
  return () => {
    if (registry.get(definition.kind) === definition) {
      registry.delete(definition.kind);
      closeMonitorKindValidation(definition.kind);
    }
  };
}

export function getMonitorKindDefinition(kind: string): MonitorKindDefinition | undefined {
  return registry.get(kind);
}

export function listMonitorKindDefinitions(): MonitorKindDefinition[] {
  return [...registry.values()];
}

/** Disposition guard helper: defaults to `true` for an unregistered kind. */
export function monitorKindCountsAsWakePath(kind: string | null | undefined): boolean {
  if (!kind) return true;
  return registry.get(kind)?.countsAsWakePath ?? true;
}

/**
 * Removes a registered kind from the core dispatch registry (MON-1846): a
 * disableable plugin calls this when it stops, so the scheduler no longer
 * evaluates its kind(s). This does not touch `executionPolicy.monitor.kind`
 * validation (`@paperclipai/shared`'s registry is append-only by design) and
 * does not clear an already-armed monitor row: it only stops dispatch from
 * finding a definition for it, which `assertMonitorKindAvailable`
 * (`services/issue-monitors.ts`) uses to refuse arming a new one.
 */
export function unregisterMonitorKind(kind: string): void {
  registry.delete(kind);
}

/** @deprecated use `unregisterMonitorKind`; kept so existing suites do not need to change. */
export const __unregisterMonitorKindForTests = unregisterMonitorKind;
