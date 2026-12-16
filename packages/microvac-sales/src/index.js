// @ts-check
/**
 * Host face of the `sales` plugin (Microvac ADR 0022, company-os ADR 0027):
 * the sales of several products (Gumroad), campaign mandates validated by a
 * human, monthly quotas, and the publication tool guarded by the active
 * mandate. The domain lives here (`desk.js`, `guard.js`, `quotas.js`,
 * `attribution.js`, `providers.js`): the plugin builds its desk over the
 * server's sales port, opened in its own context (state file, vault, decision cards, runs, assets) and
 * hands it back, so the server's sales routes answer only while it runs.
 * The client face (`src/client.tsx`, built into `lib/client.js`) provides
 * the Sales page.
 *
 *     # microvac.yml
 *     - id: sales
 *       name: "@microvac/plugin-sales"
 */
import { SalesDesk } from "./desk.js";

export const name = "@microvac/plugin-sales";

export const inject = ["microvacPorts"];

/**
 * @typedef {{ port: import("./desk.js").SalesPort, serve(desk: SalesDesk): () => void }} SalesPortHandle
 * @typedef {{
 *   microvacPorts: { open(name: "salesPort"): SalesPortHandle },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} SalesContext
 */

/** @param {SalesContext} ctx */
export function apply(ctx) {
  // The port is opened in the plugin's context: it runs only while the plugin does.
  const sales = ctx.microvacPorts.open("salesPort");
  ctx.effect(() => sales.serve(new SalesDesk(sales.port)), "sales/desk");
}
