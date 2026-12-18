import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __unregisterMonitorKindForTests,
  GITHUB_PR_CHECKS_MONITOR_KIND,
  MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID,
  registerMonitorKind as registerSharedMonitorKind,
} from "@paperclipai/shared";
import { applyAgentExternalMonitorLimits, assertMonitorKindAvailable, prepareIssueMonitorUpdate, setTaskMonitorSchema } from "./issue-monitors.js";
import { registerMonitorKind, unregisterMonitorKind } from "../microvac/monitor-registry.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GlobalPolicyStore, mountGlobalPolicies } from "../microvac/global-policies/store.js";

const now = new Date("2026-01-01T00:00:00.000Z");
const monitor = { kind: "external_service", nextCheckAt: "2026-01-01T00:15:00.000Z" };

describe("agent external monitor limits", () => {
  it("clamps the due time to one hour and defaults maxAttempts to four", () => {
    expect(applyAgentExternalMonitorLimits(monitor, now)).toMatchObject({
      nextCheckAt: "2026-01-01T01:00:00.000Z",
      maxAttempts: 4,
    });
  });
  it("preserves later schedules and explicit attempt budgets", () => {
    expect(applyAgentExternalMonitorLimits({ ...monitor, nextCheckAt: "2026-01-01T02:00:00.000Z", maxAttempts: 9 }, now))
      .toMatchObject({ nextCheckAt: "2026-01-01T02:00:00.000Z", maxAttempts: 9 });
  });
  it("shifts a configured timeoutAt forward by the same clamp so it stays later than nextCheckAt", () => {
    // MON-1488: clamping only nextCheckAt left a shorter timeoutAt stranded behind it,
    // making prepareIssueMonitorUpdate reject the receipt with a 422 even though the
    // caller's original window (nextCheckAt < timeoutAt) was valid before clamping.
    const result = applyAgentExternalMonitorLimits({ ...monitor, timeoutAt: "2026-01-01T00:30:00.000Z" }, now);
    expect(result).toMatchObject({ nextCheckAt: "2026-01-01T01:00:00.000Z", timeoutAt: "2026-01-01T01:15:00.000Z" });
    expect(Date.parse(result.timeoutAt!)).toBeGreaterThan(Date.parse(result.nextCheckAt));
  });
  it("leaves timeoutAt untouched when the schedule is not clamped", () => {
    const result = applyAgentExternalMonitorLimits(
      { ...monitor, nextCheckAt: "2026-01-01T02:00:00.000Z", timeoutAt: "2026-01-01T02:30:00.000Z" }, now);
    expect(result).toMatchObject({ nextCheckAt: "2026-01-01T02:00:00.000Z", timeoutAt: "2026-01-01T02:30:00.000Z" });
  });
});

describe("prepareIssueMonitorUpdate CI guard (MON-1568)", () => {
  it("refuses an agent set_task_monitor that watches CI through external_service", () => {
    const issue = {} as Parameters<typeof prepareIssueMonitorUpdate>[0];
    expect(() => prepareIssueMonitorUpdate(issue, {
      nextCheckAt: "2026-01-01T02:00:00.000Z",
      kind: "external_service",
      serviceName: "github-ci",
      notes: "Relire gh pr view https://github.com/o/r/pull/1 --json statusCheckRollup",
      externalRef: null,
      timeoutAt: null,
      maxAttempts: null,
      recoveryPolicy: null,
    }, { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2], new Date("2026-01-01T00:00:00.000Z")))
      .toThrow(/github_pr_checks/);
  });
});

