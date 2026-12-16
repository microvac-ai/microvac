import { describe, expect, it } from "vitest";
import { getMonitorKindDefinition, registerMonitorKind, type MonitorKindDefinition } from "./monitor-registry.js";

function definition(): MonitorKindDefinition {
  return { kind: "test_lifecycle", evaluate: async () => null, pendingSkipReason: "pending" };
}

describe("monitor registration lifetime", () => {
  it("removes a stopped registration without removing its replacement", () => {
    const first = definition();
    const second = definition();
    const stopFirst = registerMonitorKind(first);
    const stopSecond = registerMonitorKind(second);
    stopFirst();
    expect(getMonitorKindDefinition(first.kind)).toBe(second);
    stopSecond();
    expect(getMonitorKindDefinition(first.kind)).toBeUndefined();
  });
});
