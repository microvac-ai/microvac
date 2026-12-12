import { describe, expect, it } from "vitest";
import { scheduledMonitorCheckAt } from "./scheduled-monitor.js";

describe("scheduled monitor facts", () => {
  it("returns only a valid scheduled check without an active run", () => {
    const date = "2026-12-12T15:15:00Z";
    expect(scheduledMonitorCheckAt({ nextCheckAt: date, monitorStatus: "scheduled", executionRunId: null })).toBe(date);
    expect(scheduledMonitorCheckAt({ nextCheckAt: date, monitorStatus: null, executionRunId: null })).toBe(date);
    expect(scheduledMonitorCheckAt({ nextCheckAt: date, monitorStatus: "triggered", executionRunId: null })).toBeNull();
    expect(scheduledMonitorCheckAt({ nextCheckAt: date, monitorStatus: "scheduled", executionRunId: "run" })).toBeNull();
    expect(scheduledMonitorCheckAt({ nextCheckAt: "invalid", monitorStatus: "scheduled", executionRunId: null })).toBeNull();
    expect(scheduledMonitorCheckAt({ nextCheckAt: null, monitorStatus: "scheduled", executionRunId: null })).toBeNull();
  });
});
