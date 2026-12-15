import { describe, expect, it } from "vitest";
import {
  DEPENDENCY_WAKE_MAX_BACKOFF_MS,
  decideDependencyWakeCircuit,
  dependencyWakeBackoffMs,
  type DependencyWakeRunSample,
} from "./dependency-wake-circuit-breaker.js";

const now = Date.parse("2099-01-01T12:00:00.000Z");
let nextId = 0;

function run(
  status: string,
  minutesAgo: number,
  id = `run-${nextId++}`,
  errorCode: string | null = null,
): DependencyWakeRunSample {
  return { id, status, finishedAt: new Date(now - minutesAgo * 60_000), errorCode };
}

function decide(runs: DependencyWakeRunSample[], latestBlockerChangeAt: Date | null = null) {
  return decideDependencyWakeCircuit({ runs, latestBlockerChangeAt, now });
}

describe("dependencyWakeBackoffMs", () => {
  it("grows by five per failure and is capped", () => {
    expect([1, 2, 3, 4].map(dependencyWakeBackoffMs)).toEqual([60_000, 300_000, 1_500_000, 7_500_000]);
    expect(dependencyWakeBackoffMs(50)).toBe(DEPENDENCY_WAKE_MAX_BACKOFF_MS);
  });
});

describe("decideDependencyWakeCircuit", () => {
  it("stays closed with no failed runs", () => {
    expect(decide([])).toEqual({ state: "closed", consecutiveFailures: 0 });
    expect(decide([run("succeeded", 0)])).toEqual({ state: "closed", consecutiveFailures: 0 });
  });

  it("backs off after a recent failure and closes once the backoff has passed", () => {
    expect(decide([run("failed", 0)])).toEqual({ state: "backoff", consecutiveFailures: 1, retryAt: now + 60_000 });
    expect(decide([run("failed", 2)]).state).toBe("closed");
    expect(decide([run("failed", 2), run("timed_out", 3)])).toMatchObject({ state: "backoff", consecutiveFailures: 2 });
  });

  it("probes again after the capped backoff, however long the streak", () => {
    const streak = Array.from({ length: 12 }, (_, index) => run("failed", 24 * 60 + 1 + index));
    expect(decide(streak)).toEqual({ state: "closed", consecutiveFailures: 12 });
  });

  it("counts a failed run once even when several wake receipts point to it", () => {
    expect(decide([run("failed", 3, "same"), run("failed", 3, "same"), run("failed", 3, "same")]))
      .toEqual({ state: "closed", consecutiveFailures: 1 });
  });

  it("treats interrupted runs as neutral", () => {
    expect(decide([run("interrupted", 0), run("failed", 1), run("failed", 2)]))
      .toMatchObject({ state: "backoff", consecutiveFailures: 2 });
  });

  it("resets on a run that did not fail, whatever woke it", () => {
    expect(decide([run("failed", 0), run("succeeded", 1), run("failed", 2), run("failed", 3)]))
      .toMatchObject({ state: "backoff", consecutiveFailures: 1 });
    expect(decide([run("cancelled", 0), run("failed", 1)])).toEqual({ state: "closed", consecutiveFailures: 0 });
  });

  it("orders runs by finish time", () => {
    expect(decide([run("failed", 2), run("succeeded", 3), run("failed", 0)]))
      .toMatchObject({ state: "backoff", consecutiveFailures: 2 });
  });

  it("ignores failures from before the latest blocker change", () => {
    const runs = [run("failed", 0), run("failed", 2), run("failed", 3)];
    expect(decide(runs, new Date(now - 90_000))).toMatchObject({ state: "backoff", consecutiveFailures: 1 });
    expect(decide(runs, new Date(now))).toEqual({ state: "closed", consecutiveFailures: 0 });
  });

  // MON-1778: a run the admission gate cancels before adapter invocation never
  // executed, so it leaves the same dependency-ready state behind as the wake
  // that produced it. Counting it like a failure is what throttles the
  // issue_blockers_resolved backstop instead of re-emitting a wake every sweep.
  describe("admission-gate cancellations (MON-1778)", () => {
    it("counts an agent_wip_limit cancellation toward the backoff streak", () => {
      expect(decide([run("cancelled", 0, undefined, "agent_wip_limit")]))
        .toEqual({ state: "backoff", consecutiveFailures: 1, retryAt: now + 60_000 });
    });

    it("counts a streak of wip-limit cancellations like repeated failures", () => {
      expect(decide([
        run("cancelled", 0, undefined, "agent_wip_limit"),
        run("cancelled", 1, undefined, "agent_wip_limit"),
        run("cancelled", 2, undefined, "agent_wip_limit"),
      ])).toMatchObject({ state: "backoff", consecutiveFailures: 3 });
    });

    it("counts the daily run and cost cap cancellations the same way", () => {
      expect(decide([run("cancelled", 0, undefined, "heartbeat.daily_run_limit")]))
        .toMatchObject({ state: "backoff", consecutiveFailures: 1 });
      expect(decide([run("cancelled", 0, undefined, "heartbeat.daily_cost_limit")]))
        .toMatchObject({ state: "backoff", consecutiveFailures: 1 });
    });

    it("still resets on a cancellation with no recognized admission-gate error code", () => {
      expect(decide([run("cancelled", 0, undefined, "some_other_reason"), run("failed", 1)]))
        .toEqual({ state: "closed", consecutiveFailures: 0 });
      expect(decide([run("cancelled", 0), run("failed", 1)])).toEqual({ state: "closed", consecutiveFailures: 0 });
    });

    it("clears the streak once a wip-limit cycle is followed by a successful run", () => {
      expect(decide([
        run("succeeded", 0),
        run("cancelled", 1, undefined, "agent_wip_limit"),
        run("cancelled", 2, undefined, "agent_wip_limit"),
      ])).toEqual({ state: "closed", consecutiveFailures: 0 });
    });
  });
});
