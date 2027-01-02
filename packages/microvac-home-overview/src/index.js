// @ts-check
/**
 * Host face of the `home-overview` plugin. It owns the subjects of each company
 * (ADR 0048): the rules in `domain/`, the state in `desk.js`, the routes in
 * `routes.js`. It uses the core only through `corePort` (ADR 0044).
 * Its client face (`src/client.tsx`, built into `lib/client.js`) provides the
 * macro overview home page (and its All companies block) through the `home`
 * page slot (ADR 0009). Enabled by default (MON-1843, ADR 0040, revising ADR
 * 0035): it is in `DEFAULT_ENTRIES` (`server/src/microvac/kernel/start.ts`),
 * so a new instance ships with the macro overview as home. Disabling it in
 * Settings > Plugins falls back to the classic Dashboard: the page slot's
 * fallback (`App.tsx`, `MicrovacCompanyOutlet.tsx`), so `/home` (and
 * `/ALL-COMPANIES/home`) keep working either way. The aggregation's data
 * (`server/src/microvac/home-dashboard`) lives in the database and is
 * untouched by the plugin's own on/off state, so it comes back unchanged when
 * the plugin is re-enabled.
 *
 *     # microvac.yml
 *     - id: home-overview
 *       name: "@microvac/plugin-home-overview"
 */
import z from "@deepseek-ai/schemastery";
import { SubjectDesk } from "./desk.js";
import { subjectRoutes } from "./routes.js";

export const name = "@microvac/plugin-home-overview";

export const Config = z.object({});

export const inject = ["hooks", "microvacPorts"];

/**
 * @typedef {{
 *   hooks: { register(name: string, handler: any): unknown },
 *   microvacPorts: { open(name: "corePort"): {
 *     connect(needs: { secrets: readonly string[] }): import("./desk.js").SubjectPort,
 *     serve(routes: import("./routes.js").Route[]): () => void,
 *     taskWakeHandler(section: (wake: { companyId: string, root: { id: string, originKind: string } }) => Promise<string | null>): unknown,
 *   } },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} HomeContext
 */

/** @param {HomeContext} ctx */
export function apply(ctx) {
  const core = ctx.microvacPorts.open("corePort");
  const desk = new SubjectDesk(core.connect({ secrets: [] }));
  ctx.effect(() => core.serve(subjectRoutes(desk)), "home-overview/routes");
  ctx.hooks.register("issue.wakePrompt.sections", core.taskWakeHandler((wake) => desk.wakeSection(wake)));
}
