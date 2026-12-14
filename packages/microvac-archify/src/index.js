// @ts-check
/**
 * Host face of the `archify` plugin (MON-1484): purely client-side. The
 * report routes already live in server core (`server/src/routes/archify-reports.ts`,
 * MON-1484 tranche "branchement HTTP"), scoped by `assertCompanyAccess`, so
 * this plugin only needs the client's Archify page — nothing to start
 * server-side.
 *
 *     # microvac.yml
 *     - id: archify
 *       name: "@microvac/plugin-archify"
 */
export const name = "@microvac/plugin-archify";
export function apply() {}
