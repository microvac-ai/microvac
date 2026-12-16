// @ts-check
/**
 * Host face of the `watch-plan-templates` plugin (MON-1817, ADR 0037
 * "Templates"): nothing to configure or start. The CRUD API it edits
 * (`GET/POST/PATCH/DELETE /api/projects/:projectId/watch-plan-templates`)
 * is server-side, always mounted regardless of this plugin (MON-1769); this
 * plugin only adds the board's editor UI, through its client face
 * (`src/client.tsx`, built into `lib/client.js`) in the plugin settings slot.
 *
 *     # microvac.yml
 *     - id: watch-plan-templates
 *       name: "@microvac/plugin-watch-plan-templates"
 */
import z from "@deepseek-ai/schemastery";

export const name = "@microvac/plugin-watch-plan-templates";

export const Config = z.object({});

export function apply() {}
