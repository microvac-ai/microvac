// @ts-check
/**
 * Host face of the `probe-monitors` plugin (Microvac ADR 0032, MON-1846,
 * suite of MON-1841). It owns no logic of its own: it only opens the
 * `probeMonitorsPort` the kernel declares (`server/src/microvac/kernel/start.ts`,
 * `server/src/microvac/probe-monitors/port.ts`) and keeps it registering
 * the three probe monitor kinds — `http_content_match`, `github_workflow_run`,
 * `external_service` — in the core dispatch registry for as long as this
 * plugin runs. Turning the plugin off unregisters them: new arm attempts on
 * these kinds are then refused with a 422 (`assertMonitorKindAvailable`,
 * `server/src/services/issue-monitors.ts`); an already-armed monitor keeps
 * its stored row either way, it simply stops progressing while off, and
 * resumes once the plugin is back on. See `docs/microvac/probe-monitors.md`.
 *
 *     # microvac.yml
 *     - id: probe-monitors
 *       name: "@microvac/plugin-probe-monitors"
 */
export const name = "@microvac/plugin-probe-monitors";

export const inject = ["microvacPorts"];

/**
 * @param {{
 *   microvacPorts: { open(name: string): { register(): () => void } },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} ctx
 */
export function apply(ctx) {
  const port = ctx.microvacPorts.open("probeMonitorsPort");
  ctx.effect(() => port.register(), "probe-monitors/register");
}
