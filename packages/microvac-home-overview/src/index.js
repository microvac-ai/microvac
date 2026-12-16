// @ts-check
/**
 * Host face of the `home-overview` plugin: nothing to configure or start.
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

export const name = "@microvac/plugin-home-overview";

export const Config = z.object({});

export function apply() {}
