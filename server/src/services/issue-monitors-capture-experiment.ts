import { PROVIDER_QUOTA_MONITOR_SERVICE_NAME } from "@paperclipai/shared";
import { unprocessable } from "../errors.js";
import { assertAgentCiWaitUsesScriptMonitor } from "../microvac/pr-ci-monitor/agent-ci-guard.js";
import { applyIssueMonitorPolicyTransition, normalizeIssueExecutionPolicy } from "./issue-execution-policy.js";
import { applyActorMonitorScheduledBy, applyAgentExternalMonitorLimits, type prepareIssueMonitorUpdate } from "./issue-monitors.js";

// Experimental only: not used by the production service.
export const prepareCaptureExperiment: typeof prepareIssueMonitorUpdate = (issue, monitor, actor, now = new Date()) => {
  const captured = monitor?.nextCheckAt;
  if (monitor && Date.parse(captured!) <= now.getTime()) {
    throw unprocessable("Monitor nextCheckAt must be in the future");
  }
  assertAgentCiWaitUsesScriptMonitor(actor, monitor);
  if (monitor && (typeof monitor === "object" || typeof monitor === "function")) {
    monitor = new Proxy(monitor, {
      get(target, key) {
        if (key === "nextCheckAt") {
          const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
          if (descriptor && !descriptor.configurable &&
              (("value" in descriptor && !descriptor.writable && !Object.is(descriptor.value, captured)) ||
               (!("value" in descriptor) && descriptor.get === undefined && captured !== undefined))) {
            throw unprocessable("Monitor nextCheckAt changed incompatibly after capture");
          }
          return captured;
        }
        return Reflect.get(target, key, target);
      },
    });
  }
  if (monitor && actor.type === "agent" &&
      monitor.serviceName !== PROVIDER_QUOTA_MONITOR_SERVICE_NAME &&
      (monitor.kind == null || monitor.kind === "external_service")) {
    monitor = applyAgentExternalMonitorLimits(monitor, now);
  }
  if (monitor?.timeoutAt && Date.parse(monitor.timeoutAt) <= Date.parse(monitor.nextCheckAt)) {
    throw unprocessable("Monitor timeoutAt must be later than nextCheckAt");
  }
  const previousPolicy = normalizeIssueExecutionPolicy(issue.executionPolicy);
  const policy = applyActorMonitorScheduledBy(normalizeIssueExecutionPolicy({
    ...previousPolicy, monitor,
  }), actor.type === "board" ? "user" : "agent");
  const transition = applyIssueMonitorPolicyTransition({
    issue, policy, previousPolicy, requestedAssigneePatch: {},
    actor: { agentId: actor.agentId ?? null, userId: actor.userId ?? null },
    monitorExplicitlyUpdated: true,
  });
  const storedPolicy = { ...(issue.executionPolicy ?? {}) };
  if (policy?.monitor) storedPolicy.monitor = policy.monitor;
  else delete storedPolicy.monitor;
  return { ...transition.patch, executionPolicy: Object.keys(storedPolicy).length ? storedPolicy : null };
};
