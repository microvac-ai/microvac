import { Router } from "express";
import { assertAgentCiWaitUsesScriptMonitor } from "../../microvac/pr-ci-monitor/agent-ci-guard.js";
import { prepareIssueMonitorUpdate } from "../../services/issue-monitors.js";

type Actor = Parameters<typeof assertAgentCiWaitUsesScriptMonitor>[0];
type Validator = (...args: Parameters<typeof assertAgentCiWaitUsesScriptMonitor>) => unknown;
type Validate = (actor: Actor, monitor: unknown) => { actor: Actor; monitor: unknown };

// Experimental only: not wired into the production routes or services.
export function composeMonitorValidators(validators: Validator[], policyEnabled: () => boolean): Validate {
  const snapshot = Array.from(validators);
  if (!snapshot.includes(assertAgentCiWaitUsesScriptMonitor)) throw new Error("Required CI validator missing");
  return (actor, monitor) => {
    const enabled = policyEnabled();
    if (typeof enabled !== "boolean") throw new Error("Monitor policy must be a boolean");
    const actorSnapshot = structuredClone(actor);
    const monitorSnapshot = structuredClone(monitor);
    for (const validator of snapshot) {
      const result = validator(structuredClone(actorSnapshot), structuredClone(monitorSnapshot), enabled);
      if (result !== undefined) {
        if (result instanceof Promise) void result.catch(() => {});
        throw new Error("Monitor validators must be synchronous and return undefined");
      }
    }
    return { actor: actorSnapshot, monitor: monitorSnapshot };
  };
}

export function prototypePrepareIssueMonitorUpdate(validate: Validate) {
  return (...args: Parameters<typeof prepareIssueMonitorUpdate>) => {
    const validated = validate(args[2], args[1]);
    return prepareIssueMonitorUpdate(args[0], validated.monitor as Parameters<typeof prepareIssueMonitorUpdate>[1], validated.actor as Parameters<typeof prepareIssueMonitorUpdate>[2], args[3]);
  };
}

export function prototypeMonitorService(validate: Validate) {
  return (actor: Actor, monitor: unknown) => validate(actor, monitor).monitor;
}

export function prototypeMonitorRoute(validate: Validate, actor: Actor) {
  const router = Router();
  router.post("/monitor", (req, res) => {
    try {
      res.json(validate(actor, req.body.monitor).monitor);
    } catch (error) {
      res.status(422).json({ error: error instanceof Error ? error.message : "Validation failed" });
    }
  });
  return router;
}
