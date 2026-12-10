import { describe, expect, it } from "vitest";
import { applyAgentExternalMonitorLimits } from "./issue-monitors.js";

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
});
