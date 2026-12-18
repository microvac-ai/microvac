// `@microvac/plugin-pr-ci-monitor` host face (MON-1852, ADR 0017, suite of
// MON-1845/MON-1851): the plugin's host face opens this port in its own
// Cordis context, so the `github_pr_checks` monitor kind is dispatchable
// only while this plugin runs — the same mechanism MON-1846 (ADR 0032) gave
// the three probe monitor kinds (`../probe-monitors/port.ts`, opened as
// `probeMonitorsPort`). The decision logic itself (`createPrCiMonitorHook`,
// `./scheduler-hook.ts`) stays wired from `services/heartbeat/scheduling.ts`'s
// single call per server start (same deps as before this ticket, no
// behavior change to the hook): that file now hands this port the built
// `MonitorKindDefinition` instead of calling `registerMonitorKind` directly.
//
// Turning the plugin off unregisters `github_pr_checks`: a new arm attempt
// on that kind is refused with a 422 (`assertMonitorKindAvailable`,
// `server/src/services/issue-monitors.ts`); an already-armed monitor keeps
// its stored row either way — it simply stops progressing while off, and
// resumes once the plugin is back on. See
// `docs/microvac/pr-ci-monitor.md#plugin-gating`.

import { GITHUB_PR_CHECKS_MONITOR_KIND } from "@paperclipai/shared";
import {
  registerMonitorKind,
  unregisterMonitorKind,
  onMonitorDatabaseAttached,
  attachMonitorCredentialResolver,
  PR_CI_CREDENTIAL_RESOLVER_KEY,
  type MonitorKindDefinition,
} from "../monitor-registry.js";
import { buildPrCiMonitorKindDefinition } from "../monitor-registry-builtins.js";
import { createPrCiMonitorHook, resolvePrCiCredential, defaultPrCiCredentialSources } from "./scheduler-hook.js";

let attachedDefinition: MonitorKindDefinition | null = null;
let attachListeners: (() => void)[] = [];

/**
 * Called once by `heartbeat/scheduling.ts` with the kind's
 * `MonitorKindDefinition`, built from the server's database (same hook as
 * before this ticket). Re-attaching replaces the definition the port arms
 * next, for tests that construct scheduling more than once.
 */
export function attachPrCiMonitorDefinition(definition: MonitorKindDefinition): void {
  attachedDefinition = definition;
  for (const listener of attachListeners) listener();
}

// MON-1837: builds this kind's own `MonitorKindDefinition`, and the
// watch-plan engine's `pr_ci` credential resolver (MON-1833), from the
// database itself, the instant `heartbeat/scheduling.ts` calls the core's
// generic `attachMonitorDatabase(db)` — no direct import of this module (or
// `./scheduler-hook.js`) from `scheduling.ts` anymore. Same hook and
// credential sources as before this ticket; no behavior change.
onMonitorDatabaseAttached((db) => {
  attachPrCiMonitorDefinition(buildPrCiMonitorKindDefinition({ prCiMonitor: createPrCiMonitorHook(db) }));
  attachMonitorCredentialResolver(PR_CI_CREDENTIAL_RESOLVER_KEY, (companyId, issueId) =>
    resolvePrCiCredential(companyId, issueId, defaultPrCiCredentialSources(db)),
  );
});

/**
 * The `prCiMonitorPort` the plugin opens in its own context: it lives while
 * the plugin runs. `register()` arms `github_pr_checks` now if the
 * definition is already attached, or as soon as it is; its cleanup
 * unregisters it (an already-armed monitor row is untouched either way —
 * only new dispatch and new arm attempts are affected, see
 * `assertMonitorKindAvailable` in `services/issue-monitors.ts`).
 */
export class PrCiMonitorPortService {
  register(): () => void {
    let registered = false;
    const doRegister = () => {
      if (registered || !attachedDefinition) return;
      registered = true;
      registerMonitorKind(attachedDefinition);
    };
    doRegister();
    attachListeners.push(doRegister);
    return () => {
      attachListeners = attachListeners.filter((listener) => listener !== doRegister);
      if (registered) unregisterMonitorKind(GITHUB_PR_CHECKS_MONITOR_KIND);
    };
  }
}

/** The `prCiMonitorPort` factory `microvacPorts` declares. */
export function prCiMonitorPort() {
  return () => new PrCiMonitorPortService();
}

/** Test-only: resets attachment state between suites. */
export function __resetPrCiMonitorPortForTests(): void {
  attachedDefinition = null;
  attachListeners = [];
}
