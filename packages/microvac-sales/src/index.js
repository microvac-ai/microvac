// @ts-check
/**
 * Host face of the `sales` plugin (Microvac ADR 0022, company-os ADR 0027):
 * the sales of several products (Gumroad), campaign mandates validated by a
 * human, monthly quotas, and the publication tool guarded by the active
 * mandate. The domain lives here (`desk.js`, `guard.js`, `quotas.js`,
 * `attribution.js`, `providers.js`): the plugin builds its desk over the
 * server's sales port (state file, vault, decision cards, runs, assets) and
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

export const inject = ["salesPort"];

/**
 * @typedef {{
 *   salesPort: { port: import("./desk.js").SalesPort, serve(desk: SalesDesk): () => void },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} SalesContext
 */

/** @param {SalesContext} ctx */
export function apply(ctx) {
  ctx.effect(() => ctx.salesPort.serve(new SalesDesk(ctx.salesPort.port)), "sales/desk");
}
