// @ts-check
/**
 * Host face of the `floorplan` plugin (MON-1763): purely client-side. The
 * report routes already live in server core
 * (`server/src/routes/floorplan-reports.ts`), scoped by `assertCompanyAccess`,
 * so this plugin only needs the client's Floorplan page — nothing to start
 * server-side.
 *
 *     # microvac.yml
 *     - id: floorplan
 *       name: "@microvac/plugin-floorplan"
 */
export const name = "@microvac/plugin-floorplan";
export function apply() {}
