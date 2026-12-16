// @ts-check
/**
 * Secret requests plugin (ADR 0019, MON-1842): masked secret requests from
 * cards, bundled and toggleable from Settings > Plugins. Off, the kernel
 * never calls `apply`, so the `secretRequestPort` stays closed, the
 * `agent.run.secretScopeEnv` hook has no handler (a no-op for every run),
 * and the secret-request routes answer a clean conflict instead of
 * running — existing cards, scopes and bindings stay in the database and
 * work again as soon as the plugin runs.
 *
 *     # microvac.yml
 *     - id: secret-requests
 *       name: "@microvac/plugin-secret-requests"
 */

export const name = "@microvac/plugin-secret-requests";

/** @type {string[]} */
export const inject = ["hooks", "microvacPorts"];

/** @param {import("./host.d.ts").HostContext} ctx */
export function apply(ctx) {
  // Opened in the plugin's own context (MON-1837): it runs only while the plugin does.
  const port = ctx.microvacPorts.open("secretRequestPort");
  ctx.hooks.register("agent.run.secretScopeEnv", (value, context) => port.applyScopeEnv(value, context));
}
