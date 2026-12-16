// Watch plan checklist read model (ADR 0037, MON-1818): shapes a
// `microvac_watch_plans` row into the `WatchPlanView` the task-page checklist
// plugin renders (`GET /api/issues/:id/watch-plan`). Pure mapping, no I/O —
// the route fetches the row and the issue's own `monitorNextCheckAt` column,
// then calls this.
import type { WatchPlanRow } from "@paperclipai/db";
import type { WatchPlanView } from "@paperclipai/shared";

/**
 * `nextCheckAt` reflects the issue's `monitor.nextCheckAt`, which only means
 * anything while the plan is still walking its checks: a `paused`, `passed`
 * or `failed` plan keeps whatever stale value the monitor column last held
 * (or none), so the view omits it outside `running` to avoid implying a
 * check is still scheduled.
 */
export function toWatchPlanView(row: WatchPlanRow, issueMonitorNextCheckAt: Date | null): WatchPlanView {
  return {
    status: row.status,
    currentCheckIndex: row.currentCheckIndex,
    checks: row.checks.map((check) => ({ type: check.type, status: check.status })),
    pausedReason: row.pausedReason,
    headSha: row.headSha,
    nextCheckAt: row.status === "running" && issueMonitorNextCheckAt ? issueMonitorNextCheckAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
