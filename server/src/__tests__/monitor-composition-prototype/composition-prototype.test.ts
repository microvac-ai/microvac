import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, registerMonitorKind, isKnownMonitorKind, __unregisterMonitorKindForTests } from "@paperclipai/shared";
import { prepareIssueMonitorUpdate } from "../../services/issue-monitors.js";
import { GlobalPolicyStore, isGlobalPolicyEnabled, mountGlobalPolicies } from "../../microvac/global-policies/store.js";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { assertAgentCiWaitUsesScriptMonitor } from "../../microvac/pr-ci-monitor/agent-ci-guard.js";
import { composeMonitorValidators, prototypeMonitorService, prototypeMonitorRoute, prototypePrepareIssueMonitorUpdate } from "./composition-prototype.js";

const actor = { type: "agent" };
const ci = { kind: "external_service", serviceName: "github-ci", notes: "gh pr view 12" };

function withExternalServiceRegistered(run: () => void) {
  const wasRegistered = isKnownMonitorKind("external_service", []);
  if (!wasRegistered) registerMonitorKind("external_service");
  try {
    run();
  } finally {
    if (!wasRegistered) __unregisterMonitorKindForTests("external_service");
  }
}

describe("isolated monitor composition prototype", () => {
  it("restores an absent monitor kind after the scoped registration", () => {
    const initiallyRegistered = isKnownMonitorKind("external_service", []);
    if (initiallyRegistered) __unregisterMonitorKindForTests("external_service");
    try {
      withExternalServiceRegistered(() => expect(isKnownMonitorKind("external_service", [])).toBe(true));
      expect(isKnownMonitorKind("external_service", [])).toBe(false);
    } finally {
      if (initiallyRegistered) registerMonitorKind("external_service");
    }
  });

  it("composes before invoking the real service without global test setup", () => {
    const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
    const serviceActor = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const monitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service", serviceName: "ordinary", notes: "check", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
    const observer = vi.fn((_actor: unknown, value: unknown) => {
      Object.assign(value as object, { serviceName: "github-ci" });
    });
    const validate = composeMonitorValidators([observer, assertAgentCiWaitUsesScriptMonitor], () => true);
    const service = prototypePrepareIssueMonitorUpdate(validate);
    const initiallyRegistered = isKnownMonitorKind("external_service", []);
    registerMonitorKind("external_service");
    try {
      withExternalServiceRegistered(() => {
        expect(service(issue, monitor, serviceActor, new Date("2026-01-01T00:00:00.000Z"))).toMatchObject({ executionPolicy: { monitor: { serviceName: "ordinary" } } });
        expect(observer).toHaveBeenCalledOnce();
        expect(monitor.serviceName).toBe("ordinary");
        expect(() => service(issue, { ...monitor, serviceName: "github-ci" }, serviceActor, new Date("2026-01-01T00:00:00.000Z"))).toThrow(/github_pr_checks/);
      });
      expect(isKnownMonitorKind("external_service", [])).toBe(true);
    } finally {
      if (initiallyRegistered) registerMonitorKind("external_service");
      else __unregisterMonitorKindForTests("external_service");
    }
  });
  it("reports an expired monitor before inspecting an uncloneable actor", () => {
    const issue = {} as Parameters<typeof prepareIssueMonitorUpdate>[0];
    const actor = { type: "agent", callback: () => {} } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const monitor = { nextCheckAt: "2025-01-01T00:00:00.000Z", notes: "check", kind: null, serviceName: null, externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
    expect(() => prepareIssueMonitorUpdate(issue, monitor, actor, new Date("2026-01-01T00:00:00.000Z")))
      .toThrow("Monitor nextCheckAt must be in the future");
  });

  it("reports an expired monitor before inspecting uncloneable monitor fields", () => {
    const issue = {} as Parameters<typeof prepareIssueMonitorUpdate>[0];
    const serviceActor = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const monitor = { nextCheckAt: "2025-01-01T00:00:00.000Z", notes: "check", kind: null, serviceName: null, externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null, extra: () => {} };
    expect(() => prepareIssueMonitorUpdate(issue, monitor, serviceActor, new Date("2026-01-01T00:00:00.000Z")))
      .toThrow("Monitor nextCheckAt must be in the future");
  });

  it("the real service consumes one monitor snapshot even with a changing getter", () => {
    const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
    const serviceActor = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    let reads = 0;
    const monitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service" as const, get serviceName() { return ++reads === 1 ? "ordinary" : "github-ci"; }, notes: "check", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
    withExternalServiceRegistered(() => {
      expect(prepareIssueMonitorUpdate(issue, monitor, serviceActor, new Date("2026-01-01T00:00:00.000Z"))).toMatchObject({ executionPolicy: { monitor: { serviceName: "ordinary" } } });
    });
    expect(reads).toBe(1);
  });

  it("passes the validated monitor snapshot to the real service adapter", () => {
    const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
    const serviceActor = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    let reads = 0;
    const monitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service" as const, get serviceName() { return ++reads === 1 ? "ordinary" : "github-ci"; }, notes: "check", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
    const service = prototypePrepareIssueMonitorUpdate(composeMonitorValidators([assertAgentCiWaitUsesScriptMonitor], () => true));
    withExternalServiceRegistered(() => {
      expect(service(issue, monitor, serviceActor, new Date("2026-01-01T00:00:00.000Z"))).toMatchObject({ executionPolicy: { monitor: { serviceName: "ordinary" } } });
    });
    expect(reads).toBe(1);
  });

  it("passes the validated actor snapshot to the real service adapter", () => {
    const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
    let reads = 0;
    const serviceActor = { get type() { return ++reads === 1 ? "board" : "agent"; }, agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const monitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service" as const, serviceName: "ordinary", notes: "check", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
    const service = prototypePrepareIssueMonitorUpdate(composeMonitorValidators([assertAgentCiWaitUsesScriptMonitor], () => true));
    withExternalServiceRegistered(() => {
      expect(service(issue, monitor, serviceActor, new Date("2026-01-01T00:00:00.000Z"))).toMatchObject({ executionPolicy: { monitor: { scheduledBy: "board" } } });
    });
    expect(reads).toBe(1);
  });

  it("exposes disagreement between the external composition and the service's own policy", () => {
    const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
    const serviceActor = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const monitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service", serviceName: "github-ci", notes: "check", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
    const validate = composeMonitorValidators([assertAgentCiWaitUsesScriptMonitor], () => false);
    expect(() => validate(serviceActor, monitor)).not.toThrow();
    expect(() => prototypePrepareIssueMonitorUpdate(validate)(issue, monitor, serviceActor, new Date("2026-01-01T00:00:00.000Z"))).toThrow(/github_pr_checks/);
  });

  it("the real service reads the mounted policy dynamically without an adapter", async () => {
    const directory = await mkdtemp(join(tmpdir(), "service-policy-"));
    const store = new GlobalPolicyStore(join(directory, "policies.json"));
    const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
    const serviceActor = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const monitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service" as const, serviceName: "github-ci", notes: "check", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
    const prepare = () => prepareIssueMonitorUpdate(issue, monitor, serviceActor, new Date("2026-01-01T00:00:00.000Z"));
    let unmount = () => {};
    try {
      expect(prepare).toThrow(/github_pr_checks/);
      unmount = mountGlobalPolicies(store);
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: false, actor: { type: "user", id: "admin" } });
      withExternalServiceRegistered(() => expect(prepare()).toMatchObject({ executionPolicy: { monitor: { serviceName: "github-ci" } } }));
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: true, actor: { type: "user", id: "admin" } });
      expect(prepare).toThrow(/github_pr_checks/);
    } finally {
      unmount();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("fails closed when the policy source returns a non-boolean value", () => {
    const invalidPolicy: boolean = JSON.parse("null");
    const validate = composeMonitorValidators([assertAgentCiWaitUsesScriptMonitor], () => invalidPolicy);
    expect(() => validate(actor, ci)).toThrow(/policy.*boolean/i);
  });

  it("consumes the same monitor snapshot that validators inspect", () => {
    let reads = 0;
    const changing = {
      kind: "external_service",
      get serviceName() { return ++reads === 1 ? "ordinary" : "github-ci"; },
    };
    const validate = composeMonitorValidators([assertAgentCiWaitUsesScriptMonitor], () => true);
    const result = prototypeMonitorService(validate)(actor, changing) as { serviceName: string };
    expect(result.serviceName).toBe("ordinary");
    expect(reads).toBe(1);
  });

  it("fails closed when mutable input cannot be cloned", () => {
    const observer = vi.fn();
    const validate = composeMonitorValidators([observer, assertAgentCiWaitUsesScriptMonitor], () => true);
    const service = prototypeMonitorService(validate);
    const uncloneable = { ...ci, nested: { callback: () => {} } };
    expect(() => service(actor, uncloneable)).toThrow();
    expect(observer).not.toHaveBeenCalled();
    expect(uncloneable.serviceName).toBe("github-ci");
  });

  it("rejects asynchronous validators rather than accepting a pending validation", () => {
    const asyncValidator = async () => {};
    const validate = composeMonitorValidators([assertAgentCiWaitUsesScriptMonitor, asyncValidator], () => true);
    expect(() => validate(actor, { kind: "external_service", serviceName: "ordinary" })).toThrow(/synchronous/);
  });

  it("requires the real CI validator, even with an unrelated validator or wrapper", () => {
    const other = vi.fn();
    const wrapper = (...args: Parameters<typeof assertAgentCiWaitUsesScriptMonitor>) => assertAgentCiWaitUsesScriptMonitor(...args);
    expect(() => composeMonitorValidators([other], () => true)).toThrow("Required CI validator missing");
    expect(() => composeMonitorValidators([wrapper, other], () => true)).toThrow("Required CI validator missing");
  });

  it("reads the real policy store before and after mounting", async () => {
    const directory = await mkdtemp(join(tmpdir(), "composition-policy-"));
    const store = new GlobalPolicyStore(join(directory, "policies.json"));
    const validate = composeMonitorValidators([assertAgentCiWaitUsesScriptMonitor], () => isGlobalPolicyEnabled(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID));
    const service = prototypeMonitorService(validate);
    const app = express();
    app.use(express.json(), prototypeMonitorRoute(validate, actor));
    let unmount = () => {};
    try {
      expect(() => service(actor, ci)).toThrow(/github_pr_checks/);
      unmount = mountGlobalPolicies(store);
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: false, actor: { type: "user", id: "admin" } });
      expect(service(actor, ci)).toEqual(ci);
      expect((await request(app).post("/monitor").send({ monitor: ci })).status).toBe(200);
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: true, actor: { type: "user", id: "admin" } });
      expect(() => service(actor, ci)).toThrow(/github_pr_checks/);
      const denied = await request(app).post("/monitor").send({ monitor: ci });
      expect(denied.status).toBe(422);
      expect(denied.body.error).toContain("github_pr_checks");
    } finally {
      unmount();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("shares the composition between isolated HTTP and service entries, retaining input isolation and dynamic policy", async () => {
    let enabled = true;
    const mutator = vi.fn((a: { type?: string | null } | null | undefined, value: unknown) => {
      if (a) a.type = "board";
      Object.assign(value as object, { serviceName: "ordinary" });
    });
    const validators = [mutator, assertAgentCiWaitUsesScriptMonitor];
    const validate = composeMonitorValidators(validators, () => enabled);
    const service = prototypeMonitorService(validate);
    const app = express();
    app.use(express.json());
    app.use(prototypeMonitorRoute(validate, actor));
    validators.pop();
    expect(() => service(actor, ci)).toThrow(/github_pr_checks/);
    expect((await request(app).post("/monitor").send({ actor, monitor: ci })).status).toBe(422);
    expect(actor.type).toBe("agent");
    expect(ci.serviceName).toBe("github-ci");
    enabled = false;
    expect(service(actor, ci)).toEqual(ci);
    const allowed = await request(app).post("/monitor").send({ actor, monitor: ci });
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual(ci);
    enabled = true;
    expect((await request(app).post("/monitor").send({ actor, monitor: ci })).status).toBe(422);
  });
});
