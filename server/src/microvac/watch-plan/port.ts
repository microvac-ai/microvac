/**
 * The server side of the `watch-plan` plugin (Microvac ADR 0037, MON-1834,
 * MON-1880).
 *
 * This port now owns the `watch_plan` monitor-registry registration
 * (`server/src/microvac/monitor-registry.ts`): `services/heartbeat/
 * scheduling.ts` builds the engine's `MonitorKindDefinition` (same deciders,
 * credentials and paused-plan poller as before — no behavior change to the
 * check logic itself) and hands it to `attachWatchPlanEngine` instead of
 * calling `registerMonitorKind` directly. The definition is only ever
 * registered in the core dispatch registry while BOTH are true: the plugin's
 * effect is running (`serveWatchPlanPlugin`) and the engine has attached its
 * definition (`attachWatchPlanEngine`). The two can start and stop in either
 * order — the legacy server (scheduling.ts) and the loader's plugin tree
 * (`microvac.yml`) start without awaiting each other (`kernel/start.ts`) — so
 * each side only flips its own flag and calls `syncRegistration`, which
 * registers or unregisters based on both flags' current state. A plugin
 * restart (disable/enable) re-registers the same attached definition with no
 * data loss: existing watch plan rows are untouched, and the next heartbeat
 * dispatch finds the kind again as soon as both sides are up.
 *
 * When the plugin is not running (off by default; on for Antoine's
 * instance), `watch_plan` is simply an unregistered kind: arming it is
 * refused by `executionPolicy.monitor.kind` validation (422, not a heartbeat
 * crash — see `packages/shared/src/constants.ts`), and `monitor-pr`'s default
 * template substitution stays off too (`default-template.ts` already checks
 * `activeWatchPlanPlugin()`). A plan armed while the plugin was running and
 * left in the database degrades to a plain monitor wake if the plugin later
 * stops (`getMonitorKindDefinition` returns `undefined`,
 * `services/heartbeat/scheduling.ts` falls back to the plain wake) — no
 * heartbeat crash either.
 *
 * The engine's template/proposal routes
 * (`server/src/microvac/watch-plan/microvac-watch-plan-template*.ts`, thin
 * re-exports at `server/src/routes/microvac-watch-plan-template*.ts`) and the
 * per-issue `/issues/:id/watch-plan` routes (`./issue-routes.ts`, registered
 * through this port with the core's existing access checks) all gate on
 * {@link activeWatchPlanPlugin}, returning 404 while the
 * plugin is stopped (MON-1902). `substituteDefaultWatchPlanTemplate` is
 * re-exported below so callers outside this module (the PATCH `issues`
 * handler) import the engine only through this port, not
 * `./default-template.js` directly; the function already no-ops unless the
 * plugin is active, so the guard was already correct — only the import path
 * changes.
 *
 * Opened through `microvacPorts` (MON-1837): the plugin's own context opens
 * `watchPlanPort`, so the port starts and stops with the plugin instead of
 * showing as a separate built-in row in Settings > Plugins.
 */

import type { Db } from "@paperclipai/db";
import { WATCH_PLAN_MONITOR_KIND } from "@paperclipai/shared";
import type { PrCiCredential } from "@microvac/plugin-pr-ci-monitor";
import type { MonitorKindDefinition } from "../monitor-registry.js";
import { registerMonitorKind } from "../monitor-registry.js";
import { createWatchPlanMonitorHook } from "./scheduler-hook.js";
import {
  createPrCiCheckDecider,
  createPrMergeCheckDecider,
  createWorkflowOnShaCheckDecider,
  createNpmVersionCheckDecider,
  createHttpContentMatchCheckDecider,
  createExternalServiceCheckDecider,
} from "./check-deciders.js";
import { createPausedPlanHeadPoller } from "./paused-plan-poll.js";

/**
 * Re-exported so other modules (`server/src/routes/issues.ts`'s PATCH
 * handler) reach the engine's default-template substitution only through
 * this port, instead of importing `./default-template.js` directly. See the
 * module doc above (MON-1902).
 */
export { substituteDefaultWatchPlanTemplate } from "./default-template.js";
export { registerWatchPlanIssueRoutes } from "./issue-routes.js";

let activeToken: symbol | null = null;
let attachedDefinition: MonitorKindDefinition | null = null;
let registeredFor: MonitorKindDefinition | null = null;
let unregisterCurrent: (() => void) | null = null;

/** Whether the watch-plan plugin is currently running. */
export function activeWatchPlanPlugin(): boolean {
  return activeToken !== null;
}

