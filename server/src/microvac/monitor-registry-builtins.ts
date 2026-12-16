// Registers the one monitor kind that still boots unconditionally with the
// core (ADR 0037, MON-1767), through the same `evaluate` contract a trusted
// plugin uses. No behavior change for it: `evaluate` delegates to the
// existing `PrCiMonitorHook`, built from the same deps as before.
//
// The three probe monitor kinds (`http_content_match`, `github_workflow_run`,
// `external_service`) used to register here too. MON-1846 (ADR 0032, suite
// MON-1841) moved their registration to `@microvac/plugin-probe-monitors`
// (`./probe-monitors/port.ts`, opened as `probeMonitorsPort`), so they are
// only live while that plugin runs: see `docs/microvac/probe-monitors.md`.

import { GITHUB_PR_CHECKS_MONITOR_KIND } from "@paperclipai/shared";
import { isDisplayablePrCiMonitorExternalRef } from "@microvac/plugin-pr-ci-monitor";
import type { PrCiMonitorHook } from "./pr-ci-monitor/scheduler-hook.js";
import { registerMonitorKind, type MonitorKindDefinition } from "./monitor-registry.js";

export function registerBuiltinMonitorKinds(hooks: {
  prCiMonitor: Pick<PrCiMonitorHook, "evaluate">;
}): void {
  const prCiDefinition: MonitorKindDefinition = {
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
  registerMonitorKind(prCiDefinition);
}