describe("mergeOnGreen on a PR CI monitor (MON-1665)", () => {
  // external_service only registers while the probe-monitors plugin runs
  // (MON-1846); github_pr_checks is core-registered but, like every dynamic
  // monitor kind since MON-1841 slice 1, only through a runtime call
  // (registerBuiltinMonitorKinds inside createHeartbeatScheduling) this
  // isolated unit file never makes. Both are needed for this describe
  // block's set_task_monitor calls regardless of which plugin owns them.
  beforeAll(() => {
    registerMonitorKind({ kind: "github_pr_checks", evaluate: async () => null, pendingSkipReason: "pr_ci_pending", mergedSkipReason: "pr_ci_merged" });
    registerMonitorKind({ kind: "external_service", evaluate: async () => null, pendingSkipReason: "external_service_pending" });
  });
  afterAll(() => {
    unregisterMonitorKind("github_pr_checks");
    unregisterMonitorKind("external_service");
  });

  // MON-1841: `github_pr_checks`/`external_service` are also bundled-plugin
  // monitor kinds opened at runtime via @paperclipai/shared's schema-level
  // registry, not built in to the schema; register them so
  // setTaskMonitorSchema.parse accepts the fixtures below the same way it
  // would once the owning plugins register them in production.
  beforeEach(() => {
    registerSharedMonitorKind("github_pr_checks");
    registerSharedMonitorKind("external_service");
  });
  afterEach(() => {
    __unregisterMonitorKindForTests("github_pr_checks");
    __unregisterMonitorKindForTests("external_service");
  });

  const issue = {
    id: "i", companyId: "c", status: "in_progress", assigneeAgentId: "a", assigneeUserId: null,
    executionPolicy: null, executionState: null, monitorAttemptCount: 0,
  } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
  const agent = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
  const prMonitor = {
    nextCheckAt: "2026-01-01T00:10:00.000Z",
    notes: "Merge on green",
    kind: "github_pr_checks",
    serviceName: "GitHub PR checks",
    externalRef: "https://github.com/microvac-ai/microvac/pull/120",
  };

  it("accepts mergeOnGreen in set_task_monitor and persists it on the monitor", () => {
    const input = setTaskMonitorSchema.parse({ idempotencyKey: "pr", monitor: { ...prMonitor, mergeOnGreen: true } });
    const patch = prepareIssueMonitorUpdate(issue, input.monitor, agent, now);
    expect((patch.executionPolicy as { monitor?: Record<string, unknown> }).monitor).toMatchObject({
      kind: "github_pr_checks", externalRef: "https://github.com/microvac-ai/microvac/pull/120", mergeOnGreen: true,
    });
  });

  it("stores no mergeOnGreen when it is false or absent", () => {
    for (const extra of [{}, { mergeOnGreen: false }]) {
      const input = setTaskMonitorSchema.parse({ idempotencyKey: "pr", monitor: { ...prMonitor, ...extra } });
      const patch = prepareIssueMonitorUpdate(issue, input.monitor, agent, now);
      expect((patch.executionPolicy as { monitor?: Record<string, unknown> }).monitor).not.toHaveProperty("mergeOnGreen");
    }
  });

  it("refuses mergeOnGreen on a monitor that is not github_pr_checks", () => {
    const input = setTaskMonitorSchema.parse({
      idempotencyKey: "pr",
      monitor: { nextCheckAt: "2026-01-01T00:10:00.000Z", notes: "Deploy", kind: "external_service", serviceName: "deploy", mergeOnGreen: true },
    });
    expect(() => prepareIssueMonitorUpdate(issue, input.monitor, agent, now))
      .toThrow("monitor.mergeOnGreen only applies to kind github_pr_checks");
  });
});

