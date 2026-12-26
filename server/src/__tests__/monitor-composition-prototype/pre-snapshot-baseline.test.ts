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

  it("shows eager snapshotting reverses timeout and unrelated getter errors at the real service boundary", () => {
    const board = { type: "board" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const timeoutError = new Error("timeout getter");
    const extraError = new Error("extra getter");
    const makeInput = () => {
      const { timeoutAt: _timeoutAt, ...rest } = monitor;
      return {
        ...rest,
        get extra() { throw extraError; },
        get timeoutAt(): string | null { throw timeoutError; },
      };
    };
    const direct = makeInput();
    expect(() => prepareIssueMonitorUpdate(issue, direct, board, now)).toThrow(timeoutError);
    const copied = makeInput();
    expect(Date.parse(copied.nextCheckAt)).toBeGreaterThan(now.getTime());
    expect(() => structuredClone(copied)).toThrow(extraError);
  });

  it("cannot intercept a timeout getter closing over the original monitor with a wrapper", () => {
    const board = { type: "board" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const failure = new Error("timeout getter");
    let sourceReads = 0;
    let wrappedReads = 0;
    const source = {
      ...monitor,
      get nextCheckAt() { sourceReads++; return future; },
      get timeoutAt(): string | null {
        void source.nextCheckAt;
        throw failure;
      },
    };
    const captured = source.nextCheckAt;
    const wrapped = new Proxy(source, {
      get(target, key, receiver) {
        if (key === "nextCheckAt") {
          wrappedReads++;
          return captured;
        }
        return Reflect.get(target, key, receiver);
      },
    });
    expect(() => prepareIssueMonitorUpdate(issue, wrapped, board, now)).toThrow(failure);
    expect(wrappedReads).toBe(1);
    expect(sourceReads).toBe(2);
  });

  it("cannot replace a non-configurable source getter before running a closed-over timeout getter", () => {
    const board = { type: "board" } as Parameters<typeof prepareIssueMonitorUpdate>[2];
    const failure = new Error("timeout getter");
    let sourceReads = 0;
    const source = { ...monitor };
    Object.defineProperty(source, "nextCheckAt", {
      configurable: false,
      enumerable: true,
      get() { sourceReads++; return future; },
    });
    Object.defineProperty(source, "timeoutAt", {
      configurable: false,
      enumerable: true,
      get() { void source.nextCheckAt; throw failure; },
    });
    Object.preventExtensions(source);
    const captured = source.nextCheckAt;
    expect(Reflect.defineProperty(source, "nextCheckAt", { value: captured })).toBe(false);
    const wrapped = new Proxy(source, {
      get(target, key, receiver) {
        return key === "nextCheckAt" ? captured : Reflect.get(target, key, receiver);
      },
    });
    expect(() => prepareIssueMonitorUpdate(issue, wrapped, board, now)).toThrow(failure);
    expect(sourceReads).toBe(2);
  });

  it("accepts a future-then-expired getter without a second date check", () => {
    let reads = 0;
    const input = { ...monitor, get nextCheckAt() { return ++reads === 1 ? future : expired; } };
    const result = run(input);
    expect(result.executionPolicy).toMatchObject({ monitor: { nextCheckAt: "2026-01-01T01:00:00.000Z" } });
    expect(reads).toBeGreaterThan(1);
  });
});
