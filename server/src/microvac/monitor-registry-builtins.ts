// Registers the four monitor kinds that shipped before the registry existed
// (ADR 0037, MON-1767), through the same `evaluate` contract a trusted plugin
// uses. No behavior change: each `evaluate` call delegates to the existing
// `PrCiMonitorHook` / `ProbeMonitorHook`, built from the same deps as before.

import {
  GITHUB_PR_CHECKS_MONITOR_KIND,
  GITHUB_WORKFLOW_RUN_MONITOR_KIND,
  HTTP_CONTENT_MATCH_MONITOR_KIND,
} from "@paperclipai/shared";
import { isDisplayablePrCiMonitorExternalRef } from "@microvac/plugin-pr-ci-monitor";
import { displayableProbeMonitorExternalRef } from "./probe-monitors/policy.js";
import type { PrCiMonitorHook } from "./pr-ci-monitor/scheduler-hook.js";
import type { ProbeMonitorHook } from "./probe-monitors/scheduler-hook.js";
import { registerMonitorKind, type MonitorKindDefinition } from "./monitor-registry.js";

/** `external_service` has no dedicated hook: its only action is the generic wake. */
const EXTERNAL_SERVICE_KIND = "external_service";

export function registerBuiltinMonitorKinds(hooks: {
  prCiMonitor: Pick<PrCiMonitorHook, "evaluate">;
  probeMonitor: Pick<ProbeMonitorHook, "evaluate">;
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

  const probeDefinition = (kind: string): MonitorKindDefinition => ({
    kind,
    evaluate: (claimed, input) =>
      hooks.probeMonitor.evaluate(claimed, {
        ...input,
        monitor: input.monitor as Parameters<ProbeMonitorHook["evaluate"]>[1]["monitor"],
      }),
    pendingSkipReason: "probe_pending",
    redactExternalRef: (value, k) => displayableProbeMonitorExternalRef(k, value),
  });
  registerMonitorKind(probeDefinition(HTTP_CONTENT_MATCH_MONITOR_KIND));
  registerMonitorKind(probeDefinition(GITHUB_WORKFLOW_RUN_MONITOR_KIND));

  registerMonitorKind({
    kind: EXTERNAL_SERVICE_KIND,
    // `dispatchClaimedIssueMonitor` wakes an `external_service` monitor directly;
    // it never asks a hook to evaluate it (no automated check exists for it).
    evaluate: async () => null,
    pendingSkipReason: "external_service_pending",
  });
}
