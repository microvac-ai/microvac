// @ts-check
/**
 * Host face of the `sales` plugin (Microvac ADR 0022, company-os ADR 0027):
 * the sales of several products (Gumroad), campaign mandates validated by a
 * human, monthly quotas, and the publication tool guarded by the active
 * mandate. The domain lives here (`desk.js`, `guard.js`, `quotas.js`,
 * `attribution.js`, `providers.js`) and so do its routes (`routes.js`). The
 * plugin uses the core only through `corePort` (ADR 0044), opened in its own
 * context: its routes answer only while it runs.
 * The client face (`src/client.tsx`, built into `lib/client.js`) provides
 * the Sales page.
 *
 *     # microvac.yml
 *     - id: sales
 *       name: "@microvac/plugin-sales"
 */
import { SalesDesk, SECRET_NAMES } from "./desk.js";
import { salesRoutes } from "./routes.js";

export const name = "@microvac/plugin-sales";

export const inject = ["microvacPorts"];

/**
 * @typedef {{
 *   connect(needs: { secrets: readonly string[] }): import("./desk.js").SalesPort,
 *   serve(routes: import("./routes.js").Route[]): () => void,
 * }} CorePortHandle
 * @typedef {{
 *   microvacPorts: { open(name: "corePort"): CorePortHandle },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} SalesContext
 */

/** @param {SalesContext} ctx */
export function apply(ctx) {
  const core = ctx.microvacPorts.open("corePort");
  const desk = new SalesDesk(core.connect({ secrets: Object.values(SECRET_NAMES).flat() }));
  ctx.effect(() => core.serve(salesRoutes(desk)), "sales/routes");
}
