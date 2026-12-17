import { Router } from "express";
import { assertAgentCiWaitUsesScriptMonitor } from "../../microvac/pr-ci-monitor/agent-ci-guard.js";
import { prepareIssueMonitorUpdate } from "../../services/issue-monitors.js";

type Actor = Parameters<typeof assertAgentCiWaitUsesScriptMonitor>[0];
type Validator = typeof assertAgentCiWaitUsesScriptMonitor;
type Validate = (actor: Actor, monitor: unknown) => void;

// Experimental only: not wired into the production routes or services.
export function composeMonitorValidators(validators: Validator[], policyEnabled: () => boolean): Validate {
  const snapshot = Array.from(validators);
  if (!snapshot.includes(assertAgentCiWaitUsesScriptMonitor)) throw new Error("Required CI validator missing");
  return (actor, monitor) => {
    const enabled = policyEnabled();
    for (const validator of snapshot) validator(structuredClone(actor), structuredClone(monitor), enabled);
  };
}

export function prototypePrepareIssueMonitorUpdate(validate: Validate) {
  return (...args: Parameters<typeof prepareIssueMonitorUpdate>) => {
    validate(args[2], args[1]);
    return prepareIssueMonitorUpdate(...args);
  };
}

export function prototypeMonitorService(validate: Validate) {
  return (actor: Actor, monitor: unknown) => {
    validate(actor, monitor);
    return monitor;
  };
}

export function prototypeMonitorRoute(validate: Validate, actor: Actor) {
  const router = Router();
  router.post("/monitor", (req, res) => {
    try {
      validate(actor, req.body.monitor);
      res.json(req.body.monitor);
    } catch (error) {
      res.status(422).json({ error: error instanceof Error ? error.message : "Validation failed" });
    }
  });
  return router;
}
