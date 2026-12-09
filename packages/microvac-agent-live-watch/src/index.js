/**
 * Host face of the `agent-live-watch` plugin: purely client-side (it only
 * reads data the UI already has access to through the existing live
 * channel), so there is nothing to start server-side.
 */
export const name = "@microvac/plugin-agent-live-watch";
export function apply() {}
