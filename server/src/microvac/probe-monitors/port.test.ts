// @vitest-environment node
import { describe, expect, it, afterEach } from "vitest";
import type { Db } from "@paperclipai/db";
import { getMonitorKindDefinition, registerMonitorKind, unregisterMonitorKind, type MonitorKindDefinition } from "../monitor-registry.js";
import { probeMonitorsPort, attachProbeMonitorsDatabase, PROBE_MONITOR_PLUGIN_KINDS, __resetProbeMonitorsPortForTests } from "./port.js";

const dummyDb = {} as Db;

function makePort() {
  return probeMonitorsPort()({} as never);
}

describe("probeMonitorsPort (MON-1846, ADR 0032)", () => {
  afterEach(() => {
    for (const kind of PROBE_MONITOR_PLUGIN_KINDS) unregisterMonitorKind(kind);
    __resetProbeMonitorsPortForTests();
  });

  it("registers the three probe monitor kinds once the database is attached", () => {
    attachProbeMonitorsDatabase(dummyDb);
    const unregister = makePort().register();
    for (const kind of PROBE_MONITOR_PLUGIN_KINDS) {
      expect(getMonitorKindDefinition(kind)).toBeDefined();
    }
    unregister();
    for (const kind of PROBE_MONITOR_PLUGIN_KINDS) {
      expect(getMonitorKindDefinition(kind)).toBeUndefined();
    }
  });

  it("defers arming until the database is attached, then arms once it is", () => {
    const unregister = makePort().register();
    for (const kind of PROBE_MONITOR_PLUGIN_KINDS) {
      expect(getMonitorKindDefinition(kind)).toBeUndefined();
    }
    attachProbeMonitorsDatabase(dummyDb);
    for (const kind of PROBE_MONITOR_PLUGIN_KINDS) {
      expect(getMonitorKindDefinition(kind)).toBeDefined();
    }
    unregister();
  });

  it("unregistering does not touch an unrelated kind registered by another plugin", () => {
    const otherDefinition: MonitorKindDefinition = {
      kind: "github_pr_checks",
      evaluate: async () => null,
      pendingSkipReason: "pr_ci_pending",
    };
    registerMonitorKind(otherDefinition);
    attachProbeMonitorsDatabase(dummyDb);
    const unregister = makePort().register();
    expect(getMonitorKindDefinition("github_pr_checks")).toBe(otherDefinition);
    unregister();
    expect(getMonitorKindDefinition("github_pr_checks")).toBe(otherDefinition);
    unregisterMonitorKind("github_pr_checks");
  });
});
