// @ts-check
/**
 * Microvac plugin: watch plan (ADR 0037, MON-1834). A trusted, in-process,
 * bundled plugin — off by default, on for Antoine's instance.
 *
 * This host face opens `watchPlanPort` through the kernel's `microvacPorts`
 * registry (MON-1837: the port starts and stops with this plugin), so
 * Settings > Plugins can list and toggle it. The engine
 * (`server/src/microvac/watch-plan/*`: engine, scheduler-hook, check
 * deciders, templates, paused-plan poller), its routes (per-project
 * templates, per-issue `/issues/:id/watch-plan`, template proposals — all
 * gated 404 while stopped, MON-1902) and the `watch_plan` monitor-registry
 * registration (MON-1880) run behind this same port
 * (`server/src/microvac/watch-plan/port.ts`); `services/heartbeat/
 * scheduling.ts` and `routes/issues.ts` only ever import that port, never
 * the engine directly. Default-template substitution follows this toggle:
 * when off, `monitor-pr` remains a simple PR CI monitor and existing plans
 * degrade to a plain monitor wake with no data loss. The watch-plan
 * checklist (`@microvac/plugin-watch-plan-checklist`) couples its own
 * lifecycle to this plugin's active state (MON-1933).
 *
 *     # microvac.yml
 *     - id: watch-plan
 *       name: "@microvac/plugin-watch-plan"
 */
export const name = "@microvac/plugin-watch-plan";

export const inject = ["microvacPorts"];

/**
 * @typedef {{ serve(): () => void }} WatchPlanPortHandle
 * @typedef {{
 *   microvacPorts: { open(name: "watchPlanPort"): WatchPlanPortHandle },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} WatchPlanContext
 */

/** @param {WatchPlanContext} ctx */
export function apply(ctx) {
  const watchPlan = ctx.microvacPorts.open("watchPlanPort");
  ctx.effect(() => watchPlan.serve(), "watch-plan/plugin");
}
