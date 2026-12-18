// Builds the `github_pr_checks` `MonitorKindDefinition`, through the same
// `evaluate` contract a trusted plugin uses. No behavior change for it:
// `evaluate` delegates to the existing `PrCiMonitorHook`, built from the same
// deps as before.
//
// Registration itself is plugin-gated since MON-1852 (ADR 0017, suite
// MON-1845/MON-1851): `services/heartbeat/scheduling.ts` hands this
// definition to `attachPrCiMonitorDefinition`
// (`./pr-ci-monitor/registration-port.ts`, opened as `prCiMonitorPort`)
// instead of calling `registerMonitorKind` directly, so the kind dispatches
// only while `@microvac/plugin-pr-ci-monitor` runs — the same mechanism
// MON-1846 (ADR 0032) gave the three probe monitor kinds
// (`./probe-monitors/port.ts`, opened as `probeMonitorsPort`): see
// `docs/microvac/pr-ci-monitor.md#plugin-gating` and
// `docs/microvac/probe-monitors.md`.
//
// `registerBuiltinMonitorKinds` below still registers the definition
// directly: suites that simulate an always-on plugin without booting the
// Cordis kernel (`server/src/__tests__/setup-supertest.ts`) keep calling it.

import { GITHUB_PR_CHECKS_MONITOR_KIND } from "@paperclipai/shared";
import { isDisplayablePrCiMonitorExternalRef } from "@microvac/plugin-pr-ci-monitor";
import type { PrCiMonitorHook } from "./pr-ci-monitor/scheduler-hook.js";
import { registerMonitorKind, type MonitorKindDefinition } from "./monitor-registry.js";

/** Pure builder, reused by `registerBuiltinMonitorKinds` (tests) and the plugin-gated port (production). */
export function buildPrCiMonitorKindDefinition(hooks: {
  prCiMonitor: Pick<PrCiMonitorHook, "evaluate">;
}): MonitorKindDefinition {
  return {
    kind: GITHUB_PR_CHECKS_MONITOR_KIND,
    evaluate: (claimed, input) =>
      hooks.prCiMonitor.evaluate(claimed, {
        ...input,
        monitor: input.monitor as Parameters<PrCiMonitorHook["evaluate"]>[1]["monitor"],
      }),
    pendingSkipReason: "pr_ci_pending",
    mergedSkipReason: "pr_ci_merged",
    redactExternalRef: (value) => (isDisplayablePrCiMonitorExternalRef(value) ? value : null),
  };
}

/** @deprecated production now attaches through `prCiMonitorPort`; kept for suites that register unconditionally. */
export function registerBuiltinMonitorKinds(hooks: {
  prCiMonitor: Pick<PrCiMonitorHook, "evaluate">;
}): void {
  registerMonitorKind(buildPrCiMonitorKindDefinition(hooks));
}
