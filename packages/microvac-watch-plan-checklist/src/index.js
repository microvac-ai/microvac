/**
 * Host face of the `watch-plan-checklist` plugin: purely client-side (it only
 * reads `GET /api/issues/:id/watch-plan` through the host's own API client),
 * so there is nothing to start server-side.
 */
export const name = "@microvac/plugin-watch-plan-checklist";
export function apply() {}
