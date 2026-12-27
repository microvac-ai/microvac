import { describe, expect, it } from "vitest";
import {
  admissionBlock, budgetStatusFromObserved, budgetWindow, hardStopReached, scopePauseBlock, shouldResolveSoftIncident, softIncidentDue,
  type BudgetLimit, type BudgetUsage,
} from "./policy.js";

const limit = (over: Partial<BudgetLimit> = {}): BudgetLimit => ({
  metric: "billed_cents", amount: 1000, warnPercent: 80, isActive: true, hardStopEnabled: true,
  notifyEnabled: true, unpricedUsagePolicy: "block", ...over,
});
const usage = (totalExact: string, over: Partial<BudgetUsage> = {}): BudgetUsage => ({
  totalExact, unpricedEventCount: 0, unknownBrowserRunCount: 0, ...over,
});

describe("hardStopReached", () => {
  it("stops exactly at the limit, not just below it", () => {
    expect(hardStopReached(limit(), usage("999.9999999"))).toBe(false);
    expect(hardStopReached(limit(), usage("1000"))).toBe(true);
  });
  it("stops on usage without a price, unless the operator allows it", () => {
    expect(hardStopReached(limit(), usage("0", { unpricedEventCount: 1 }))).toBe(true);
    expect(hardStopReached(limit(), usage("0", { unknownBrowserRunCount: 1 }))).toBe(true);
    expect(hardStopReached(limit({ unpricedUsagePolicy: "allow" }), usage("0", { unpricedEventCount: 1 }))).toBe(false);
  });
  it.each([{ metric: "quota_percent" }, { isActive: false }, { hardStopEnabled: false }, { amount: 0 }])(
    "never stops with %o", (over) => expect(hardStopReached(limit(over), usage("5000"))).toBe(false));
});

describe("warnings", () => {
  it("warns from the threshold until the hard stop", () => {
    expect(softIncidentDue(limit(), usage("799"))).toBe(false);
    expect(softIncidentDue(limit(), usage("800"))).toBe(true);
    expect(softIncidentDue(limit(), usage("1000"))).toBe(false);
    expect(softIncidentDue(limit({ hardStopEnabled: false }), usage("1000"))).toBe(true);
    expect(softIncidentDue(limit({ notifyEnabled: false }), usage("800"))).toBe(false);
  });
  it("does not warn when usage without a price already stops the work", () => {
    const unpriced = usage("800", { unpricedEventCount: 1 });
    expect(hardStopReached(limit(), unpriced)).toBe(true);
    expect(softIncidentDue(limit(), unpriced)).toBe(false);
    expect(softIncidentDue(limit({ unpricedUsagePolicy: "allow" }), unpriced)).toBe(true);
  });
  it("rounds the threshold up to a whole cent", () => {
    expect(softIncidentDue(limit({ amount: 101 }), usage("80.9"))).toBe(false);
    expect(softIncidentDue(limit({ amount: 101 }), usage("81"))).toBe(true);
  });
  it("closes a warning below the threshold or when the policy no longer notifies", () => {
    expect(shouldResolveSoftIncident(limit(), usage("799"))).toBe(true);
    expect(shouldResolveSoftIncident(limit(), usage("800"))).toBe(false);
    expect(shouldResolveSoftIncident(limit({ isActive: false }), usage("800"))).toBe(true);
    expect(shouldResolveSoftIncident(limit({ notifyEnabled: false }), usage("800"))).toBe(true);
  });
  it("summarizes the status", () => {
    expect(["0", "800", "1000"].map((total) => budgetStatusFromObserved(total, 1000, 80))).toEqual(["ok", "warning", "hard_stop"]);
    expect(budgetStatusFromObserved("5000", 0, 80)).toBe("ok");
  });
});

it("uses the UTC month, across a year end", () => {
  expect(budgetWindow("calendar_month_utc", new Date("2026-12-31T23:59:59Z"))).toEqual({
    start: new Date("2026-12-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z"),
  });
  expect(budgetWindow("lifetime", new Date("2026-12-31T00:00:00Z")).start).toEqual(new Date(0));
});

it("blocks a paused scope, but leaves an agent pause to the agent lifecycle", () => {
  const paused = { name: "X", paused: true, pauseReason: "manual" as const };
  expect(scopePauseBlock("project", "p", paused, true)?.reason).toContain("Project is paused");
  expect(scopePauseBlock("agent", "a", paused, true)).toBeNull();
  expect(scopePauseBlock("agent", "a", { ...paused, pauseReason: "budget" }, false)?.reason).toContain("requires a policy");
  expect(scopePauseBlock("company", "c", { ...paused, pauseReason: "budget" }, true)).toBeNull();
});

describe("admissionBlock", () => {
  const open = { name: "X", paused: false, pauseReason: null };
  const company = { scopeType: "company" as const, scopeId: "c", scope: open, policies: [{ policy: limit(), observed: usage("10") }] };
  const project = { scopeType: "project" as const, scopeId: "p", scope: { ...open, name: "P" }, policies: [{ policy: limit(), observed: usage("1000") }] };

  it("admits work when every scope is open, with or without a policy", () => {
    expect(admissionBlock([company, { ...project, policies: [] }])).toBeNull();
  });
  it("names the scope that refuses and says why", () => {
    expect(admissionBlock([company, project])).toEqual({
      scopeType: "project", scopeId: "p", scopeName: "P",
      reason: "Project cannot start work because its budget hard-stop is still exceeded.",
    });
  });
  it("tells usage without a price from a reached limit", () => {
    const unpriced = { ...company, policies: [{ policy: limit(), observed: usage("10", { unpricedEventCount: 1 }) }] };
    expect(admissionBlock([unpriced])?.reason).toBe("Company cannot start work because recorded usage has no reliable price.");
  });
  it("does not wait for the release of a stale budget pause", () => {
    expect(admissionBlock([{ ...company, scope: { ...open, paused: true, pauseReason: "budget" } }])).toBeNull();
  });
});
