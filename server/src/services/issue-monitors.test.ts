import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { __unregisterMonitorKindForTests, registerMonitorKind as registerSharedMonitorKind } from "@paperclipai/shared";
import { applyAgentExternalMonitorLimits, assertMonitorKindAvailable, prepareIssueMonitorUpdate, setTaskMonitorSchema } from "./issue-monitors.js";
import { registerMonitorKind, unregisterMonitorKind } from "../microvac/monitor-registry.js";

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
