// `@microvac/plugin-probe-monitors` (ADR 0032, MON-1846, suite of MON-1841):
// the plugin's host face opens this port in its own Cordis context, so the
// three probe monitor kinds (`http_content_match`, `github_workflow_run`,
// `external_service`) are dispatchable only while the plugin runs. The
// decision logic itself (`decide.ts`, `http-probe.ts`, `github-workflow.ts`)
// stays in core: `server/src/microvac/watch-plan/*` imports `decideProbeMonitor`
// and `classifyWorkflowRun` from it directly (MON-1834), and moving those
// files would force editing watch-plan files, which this ticket must not
// touch. Only the *registration* (this file, replacing the unconditional
// calls that used to live in `monitor-registry-builtins.ts` and
// `services/heartbeat/scheduling.ts`) is plugin-gated.
//
// `heartbeat/scheduling.ts` calls `attachProbeMonitorsDatabase(db)` once,
// unconditionally, at construction (same as `sales`/`task-routing`'s
// `attachSalesDatabase`/`attachTaskRoutingDatabase`): this only hands the port
// a database reference, it registers nothing by itself. Docs:
// `docs/microvac/probe-monitors.md`.

import type { Context } from "@deepseek-ai/cordis";
import type { Db } from "@paperclipai/db";
import { GITHUB_WORKFLOW_RUN_MONITOR_KIND, HTTP_CONTENT_MATCH_MONITOR_KIND } from "@paperclipai/shared";
import { registerMonitorKind, unregisterMonitorKind, onMonitorDatabaseAttached, type MonitorKindDefinition } from "../monitor-registry.js";
import { displayableProbeMonitorExternalRef, EXTERNAL_SERVICE_MONITOR_KIND, PROBE_MONITOR_PLUGIN_KINDS } from "./policy.js";
import { createProbeMonitorHook, type ProbeMonitorHook } from "./scheduler-hook.js";

// Re-exported for existing importers (e.g. port.test.ts); lives in policy.ts
// so `setup-supertest.ts` can depend on it without pulling in this file's
// `scheduler-hook.js` import (see the comment on policy.ts, MON-1886).
export { PROBE_MONITOR_PLUGIN_KINDS };

function probeMonitorDefinitions(hook: Pick<ProbeMonitorHook, "evaluate">): MonitorKindDefinition[] {
  const probeDefinition = (kind: string): MonitorKindDefinition => ({
    kind,
    evaluate: (claimed, input) =>
      hook.evaluate(claimed, {
        ...input,
        monitor: input.monitor as Parameters<ProbeMonitorHook["evaluate"]>[1]["monitor"],
      }),
    pendingSkipReason: "probe_pending",
    redactExternalRef: (value, k) => displayableProbeMonitorExternalRef(k, value),
  });
  return [
    probeDefinition(HTTP_CONTENT_MATCH_MONITOR_KIND),
    probeDefinition(GITHUB_WORKFLOW_RUN_MONITOR_KIND),
    {
      kind: EXTERNAL_SERVICE_MONITOR_KIND,
      // `dispatchClaimedIssueMonitor` wakes an `external_service` monitor
      // directly; it never asks a hook to evaluate it (no automated check
      // exists for it).
      evaluate: async () => null,
      pendingSkipReason: "external_service_pending",
    },
  ];
}

let attachedDb: Db | null = null;
let attachListeners: (() => void)[] = [];

/** Called once by `heartbeat/scheduling.ts` with the server's database. */
export function attachProbeMonitorsDatabase(db: Db): void {
  attachedDb = db;
  for (const listener of attachListeners) listener();
}

// MON-1837: subscribes this port to the core's generic database attach
// point (`monitor-registry.ts`'s `attachMonitorDatabase`), so
// `heartbeat/scheduling.ts` no longer imports this module directly to hand
// it the database — same wiring as before, reached generically.
onMonitorDatabaseAttached(attachProbeMonitorsDatabase);

/**
 * The `probeMonitorsPort` the plugin opens in its own context: it lives while
 * the plugin runs. `register()` arms the three kinds now if the database is
 * already attached, or as soon as it is; its cleanup unregisters them (an
 * already-armed monitor row is untouched either way — only new dispatch and
 * new arm attempts are affected, see `assertMonitorKindAvailable` in
 * `services/issue-monitors.ts`).
 */
export class ProbeMonitorsPortService {
  constructor(_ctx: Context) {}

  register(): () => void {
    let registered = false;
    const doRegister = () => {
      if (registered || !attachedDb) return;
      registered = true;
      for (const definition of probeMonitorDefinitions(createProbeMonitorHook(attachedDb))) {
        registerMonitorKind(definition);
      }
    };
    doRegister();
    attachListeners.push(doRegister);
    return () => {
      attachListeners = attachListeners.filter((listener) => listener !== doRegister);
      if (registered) {
        for (const kind of PROBE_MONITOR_PLUGIN_KINDS) unregisterMonitorKind(kind);
      }
    };
  }
}

/** The `probeMonitorsPort` factory `microvacPorts` declares. */
export function probeMonitorsPort() {
  return (owner: Context) => new ProbeMonitorsPortService(owner);
}

/** Test-only: resets attachment state between suites. */
export function __resetProbeMonitorsPortForTests(): void {
  attachedDb = null;
  attachListeners = [];
}
