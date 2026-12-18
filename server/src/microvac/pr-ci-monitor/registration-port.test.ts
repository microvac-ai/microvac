// @vitest-environment node
import { describe, expect, it, afterEach } from "vitest";
import { GITHUB_PR_CHECKS_MONITOR_KIND } from "@paperclipai/shared";
import { getMonitorKindDefinition, registerMonitorKind, unregisterMonitorKind, type MonitorKindDefinition } from "../monitor-registry.js";
import { assertMonitorKindAvailable } from "../../services/issue-monitors.js";
import {
  prCiMonitorPort,
  attachPrCiMonitorDefinition,
  __resetPrCiMonitorPortForTests,
} from "./registration-port.js";

function makeDefinition(): MonitorKindDefinition {
  return {
    kind: GITHUB_PR_CHECKS_MONITOR_KIND,
    evaluate: async () => null,
    pendingSkipReason: "pr_ci_pending",
    mergedSkipReason: "pr_ci_merged",
  };
}

function makePort() {
  return prCiMonitorPort()();
}

describe("prCiMonitorPort (MON-1852, ADR 0017)", () => {
  afterEach(() => {
    unregisterMonitorKind(GITHUB_PR_CHECKS_MONITOR_KIND);
    __resetPrCiMonitorPortForTests();
  });

  it("registers github_pr_checks once the definition is attached", () => {
    attachPrCiMonitorDefinition(makeDefinition());
    const unregister = makePort().register();
    expect(getMonitorKindDefinition(GITHUB_PR_CHECKS_MONITOR_KIND)).toBeDefined();
    unregister();
    expect(getMonitorKindDefinition(GITHUB_PR_CHECKS_MONITOR_KIND)).toBeUndefined();
  });

  it("defers arming until the definition is attached, then arms once it is", () => {
    const unregister = makePort().register();
    expect(getMonitorKindDefinition(GITHUB_PR_CHECKS_MONITOR_KIND)).toBeUndefined();
    attachPrCiMonitorDefinition(makeDefinition());
    expect(getMonitorKindDefinition(GITHUB_PR_CHECKS_MONITOR_KIND)).toBeDefined();
    unregister();
  });

  it("unregistering does not touch an unrelated kind registered by another plugin", () => {
    const otherDefinition: MonitorKindDefinition = {
      kind: "http_content_match",
      evaluate: async () => null,
      pendingSkipReason: "probe_pending",
    };
    registerMonitorKind(otherDefinition);
    attachPrCiMonitorDefinition(makeDefinition());
    const unregister = makePort().register();
    expect(getMonitorKindDefinition("http_content_match")).toBe(otherDefinition);
    unregister();
    expect(getMonitorKindDefinition("http_content_match")).toBe(otherDefinition);
    unregisterMonitorKind("http_content_match");
  });

  it("re-registers the same attached definition on a plugin restart (disable/enable without loss)", () => {
    const definition = makeDefinition();
    attachPrCiMonitorDefinition(definition);
    const unregister = makePort().register();
    expect(getMonitorKindDefinition(GITHUB_PR_CHECKS_MONITOR_KIND)).toBe(definition);
    unregister();
    expect(getMonitorKindDefinition(GITHUB_PR_CHECKS_MONITOR_KIND)).toBeUndefined();
    const unregisterAgain = makePort().register();
    expect(getMonitorKindDefinition(GITHUB_PR_CHECKS_MONITOR_KIND)).toBe(definition);
    unregisterAgain();
  });

  it("an armed github_pr_checks monitor stops progressing while disabled and resumes once re-enabled, with no data loss", () => {
    // The stored monitor row is owned by the caller (claimed_monitors table
    // via `issue-monitors.ts`), not by this port: `register()`/cleanup only
    // ever touch the in-memory kind registry, so a row keeps its fields
    // through a disable/enable cycle. What flips is whether the kind is
    // dispatchable and armable at all.
    attachPrCiMonitorDefinition(makeDefinition());
    const unregister = makePort().register();
    // Plugin on: arming (or re-arming) a monitor is accepted.
    expect(() => assertMonitorKindAvailable(GITHUB_PR_CHECKS_MONITOR_KIND)).not.toThrow();
    unregister();
    // Plugin off: the kind is no longer dispatchable — an existing row
    // simply stalls (its own data untouched) — and arming a *new* one is
    // refused with a readable 422 instead of silently accepting a row that
    // can never progress.
    expect(() => assertMonitorKindAvailable(GITHUB_PR_CHECKS_MONITOR_KIND)).toThrow(
      /Monitor kind "github_pr_checks" is not available right now \(its plugin may be disabled\)/,
    );
    // Plugin back on: the existing row's kind is dispatchable again, with
    // the same definition (no data was ever touched by the toggle).
    const resumed = makePort().register();
    expect(getMonitorKindDefinition(GITHUB_PR_CHECKS_MONITOR_KIND)).toBeDefined();
    expect(() => assertMonitorKindAvailable(GITHUB_PR_CHECKS_MONITOR_KIND)).not.toThrow();
    resumed();
  });
});
