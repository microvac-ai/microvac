// ADR 0037 / MON-1768: the watch-plan engine is a pure state machine so the
// ordering, wake-only-on-trouble and invalidation rules are unit-tested
// without a database or GitHub. `scheduler-hook.ts` is the only caller.
import { describe, expect, it } from "vitest";
import {
  advanceWatchPlan,
  initWatchPlan,
  resetWatchPlanForNewHead,
  type WatchPlanCheckDecision,
  type WatchPlanState,
} from "./engine.js";

const NOW = new Date("2026-12-15T10:00:00.000Z");

function plan(types: string[]): WatchPlanState {
  return initWatchPlan(types.map((type) => ({ type, params: {} })));
}

describe("initWatchPlan", () => {
  it("starts running at the first check, every check pending", () => {
    const state = plan(["pr_ci", "pr_merge"]);
    expect(state.status).toBe("running");
    expect(state.currentCheckIndex).toBe(0);
    expect(state.checks.map((c) => c.status)).toEqual(["pending", "pending"]);
    expect(state.outputs).toEqual({});
  });

  it("refuses an empty plan", () => {
    expect(() => initWatchPlan([])).toThrow(/at least one check/);
  });
});

describe("advanceWatchPlan", () => {
  it("reschedules without moving the plan while a check is pending", () => {
    const state = plan(["pr_ci", "pr_merge"]);
    const decision: WatchPlanCheckDecision = { outcome: "pending", nextCheckAt: new Date("2026-12-15T10:05:00.000Z"), note: "CI still running" };
    const result = advanceWatchPlan(state, decision, NOW);
    expect(result.signal).toEqual({ kind: "reschedule", nextCheckAt: decision.nextCheckAt });
    expect(result.state.currentCheckIndex).toBe(0);
    expect(result.state.status).toBe("running");
    expect(result.state.checks[0]!.attempts).toHaveLength(1);
    expect(result.state.checks[0]!.attempts[0]).toMatchObject({ outcome: "pending" });
  });

  it("advances to the next check and merges outputs when a check passes", () => {
    const state = plan(["pr_ci", "pr_merge"]);
    const decision: WatchPlanCheckDecision = { outcome: "passed", outputs: { headSha: "abc123" } };
    const result = advanceWatchPlan(state, decision, NOW);
    expect(result.signal).toEqual({ kind: "reschedule", nextCheckAt: NOW });
    expect(result.state.currentCheckIndex).toBe(1);
    expect(result.state.checks[0]).toMatchObject({ status: "passed", outputs: { headSha: "abc123" } });
    expect(result.state.checks[1]!.status).toBe("pending");
    expect(result.state.outputs).toEqual({ headSha: "abc123" });
  });

  it("marks the plan passed with no further check once the last one passes", () => {
    const state = plan(["pr_ci"]);
    const decision: WatchPlanCheckDecision = { outcome: "passed", outputs: { headSha: "abc123" } };
    const result = advanceWatchPlan(state, decision, NOW);
    expect(result.signal.kind).toBe("plan_passed");
    expect(result.state.status).toBe("passed");
  });

  it("pauses the plan and signals a wake report when a check fails", () => {
    const state = plan(["pr_ci", "pr_merge"]);
    const decision: WatchPlanCheckDecision = { outcome: "failed", reason: "CI failed: unit-tests" };
    const result = advanceWatchPlan(state, decision, NOW);
    expect(result.state.status).toBe("paused");
    expect(result.state.pausedReason).toBe("CI failed: unit-tests");
    expect(result.signal).toMatchObject({
      kind: "wake",
      report: { failedCheckIndex: 0, failedCheckType: "pr_ci", reason: "CI failed: unit-tests", passedCheckTypes: [] },
    });
  });

  it("reports already-passed checks in the wake report", () => {
    let state = plan(["pr_ci", "pr_merge", "npm_version"]);
    state = advanceWatchPlan(state, { outcome: "passed", outputs: { headSha: "a" } }, NOW).state;
    state = advanceWatchPlan(state, { outcome: "passed", outputs: { mergeSha: "b" } }, NOW).state;
    const result = advanceWatchPlan(state, { outcome: "failed", reason: "npm lag" }, NOW);
    expect(result.signal).toMatchObject({
      kind: "wake",
      report: { failedCheckIndex: 2, failedCheckType: "npm_version", passedCheckTypes: ["pr_ci", "pr_merge"] },
    });
  });

  it("refuses to advance a plan that already reached a terminal status", () => {
    const state = plan(["pr_ci"]);
    const passed = advanceWatchPlan(state, { outcome: "passed", outputs: {} }, NOW).state;
    expect(() => advanceWatchPlan(passed, { outcome: "passed", outputs: {} }, NOW)).toThrow(/terminal/);
  });
});

describe("resetWatchPlanForNewHead", () => {
  it("does nothing the first time a head is recorded", () => {
    const state = plan(["pr_ci", "pr_merge"]);
    const result = resetWatchPlanForNewHead(state, "sha-1");
    expect(result.reset).toBe(false);
    expect(result.state.headSha).toBe("sha-1");
  });

  it("resets a running plan to the first check when the head changes", () => {
    let state = plan(["pr_ci", "pr_merge"]);
    state = resetWatchPlanForNewHead(state, "sha-1").state;
    state = advanceWatchPlan(state, { outcome: "passed", outputs: { headSha: "sha-1" } }, NOW).state;
    const result = resetWatchPlanForNewHead(state, "sha-2");
    expect(result.reset).toBe(true);
    expect(result.state.currentCheckIndex).toBe(0);
    expect(result.state.status).toBe("running");
    expect(result.state.outputs).toEqual({});
    expect(result.state.checks.every((c) => c.status === "pending")).toBe(true);
    expect(result.state.headSha).toBe("sha-2");
  });

  it("resets a paused plan the same way, without a second wake (the caller does not wake here)", () => {
    let state = plan(["pr_ci"]);
    state = resetWatchPlanForNewHead(state, "sha-1").state;
    state = advanceWatchPlan(state, { outcome: "failed", reason: "CI failed" }, NOW).state;
    expect(state.status).toBe("paused");
    const result = resetWatchPlanForNewHead(state, "sha-2");
    expect(result.reset).toBe(true);
    expect(result.state.status).toBe("running");
    expect(result.state.pausedReason).toBeNull();
  });

  it("leaves the plan untouched while the head is unchanged", () => {
    let state = plan(["pr_ci"]);
    state = resetWatchPlanForNewHead(state, "sha-1").state;
    const result = resetWatchPlanForNewHead(state, "sha-1");
    expect(result.reset).toBe(false);
    expect(result.state).toBe(state);
  });
});