/** Registers (or re-registers) `attachedDefinition` while both sides are up; otherwise withdraws it. */
function syncRegistration(): void {
  const shouldBeRegistered = activeToken !== null && attachedDefinition !== null;
  if (shouldBeRegistered && registeredFor === attachedDefinition) return;
  if (unregisterCurrent) {
    unregisterCurrent();
    unregisterCurrent = null;
    registeredFor = null;
  }
  if (shouldBeRegistered && attachedDefinition) {
    unregisterCurrent = registerMonitorKind(attachedDefinition);
    registeredFor = attachedDefinition;
  }
}

/**
 * Supplies the watch-plan engine's monitor definition (`services/heartbeat/
 * scheduling.ts`, built once per server start). Registers it immediately if
 * the plugin is already running, and again on every later start; returns a
 * disposer that withdraws the definition (unregistering it first if it is
 * currently registered) — used by tests, and by a scheduling teardown, to
 * reset state between runs without leaking into the next one.
 */
export function attachWatchPlanEngine(definition: MonitorKindDefinition): () => void {
  attachedDefinition = definition;
  syncRegistration();
  return () => {
    if (attachedDefinition === definition) {
      attachedDefinition = null;
      syncRegistration();
    }
  };
}

/**
 * Marks the plugin active until the returned function runs (the plugin's
 * effect). Tokened like `serveSalesDesk`/`serveTaskRoutingDesk`, so a stale
 * stop from a previous start cannot clobber a later one.
 */
export function serveWatchPlanPlugin(): () => void {
  const token = Symbol("watch-plan-plugin");
  activeToken = token;
  syncRegistration();
  return () => {
    if (activeToken === token) {
      activeToken = null;
      syncRegistration();
    }
  };
}

/** The `watchPlanPort` the watch-plan plugin opens through `microvacPorts`: it lives while the plugin runs. */
export class WatchPlanPortService {
  serve(): () => void {
    return serveWatchPlanPlugin();
  }
}

/** The `watchPlanPort` factory `microvacPorts` declares. */
export function watchPlanPort() {
  return () => new WatchPlanPortService();
}

/**
 * Builds the watch-plan engine's `MonitorKindDefinition` (same check
 * deciders, paused-plan poller and credentials as the engine always had) and
 * attaches it through {@link attachWatchPlanEngine}, so the engine
 * construction itself — not just its registration — lives behind this port.
 *
 * `services/heartbeat/scheduling.ts` (MON-1834 tranche: no direct import of
 * `./scheduler-hook.js`, `./check-deciders.js` or `./paused-plan-poll.js`
 * outside this file) calls this once per server start with the PR CI
 * credential resolver it already builds for the `pr_ci_monitor` kind — the
 * same credential source `pr_ci`/`pr_merge`/`workflow_on_sha`/`npm_version`
 * checks always used, no behavior change.
 */
export function attachWatchPlanEngineFromDb(
  db: Db,
  resolveCredential: (companyId: string, issueId: string) => Promise<PrCiCredential | null>,
): () => void {
  const watchPlanMonitor = createWatchPlanMonitorHook(db, {
    checkDeciders: {
      pr_ci: createPrCiCheckDecider({ resolveCredential }),
      pr_merge: createPrMergeCheckDecider({ resolveCredential }),
      workflow_on_sha: createWorkflowOnShaCheckDecider({ resolveCredential }),
      npm_version: createNpmVersionCheckDecider({ resolveCredential }),
      http_content_match: createHttpContentMatchCheckDecider(),
      external_service: createExternalServiceCheckDecider(),
    },
    // MON-1785/MON-1787: keeps a paused plan polling its PR so a new commit
    // restarts it, or an external merge/close wakes the assignee again,
    // without a human re-arming it; this is also what keeps a paused plan
    // counted as a live wake path by the disposition guard
    // (`monitorKindCountsAsWakePath`, `services/recovery/issue-graph-liveness.ts`):
    // without a rearmed `monitorNextCheckAt`, a paused plan would look
    // indistinguishable from a dead monitor.
    pollPausedPlanHead: createPausedPlanHeadPoller({ resolveCredential }),
  });
  return attachWatchPlanEngine({
    kind: WATCH_PLAN_MONITOR_KIND,
    evaluate: (claimed, input) =>
      watchPlanMonitor.evaluate(claimed, {
        ...input,
        monitor: input.monitor as Parameters<typeof watchPlanMonitor.evaluate>[1]["monitor"],
      }),
    pendingSkipReason: "watch_plan_pending",
    mergedSkipReason: "watch_plan_passed",
    redactExternalRef: (value) => value,
  });
}
