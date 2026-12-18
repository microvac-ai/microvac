import { describe, expect, it } from "vitest";
import { prepareIssueMonitorUpdate } from "../../services/issue-monitors.js";
import { assertAgentCiWaitUsesScriptMonitor } from "../../microvac/pr-ci-monitor/agent-ci-guard.js";

const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
const actor = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
const now = new Date("2026-01-01T00:00:00.000Z");
const monitor = { nextCheckAt: "2026-01-01T02:00:00.000Z", notes: "check", kind: null, serviceName: null, externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };

describe("real monitor service clone compatibility", () => {
  it("characterizes an inherited actor type lost before the CI guard", () => {
    const inheritedActor = Object.assign(Object.create({ type: "agent" }), { agentId: "a" });
    const ciMonitor = { ...monitor, notes: "CI" };
    expect(() => assertAgentCiWaitUsesScriptMonitor(inheritedActor, ciMonitor, true)).toThrow();
    expect(() => assertAgentCiWaitUsesScriptMonitor(structuredClone(inheritedActor), ciMonitor, true)).not.toThrow();
  });
  it("MON-1963 fix: captures nextCheckAt once, so a later getter read of a past date is never consumed", () => {
    // Before the MON-1963 fix this threw: the function re-read monitor.nextCheckAt
    // after structuredClone, so a getter that answered "future" for validation and
    // "past" afterwards was rejected even though the validated (first) value was
    // the only one that should matter. The single captured value is now both what
    // is validated and what is persisted.
    let reads = 0;
    const changing = {
      ...monitor,
      get nextCheckAt() {
        reads++;
        return reads === 1 ? "2026-01-01T02:00:00.000Z" : "2025-01-01T00:00:00.000Z";
      },
    };
    const result = prepareIssueMonitorUpdate(issue, changing, actor, now);
    expect(result.executionPolicy).toMatchObject({ monitor: { nextCheckAt: "2026-01-01T02:00:00.000Z" } });
  });

  it("rejects an expired date without evaluating unrelated getters", () => {
    let reads = 0;
    const expired = {
      ...monitor,
      nextCheckAt: "2025-01-01T00:00:00.000Z",
      get extra() { reads++; return "unused"; },
    };
    expect(() => prepareIssueMonitorUpdate(issue, expired, actor, now))
      .toThrow("Monitor nextCheckAt must be in the future");
    expect(reads).toBe(0);
  });

  it("rejects an otherwise ordinary monitor with an extra function", () => {
    const withFunction = { ...monitor, extra: () => {} };
    expect(() => prepareIssueMonitorUpdate(issue, withFunction, actor, now))
      .toThrow(expect.objectContaining({ name: "DataCloneError" }));
  });

  it("rejects a proxy monitor before applying the monitor policy", () => {
    expect(() => prepareIssueMonitorUpdate(issue, new Proxy(monitor, {}), actor, now))
      .toThrow(expect.objectContaining({ name: "DataCloneError" }));
  });

  it("MON-1963 fix: an inherited nextCheckAt is still captured and persisted even though structuredClone drops it", () => {
    // Capture reads nextCheckAt once through the ordinary property-access chain
    // (own or inherited) before cloning, then pins that value back onto the
    // clone — so this specific field survives even though structuredClone still
    // drops every other inherited field (documented limitation below).
    const inherited = Object.assign(Object.create({ nextCheckAt: monitor.nextCheckAt }), { ...monitor });
    delete inherited.nextCheckAt;
    const result = prepareIssueMonitorUpdate(issue, inherited, actor, now);
    expect(result.executionPolicy).toMatchObject({ monitor: { nextCheckAt: monitor.nextCheckAt } });
  });

  it("documents that an inherited field other than nextCheckAt is still dropped by structuredClone", () => {
    const inherited = Object.assign(Object.create({ notes: "inherited note" }), { ...monitor });
    delete inherited.notes;
    const result = prepareIssueMonitorUpdate(issue, inherited, actor, now);
    expect((result.executionPolicy as { monitor?: { notes?: string | null } } | null)?.monitor?.notes ?? null).toBeNull();
  });
});

describe("structuredClone monitor input compatibility", () => {
  it("a shallow copy can revisit the original date getter through a nested cycle", () => {
    let reads = 0;
    const source = { get nextCheckAt() { reads++; return "future"; }, back: {} as object };
    source.back = { root: source };
    const date = source.nextCheckAt;
    const copy = { back: source.back, nextCheckAt: date };
    structuredClone(copy);
    expect(reads).toBe(2);
  });

  it("a shallow copy can run a later getter before reporting an uncloneable field", () => {
    let reads = 0;
    const source = { bad: () => {}, get later() { reads++; return 1; } };
    expect(() => structuredClone(source)).toThrow(expect.objectContaining({ name: "DataCloneError" }));
    expect(reads).toBe(0);
    expect(() => structuredClone({ ...source })).toThrow(expect.objectContaining({ name: "DataCloneError" }));
    expect(reads).toBe(1);
  });

  it("evaluates an own enumerable getter once with its original receiver", () => {
    let reads = 0;
    const monitor = { value: "ordinary", get serviceName() { reads++; return this.value; } };
    expect(structuredClone(monitor)).toEqual({ value: "ordinary", serviceName: "ordinary" });
    expect(reads).toBe(1);
  });

  it("drops inherited and non-enumerable fields", () => {
    const monitor = Object.assign(Object.create({ nextCheckAt: "inherited" }), { notes: "check" });
    Object.defineProperty(monitor, "serviceName", { value: "hidden", enumerable: false });
    const copy = structuredClone(monitor);
    expect(copy).toEqual({ notes: "check" });
    expect(copy.nextCheckAt).toBeUndefined();
    expect(copy.serviceName).toBeUndefined();
  });

  it("rejects functions and proxies rather than preserving the input", () => {
    expect(() => structuredClone({ notes: "check", extra: () => {} })).toThrow();
    expect(() => structuredClone(new Proxy({ notes: "check" }, {}))).toThrow();
  });
});
