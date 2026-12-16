// @ts-check
/**
 * Microvac plugin: watch plan (ADR 0037, MON-1834). A trusted, in-process,
 * bundled plugin — off by default, on for Antoine's instance.
 *
 * Scaffold tranche (MON-1834 part 1 of a sequenced migration; see the
 * issue's plan comment for the following tranches): this host face only
 * marks the plugin active, opening `watchPlanPort` through the kernel's
 * `microvacPorts` registry (MON-1837: the port starts and stops with this
 * plugin), so Settings > Plugins can list and toggle it. The engine, its
 * routes and the `watch_plan` monitor-registry registration still live in
 * the core (`server/src/microvac/watch-plan/*`) and move here in the next
 * tranches. Default-template substitution follows this toggle: when off,
 * `monitor-pr` remains a simple PR CI monitor. Existing plans and routes still
 * run from core until their lifecycle is moved behind the plugin.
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
