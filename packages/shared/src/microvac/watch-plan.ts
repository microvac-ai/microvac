/**
 * Watch plan monitor (ADR 0037, MON-1768): an issue monitor of kind
 * `watch_plan` walks an ordered list of checks (PR CI, merge, release
 * workflow on the merge SHA, npm version...) and wakes the assignee only when
 * one fails or times out. `executionPolicy.monitor.externalRef` holds the id
 * of the plugin-owned `microvac_watch_plans` row that carries the plan and
 * its checks; the kind is registered at runtime by the trusted in-process
 * `watch-plan` plugin through the core monitor-kind registry (MON-1767), not
 * listed in `ISSUE_EXECUTION_MONITOR_KINDS`.
 */
export const WATCH_PLAN_MONITOR_KIND = "watch_plan" as const;
