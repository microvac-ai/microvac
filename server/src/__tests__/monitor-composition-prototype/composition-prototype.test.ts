import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID } from "@paperclipai/shared";
import { GlobalPolicyStore, isGlobalPolicyEnabled, mountGlobalPolicies } from "../../microvac/global-policies/store.js";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { assertAgentCiWaitUsesScriptMonitor } from "../../microvac/pr-ci-monitor/agent-ci-guard.js";
import { composeMonitorValidators, prototypeMonitorService, prototypeMonitorRoute } from "./composition-prototype.js";

const actor = { type: "agent" };
const ci = { kind: "external_service", serviceName: "github-ci", notes: "gh pr view 12" };

describe("isolated monitor composition prototype", () => {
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
