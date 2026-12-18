// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): binds the database
// port to the plugin's decision-driven orchestration (MON-1851/MON-1872). The
// database and service access itself (git credentials, secrets, comments,
// activity log, execution policy, quality review, issue updates) stays here,
// behind `PrCiMonitorPort` (`./port.js`, the `SalesPort` pattern): it retains
// invariant ownership (transactions, company isolation, audit) per
// `rules/module-boundaries.mdc`. The orchestration itself
// (`createPrCiMonitorHook`'s `evaluate`) lives in the plugin as plain JS,
// unit-tested there without a database (`packages/microvac-pr-ci-monitor/test/scheduler-hook.test.ts`);
// this file only wires it to `db` for the server's convenience call sites.

import type { Db } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import {
  createPrCiMonitorHook as createHook,
  resolvePrCiCredential,
  type PrCiCredential,
  type PrCiFetch,
} from "@microvac/plugin-pr-ci-monitor";
import { databasePrCiMonitorPort, type PrCiCredentialSources, type PrCiMonitorPort } from "./port.js";

export { resolvePrCiCredential } from "@microvac/plugin-pr-ci-monitor";
export type { PrCiCredentialSources };

export interface PrCiMonitorHookDeps {
  /** Default: `resolvePrCiCredential` (the GitHub connection, then secrets, then the server env token). */
  resolveCredential?: (companyId: string, issueId: string) => Promise<PrCiCredential | null>;
  fetch?: PrCiFetch;
  /** Default: `databasePrCiMonitorPort(db)`. Tests inject a fake port. */
  port?: PrCiMonitorPort;
}

/** The production credential sources; the probe monitors reuse them. */
export function defaultPrCiCredentialSources(db: Db): PrCiCredentialSources {
  return databasePrCiMonitorPort(db).credentialSources();
}

export function createPrCiMonitorHook(db: Db, deps: PrCiMonitorHookDeps = {}) {
  const port = deps.port ?? databasePrCiMonitorPort(db);
  return createHook(port, {
    resolveCredential: deps.resolveCredential,
    fetch: deps.fetch,
    onCloseMergedTaskError: (err, issueId) => {
      logger.warn({ err, issueId }, "PR CI monitor merged the PR but could not close the task");
    },
  });
}

export type PrCiEvaluation = Awaited<ReturnType<ReturnType<typeof createHook>["evaluate"]>>;
export type PrCiMonitorHook = ReturnType<typeof createHook>;
