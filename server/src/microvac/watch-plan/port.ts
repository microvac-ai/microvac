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
 * Still in the next tranches: the engine's routes
 * (`server/src/routes/microvac-watch-plan-template*.ts`) do not yet follow
 * the plugin lifecycle.
 *
 * Opened through `microvacPorts` (MON-1837): the plugin's own context opens
 * `watchPlanPort`, so the port starts and stops with the plugin instead of
 * showing as a separate built-in row in Settings > Plugins.
 */

import type { MonitorKindDefinition } from "../monitor-registry.js";
import { registerMonitorKind } from "../monitor-registry.js";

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
