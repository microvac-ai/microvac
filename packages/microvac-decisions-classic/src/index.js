// @ts-check
/**
 * Host face of the `decisions-classic` plugin: nothing to configure or start.
 * Its client face (`src/client.ts`, built into `lib/client.js`) provides the
 * upstream Decisions page and interaction card through the page slots, so a
 * page shows exactly what upstream shows. Enable it instead of
 * `decisions-native` to get the upstream experience back.
 *
 *     # microvac.yml
 *     - id: decisions-classic
 *       name: "@microvac/plugin-decisions-classic"
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-decisions-classic";

export const Config = z.object({});

export function apply() {}
