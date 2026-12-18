// @ts-check
/**
 * Host face of the `publications` plugin (ADR 0037, MON-1838): the backend
 * (service, routes, schemas, due-wake scan — `server/src/microvac/
 * publications/`) answers only while this plugin runs, same as the sales
 * plugin's desk. Its `publicationsPort` is opened in this context, so
 * `activatePublications()` runs only while the plugin does; the routes
 * answer 404 and the due-wake scan skips its pass while it is off.
 * Its client face (`src/client.tsx`, built into `lib/client.js`) provides
 * the Publications page and its sidebar entry through the `publications`
 * page slot (ADR 0009/0010). Disabled by default (MON-1835): not in
 * `DEFAULT_ENTRIES` (`server/src/microvac/kernel/start.ts`), so a new
 * instance ships without it; an instance enables it in Settings > Plugins to
 * get the Publications page, its sidebar entry, and the backend behind it.
 * `/publications` redirects to `/decisions` and the routes answer 404 while
 * the plugin is off; scheduled publications already stored are kept either
 * way (an outage of the plugin never drops data, only read/write access).
 *
 *     # microvac.yml
 *     - id: publications
 *       name: "@microvac/plugin-publications"
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-publications";

export const Config = z.object({});

export const inject = ["microvacPorts"];

/**
 * @typedef {{ activate(): () => void }} PublicationsPortHandle
 * @typedef {{
 *   microvacPorts: { open(name: "publicationsPort"): PublicationsPortHandle },
 *   effect(start: () => () => void, label?: string): unknown,
 * }} PublicationsContext
 */

/** @param {PublicationsContext} ctx */
export function apply(ctx) {
  // The port is opened in the plugin's context: it runs only while the plugin does.
  const publications = ctx.microvacPorts.open("publicationsPort");
  ctx.effect(() => publications.activate(), "publications/activate");
}
