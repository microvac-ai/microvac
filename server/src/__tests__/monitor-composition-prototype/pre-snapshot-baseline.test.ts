import { describe, expect, it } from "vitest";
import { prepareIssueMonitorUpdate } from "../../services/issue-monitors.js";

const issue = { status: "in_progress", assigneeAgentId: "a", assigneeUserId: null, executionPolicy: null, executionState: null, monitorAttemptCount: 0 } as unknown as Parameters<typeof prepareIssueMonitorUpdate>[0];
const actor = { type: "agent", agentId: "a" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
const now = new Date("2026-01-01T00:00:00.000Z");
const future = "2026-01-01T02:00:00.000Z";
const expired = "2025-01-01T00:00:00.000Z";
const monitor = { nextCheckAt: future, notes: "check", kind: null, serviceName: null, externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null };
const run = (input: typeof monitor) => prepareIssueMonitorUpdate(issue, input, actor, now);

describe("actual pre-snapshot monitor service baseline", () => {
  it("rejects an expired date before reading an unrelated getter", () => {
    let reads = 0;
    const input = { ...monitor, nextCheckAt: expired, get extra() { reads++; return 1; } };
    expect(() => run(input)).toThrow("Monitor nextCheckAt must be in the future");
    expect(reads).toBe(0);
  });

  it("accepts function, proxy, and inherited-date inputs that structuredClone cannot preserve", () => {
    const inherited = Object.assign(Object.create({ nextCheckAt: future }), monitor);
    delete inherited.nextCheckAt;
    for (const input of [{ ...monitor, extra: () => {} }, new Proxy(monitor, {}), inherited]) {
      expect(() => run(input)).not.toThrow();
    }
    expect(() => structuredClone({ ...monitor, extra: () => {} })).toThrow();
    expect(() => structuredClone(new Proxy(monitor, {}))).toThrow();
    expect(structuredClone(inherited).nextCheckAt).toBeUndefined();
  });

  it("accepts a future-then-expired getter without a second date check", () => {
    let reads = 0;
    const input = { ...monitor, get nextCheckAt() { return ++reads === 1 ? future : expired; } };
    const result = run(input);
    expect(result.executionPolicy).toMatchObject({ monitor: { nextCheckAt: "2026-01-01T01:00:00.000Z" } });
    expect(reads).toBeGreaterThan(1);
  });
});
