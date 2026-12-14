// @ts-check
/**
 * Host face of the `dashboard-classic` plugin: nothing to configure or start.
 * Its client face (`src/client.tsx`, built into `lib/client.js`) provides the
 * classic Dashboard page and its sidebar entry through the `dashboard` page
 * slot (ADR 0009). Disabled by default (MON-1634): not in
 * `DEFAULT_ENTRIES` (`server/src/microvac/kernel/start.ts`), so a new
 * instance ships without it; an instance enables it in Settings > Plugins to
 * get the Dashboard entry in the left menu back. `/dashboard` keeps working
 * either way: the page slot's fallback is the same Dashboard page.
 *
 *     # microvac.yml
 *     - id: dashboard-classic
 *       name: "@microvac/plugin-dashboard-classic"
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-dashboard-classic";

export const Config = z.object({});

export function apply() {}