describe("prepareIssueMonitorUpdate single-capture of nextCheckAt (MON-1961/MON-1963)", () => {
  const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
  const actor = { type: "board" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
  const baseMonitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", notes: "check", kind: null, serviceName: null, externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };

  it("a future-then-past nextCheckAt getter cannot sneak an expired date through after validation", () => {
    // Against the pre-fix function (two reads of monitor.nextCheckAt, one
    // before and one after structuredClone) a getter that answers differently
    // on its second call made the *validated* value and the *persisted*
    // value diverge; reverting the fix in issue-monitors.ts turns this red.
    let reads = 0;
    const flipping = {
      ...baseMonitor,
      get nextCheckAt() {
        reads++;
        return reads === 1 ? "2026-01-01T02:00:00.000Z" : "2025-01-01T00:00:00.000Z";
      },
    };
    const result = prepareIssueMonitorUpdate(issue, flipping, actor, now);
    expect(result.executionPolicy).toMatchObject({ monitor: { nextCheckAt: "2026-01-01T02:00:00.000Z" } });
    expect(reads).toBeGreaterThanOrEqual(1);
  });

  it("rejects an expired captured date before evaluating any other monitor getter (error ordering)", () => {
    const touched: string[] = [];
    const expired = new Proxy({ ...baseMonitor, nextCheckAt: "2025-01-01T00:00:00.000Z" }, {
      get(target, key, receiver) {
        touched.push(String(key));
        return Reflect.get(target, key, receiver);
      },
    }) as unknown as Parameters<typeof prepareIssueMonitorUpdate>[1];
    expect(() => prepareIssueMonitorUpdate(issue, expired, actor, now))
      .toThrow("Monitor nextCheckAt must be in the future");
    expect(touched).toEqual(["nextCheckAt"]);
  });

  it("does not regress the ordinary, non-adversarial monitor path", () => {
    const result = prepareIssueMonitorUpdate(issue, { ...baseMonitor }, actor, now);
    expect(result.executionPolicy).toMatchObject({ monitor: { nextCheckAt: baseMonitor.nextCheckAt, notes: baseMonitor.notes } });
  });

  it("still rejects a monitor carrying an extra function, same as the pre-snapshot service", () => {
    expect(() => prepareIssueMonitorUpdate(issue, { ...baseMonitor, extra: () => {} } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[1], actor, now))
      .toThrow(expect.objectContaining({ name: "DataCloneError" }));
  });

  it("still rejects a Proxy-wrapped monitor, same as the pre-snapshot service", () => {
    expect(() => prepareIssueMonitorUpdate(issue, new Proxy({ ...baseMonitor }, {}), actor, now))
      .toThrow(expect.objectContaining({ name: "DataCloneError" }));
  });
});

describe("service CI guard and dynamic policy", () => {
  it("reads the mounted policy on each service call", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "monitor-service-policy-"));
    const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
    const actor = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const ciMonitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service", serviceName: "github-ci", notes: "gh pr view 12", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
    const run = () => prepareIssueMonitorUpdate(issue, ciMonitor, actor, now);
    const store = new GlobalPolicyStore(path.join(directory, "policies.json"));
    let unmount = () => {};
    __unregisterMonitorKindForTests("external_service");
    try {
      expect(run).toThrow(/github_pr_checks/);
      unmount = mountGlobalPolicies(store);
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: false, actor: { type: "user", id: "admin" } });
      expect(run).toThrow("Invalid execution policy");
      registerSharedMonitorKind("external_service");
      expect(run().executionPolicy).toMatchObject({ monitor: { serviceName: "github-ci" } });
      await store.switch(MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID, { enabled: true, actor: { type: "user", id: "admin" } });
      expect(run).toThrow(/github_pr_checks/);
    } finally {
      unmount();
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("experimental service composition", () => {
  it("fails closed without the actual CI validator and runs both validators when composed", async () => {
    vi.resetModules();
    const actual = await import("../microvac/pr-ci-monitor/agent-ci-guard.js");
    const extra = vi.fn();
    const compose = (validators: Array<typeof actual.assertAgentCiWaitUsesScriptMonitor>) => {
      if (!validators.includes(actual.assertAgentCiWaitUsesScriptMonitor)) {
        throw new Error("Required CI validator missing");
      }
      return (actor: Parameters<typeof actual.assertAgentCiWaitUsesScriptMonitor>[0], monitor: unknown) => {
        for (const validate of validators) validate(actor, monitor);
      };
    };
    expect(() => compose([])).toThrow("Required CI validator missing");
    expect(() => compose([extra])).toThrow("Required CI validator missing");
    const wrapper = (...args: Parameters<typeof actual.assertAgentCiWaitUsesScriptMonitor>) => actual.assertAgentCiWaitUsesScriptMonitor(...args);
    expect(() => compose([wrapper, extra])).toThrow("Required CI validator missing");
    const composed = compose([actual.assertAgentCiWaitUsesScriptMonitor, extra]);
    vi.doMock("../microvac/pr-ci-monitor/agent-ci-guard.js", () => ({
      assertAgentCiWaitUsesScriptMonitor: composed,
    }));
    try {
      const { prepareIssueMonitorUpdate: prepare } = await import("./issue-monitors.js");
      const issue = {} as Parameters<typeof prepare>[0];
      const actor = { type: "agent", agentId: "a" } as Parameters<typeof prepare>[2];
      const ciMonitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service", serviceName: "github-ci", notes: "gh pr view 12", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
      expect(() => prepare(issue, ciMonitor, actor, now)).toThrow(/github_pr_checks/);
      expect(extra).not.toHaveBeenCalled();
      extra.mockImplementationOnce(() => { throw new Error("Second validator refused"); });
      expect(() => prepare(issue, { ...ciMonitor, serviceName: "ordinary-service", notes: "ordinary check" }, actor, now))
        .toThrow("Second validator refused");
      expect(extra).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock("../microvac/pr-ci-monitor/agent-ci-guard.js");
      vi.resetModules();
    }
  });
});

describe("experimental composition mutation boundary", () => {
  it("retains the mandatory validator when the supplied list is mutated after composition", async () => {
    vi.resetModules();
    const actual = await import("../microvac/pr-ci-monitor/agent-ci-guard.js");
    const extra = vi.fn();
    const validators = [actual.assertAgentCiWaitUsesScriptMonitor, extra];
    const compose = (entries: Array<typeof actual.assertAgentCiWaitUsesScriptMonitor>) => {
      if (!entries.includes(actual.assertAgentCiWaitUsesScriptMonitor)) throw new Error("Required CI validator missing");
      const snapshot = [...entries];
      return (actor: Parameters<typeof actual.assertAgentCiWaitUsesScriptMonitor>[0], value: unknown) => {
        for (const validate of snapshot) validate(structuredClone(actor), structuredClone(value));
      };
    };
    const composed = compose(validators);
    validators.shift();
    vi.doMock("../microvac/pr-ci-monitor/agent-ci-guard.js", () => ({ ...actual, assertAgentCiWaitUsesScriptMonitor: composed }));
    const isolatedShared = await import("@paperclipai/shared");
    try {
      const { prepareIssueMonitorUpdate: prepare } = await import("./issue-monitors.js");
      isolatedShared.registerMonitorKind("external_service");
      const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepare>[0];
      const actor = { type: "agent", agentId: "a" } as Parameters<typeof prepare>[2];
      const ciMonitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service", serviceName: "github-ci", notes: "gh pr view 12", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
      expect(() => prepare(issue, ciMonitor, actor, now)).toThrow(/github_pr_checks/);
      expect(extra).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock("../microvac/pr-ci-monitor/agent-ci-guard.js");
      vi.resetModules();
      isolatedShared.__unregisterMonitorKindForTests("external_service");
    }
  });

  it("isolates actor mutations before the CI validator and from the service", async () => {
    vi.resetModules();
    const actual = await import("../microvac/pr-ci-monitor/agent-ci-guard.js");
    const mutate = vi.fn((actor: unknown) => { Object.assign(actor as object, { type: "board" }); });
    const validators = [mutate, actual.assertAgentCiWaitUsesScriptMonitor];
    vi.doMock("../microvac/pr-ci-monitor/agent-ci-guard.js", () => ({
      ...actual,
      assertAgentCiWaitUsesScriptMonitor: (actor: Parameters<typeof actual.assertAgentCiWaitUsesScriptMonitor>[0], value: unknown) => {
        for (const validate of validators) validate(structuredClone(actor), structuredClone(value));
      },
    }));
    const isolatedShared = await import("@paperclipai/shared");
    try {
      const { prepareIssueMonitorUpdate: prepare } = await import("./issue-monitors.js");
      isolatedShared.registerMonitorKind("external_service");
      const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepare>[0];
      const actor = { type: "agent", agentId: "a" } as Parameters<typeof prepare>[2];
      const ciMonitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service", serviceName: "github-ci", notes: "gh pr view 12", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
      expect(() => prepare(issue, ciMonitor, actor, now)).toThrow(/github_pr_checks/);
      expect(mutate).toHaveBeenCalledOnce();
      expect(actor.type).toBe("agent");
    } finally {
      vi.doUnmock("../microvac/pr-ci-monitor/agent-ci-guard.js");
      vi.resetModules();
      isolatedShared.__unregisterMonitorKindForTests("external_service");
    }
  });

  it("keeps later validator mutations out of the service result when each receives a copy", async () => {
    vi.resetModules();
    const actual = await import("../microvac/pr-ci-monitor/agent-ci-guard.js");
    const mutate = vi.fn((_actor: unknown, value: unknown) => {
      Object.assign(value as object, { serviceName: "github-ci", notes: "gh pr view 12" });
    });
    const validators = [actual.assertAgentCiWaitUsesScriptMonitor, mutate];
    vi.doMock("../microvac/pr-ci-monitor/agent-ci-guard.js", () => ({
      ...actual,
      assertAgentCiWaitUsesScriptMonitor: (actor: Parameters<typeof actual.assertAgentCiWaitUsesScriptMonitor>[0], value: unknown) => {
        for (const validate of validators) validate(actor, structuredClone(value));
      },
    }));
    const isolatedShared = await import("@paperclipai/shared");
    try {
      const { prepareIssueMonitorUpdate: prepare } = await import("./issue-monitors.js");
      isolatedShared.registerMonitorKind("external_service");
      const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepare>[0];
      const actor = { type: "agent", agentId: "a" } as Parameters<typeof prepare>[2];
      const monitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service", serviceName: "ordinary-service", notes: "ordinary check", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
      expect(prepare(issue, monitor, actor, now).executionPolicy).toMatchObject({ monitor: { serviceName: "ordinary-service", notes: "ordinary check" } });
      expect(mutate).toHaveBeenCalledOnce();
      expect(monitor).toMatchObject({ serviceName: "ordinary-service", notes: "ordinary check" });
      expect(() => prepare(issue, { ...monitor, serviceName: "github-ci" }, actor, now)).toThrow(/github_pr_checks/);
    } finally {
      vi.doUnmock("../microvac/pr-ci-monitor/agent-ci-guard.js");
      vi.resetModules();
      isolatedShared.__unregisterMonitorKindForTests("external_service");
    }
  });

  // MON-1893: the generic registry now clones `actor`/`monitor` before
  // calling each guard (see `issue-monitor-policy-guard.ts`), so a later
  // validator's mutation never leaks into an earlier one's already-checked
  // view, nor into the stored result — this replaces the direct-call
  // architecture's weaker guarantee (a raw, unlcloned pass-through) that an
  // older version of this test documented.
  it("isolates a later validator's mutation from an earlier already-checked view", async () => {
    vi.resetModules();
    const actual = await import("../microvac/pr-ci-monitor/agent-ci-guard.js");
    const mutate = (_actor: unknown, value: unknown) => {
      Object.assign(value as object, { serviceName: "github-ci", notes: "gh pr view 12" });
    };
    const validators = [actual.assertAgentCiWaitUsesScriptMonitor, mutate];
    if (!validators.includes(actual.assertAgentCiWaitUsesScriptMonitor)) throw new Error("Required CI validator missing");
    vi.doMock("../microvac/pr-ci-monitor/agent-ci-guard.js", () => ({
      ...actual,
      assertAgentCiWaitUsesScriptMonitor: (actor: Parameters<typeof actual.assertAgentCiWaitUsesScriptMonitor>[0], value: unknown) => {
        for (const validate of validators) validate(actor, value);
      },
    }));
    const isolatedShared = await import("@paperclipai/shared");
    try {
      const { prepareIssueMonitorUpdate: prepare } = await import("./issue-monitors.js");
      isolatedShared.registerMonitorKind("external_service");
      const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepare>[0];
      const actor = { type: "agent", agentId: "a" } as Parameters<typeof prepare>[2];
      const monitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service", serviceName: "ordinary-service", notes: "ordinary check", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
      expect(prepare(issue, monitor, actor, now).executionPolicy).toMatchObject({ monitor: { serviceName: "ordinary-service", notes: "ordinary check" } });
    } finally {
      vi.doUnmock("../microvac/pr-ci-monitor/agent-ci-guard.js");
      vi.resetModules();
      isolatedShared.__unregisterMonitorKindForTests("external_service");
    }
  });
});

describe("service validator identity boundary", () => {
  it("documents that replacing the imported CI guard with an unrelated no-op is not detected", async () => {
    vi.resetModules();
    const unrelatedValidator = vi.fn();
    vi.doMock("../microvac/pr-ci-monitor/agent-ci-guard.js", () => ({
      assertAgentCiWaitUsesScriptMonitor: unrelatedValidator,
    }));
    const isolatedShared = await import("@paperclipai/shared");
    try {
      const { prepareIssueMonitorUpdate: prepare } = await import("./issue-monitors.js");
      isolatedShared.registerMonitorKind("external_service");
      const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepare>[0];
      const actor = { type: "agent", agentId: "a" } as Parameters<typeof prepare>[2];
      const ciMonitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", kind: "external_service", serviceName: "github-ci", notes: "gh pr view 12", externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
      expect(prepare(issue, ciMonitor, actor, now).executionPolicy).toMatchObject({ monitor: { serviceName: "github-ci" } });
      expect(unrelatedValidator).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock("../microvac/pr-ci-monitor/agent-ci-guard.js");
      vi.resetModules();
      isolatedShared.__unregisterMonitorKindForTests("external_service");
    }
  });
});

describe("assertMonitorKindAvailable (MON-1846, ADR 0032)", () => {
  it("does nothing when no kind is set", () => {
    expect(() => assertMonitorKindAvailable(null)).not.toThrow();
    expect(() => assertMonitorKindAvailable(undefined)).not.toThrow();
  });

  it("refuses a kind the core dispatch registry has no definition for (plugin disabled)", () => {
    unregisterMonitorKind("http_content_match");
    expect(() => assertMonitorKindAvailable("http_content_match"))
      .toThrow(/not available right now/);
  });

  it("accepts a kind currently registered by its plugin", () => {
    registerMonitorKind({ kind: "http_content_match", evaluate: async () => null, pendingSkipReason: "probe_pending" });
    try {
      expect(() => assertMonitorKindAvailable("http_content_match")).not.toThrow();
    } finally {
      unregisterMonitorKind("http_content_match");
    }
  });
});
