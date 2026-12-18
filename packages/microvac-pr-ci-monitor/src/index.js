// @ts-check
/**
 * Host face of the `pr-ci-monitor` plugin (Microvac ADR 0017, MON-1852,
 * suite of MON-1845/MON-1851). It owns no logic of its own: it only opens
 * the `prCiMonitorPort` the kernel declares (`server/src/microvac/kernel/start.ts`,
 * `server/src/microvac/pr-ci-monitor/registration-port.ts`) and keeps it
 * registering the `github_pr_checks` monitor kind in the core dispatch
 * registry for as long as this plugin runs. Turning the plugin off
 * unregisters it: a new arm attempt on that kind is then refused with a 422
 * (`assertMonitorKindAvailable`, `server/src/services/issue-monitors.ts`);
 * an already-armed monitor keeps its stored row either way, it simply stops
 * progressing while off, and resumes once the plugin is back on. See
 * `docs/microvac/pr-ci-monitor.md#plugin-gating`.
 *
 *     # microvac.yml
 *     - id: pr-ci-monitor
 *       name: "@microvac/plugin-pr-ci-monitor"
 */
export const name = "@microvac/plugin-pr-ci-monitor";

export const inject = ["microvacPorts"];

/**
 * @param {{
 *   microvacPorts: { open(name: string): { register(): () => void } },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} ctx
 */
export function apply(ctx) {
  const port = ctx.microvacPorts.open("prCiMonitorPort");
  ctx.effect(() => port.register(), "pr-ci-monitor/register");
}

// PR CI monitor policy and decision functions are imported by the server.
// Registration of the monitor kind itself is gated by the plugin host face
// above since MON-1852 (ADR 0017); these utilities are unaffected.
export * from "./agent-ci-guard.js";
export * from "./credential.js";
export * from "./decide.js";
export * from "./github.js";
export * from "./policy.js";
export * from "./scheduler-hook.js";
