import { describe, expect, it } from "vitest";
import type { WatchPlanRow } from "@paperclipai/db";
import { toWatchPlanView } from "./view.js";

function row(overrides: Partial<WatchPlanRow> = {}): WatchPlanRow {
  return {
    id: "plan-1",
    companyId: "company-1",
    issueId: "issue-1",
    status: "running",
    currentCheckIndex: 1,
    checks: [
      { type: "pr_ci", params: { prUrl: "https://github.com/microvac-ai/microvac/pull/1" }, status: "passed", outputs: { sha: "abc" }, attempts: [] },
      { type: "pr_merge", params: { prUrl: "https://github.com/microvac-ai/microvac/pull/1" }, status: "pending", outputs: null, attempts: [] },
    ],
    outputs: { sha: "abc" },
    headSha: "abc",
    pausedReason: null,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:05:00.000Z"),
    ...overrides,
  };
}

describe("toWatchPlanView", () => {
  it("keeps the check order and drops params/attempts the checklist does not show", () => {
    const view = toWatchPlanView(row(), new Date("2026-12-01T00:10:00.000Z"));
    expect(view.checks).toEqual([
      { type: "pr_ci", status: "passed" },
      { type: "pr_merge", status: "pending" },
    ]);
    expect(view.currentCheckIndex).toBe(1);
    expect(view.headSha).toBe("abc");
    expect(view.updatedAt).toBe("2026-12-01T00:05:00.000Z");
  });

  it("surfaces nextCheckAt only while the plan is running", () => {
    const nextCheckAt = new Date("2026-12-01T00:10:00.000Z");
    expect(toWatchPlanView(row({ status: "running" }), nextCheckAt).nextCheckAt).toBe(nextCheckAt.toISOString());
    expect(toWatchPlanView(row({ status: "paused", pausedReason: "CI failed" }), nextCheckAt).nextCheckAt).toBeNull();
    expect(toWatchPlanView(row({ status: "passed" }), nextCheckAt).nextCheckAt).toBeNull();
    expect(toWatchPlanView(row({ status: "running" }), null).nextCheckAt).toBeNull();
  });

  it("carries the paused reason through unchanged", () => {
    const view = toWatchPlanView(row({ status: "paused", pausedReason: "pr_ci failed: checks did not pass" }), null);
    expect(view.status).toBe("paused");
    expect(view.pausedReason).toBe("pr_ci failed: checks did not pass");
  });
});
