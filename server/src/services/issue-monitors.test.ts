import { describe, expect, it } from "vitest";
import { applyAgentExternalMonitorLimits, prepareIssueMonitorUpdate } from "./issue-monitors.js";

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
