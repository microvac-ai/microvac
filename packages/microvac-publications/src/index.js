// @ts-check
/**
 * Host face of the `publications` plugin: nothing to configure or start.
 * Its client face (`src/client.tsx`, built into `lib/client.js`) provides the
 * Publications page and its sidebar entry through the `publications` page
 * slot (ADR 0009/0010). Disabled by default (MON-1835): not in
 * `DEFAULT_ENTRIES` (`server/src/microvac/kernel/start.ts`), so a new
 * instance ships without it; an instance enables it in Settings > Plugins to
 * get the Publications page and its sidebar entry. `/publications` redirects
 * to `/decisions` while the plugin is off; scheduled publications are kept
 * either way (the plugin owns only the page, not the data).
 *
 *     # microvac.yml
 *     - id: publications
 *       name: "@microvac/plugin-publications"
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-publications";

export const Config = z.object({});

export function apply() {}
