import { describe, expect, it } from "vitest";
import { activeWatchPlanPlugin, attachWatchPlanEngine, serveWatchPlanPlugin } from "./port.js";
import { getMonitorKindDefinition } from "../monitor-registry.js";
import type { MonitorKindDefinition } from "../monitor-registry.js";

describe("watch-plan port (MON-1834 scaffold)", () => {
  it("reports inactive before the plugin's effect starts", () => {
    expect(activeWatchPlanPlugin()).toBe(false);
  });

  it("reports active while the plugin's effect runs, inactive once it stops", () => {
    const stop = serveWatchPlanPlugin();
    expect(activeWatchPlanPlugin()).toBe(true);
    stop();
    expect(activeWatchPlanPlugin()).toBe(false);
  });

  it("stopping is idempotent and does not clobber a later start", () => {
    const stopFirst = serveWatchPlanPlugin();
    const stopSecond = serveWatchPlanPlugin();
    stopFirst();
    // The second start is still the active one; the first stop must not undo it.
    expect(activeWatchPlanPlugin()).toBe(true);
    stopSecond();
    expect(activeWatchPlanPlugin()).toBe(false);
  });
});

describe("watch-plan engine registration (MON-1880)", () => {
  const KIND = "watch_plan";

  function engineDefinition(): MonitorKindDefinition {
    return { kind: KIND, evaluate: async () => null, pendingSkipReason: "watch_plan_pending" };
  }

  it("registers only once both the plugin is running and the engine is attached (plugin first)", () => {
    const stopPlugin = serveWatchPlanPlugin();
    expect(getMonitorKindDefinition(KIND)).toBeUndefined();
    const definition = engineDefinition();
    const detachEngine = attachWatchPlanEngine(definition);
    expect(getMonitorKindDefinition(KIND)).toBe(definition);
    detachEngine();
    expect(getMonitorKindDefinition(KIND)).toBeUndefined();
    stopPlugin();
  });

  it("registers only once both sides are up, in the opposite start order (engine first)", () => {
    const definition = engineDefinition();
    const detachEngine = attachWatchPlanEngine(definition);
    expect(getMonitorKindDefinition(KIND)).toBeUndefined();
    const stopPlugin = serveWatchPlanPlugin();
    expect(getMonitorKindDefinition(KIND)).toBe(definition);
    stopPlugin();
    expect(getMonitorKindDefinition(KIND)).toBeUndefined();
    detachEngine();
  });

  it("re-registers the same attached definition on a plugin restart (disable/enable without loss)", () => {
    const definition = engineDefinition();
    const detachEngine = attachWatchPlanEngine(definition);
    const stopFirst = serveWatchPlanPlugin();
    expect(getMonitorKindDefinition(KIND)).toBe(definition);
    stopFirst();
    expect(getMonitorKindDefinition(KIND)).toBeUndefined();
    const stopSecond = serveWatchPlanPlugin();
    expect(getMonitorKindDefinition(KIND)).toBe(definition);
    stopSecond();
    detachEngine();
  });

  it("stopping the plugin while the engine detaches first does not resurrect a stale registration", () => {
    const definition = engineDefinition();
    const detachEngine = attachWatchPlanEngine(definition);
    const stopPlugin = serveWatchPlanPlugin();
    expect(getMonitorKindDefinition(KIND)).toBe(definition);
    detachEngine();
    expect(getMonitorKindDefinition(KIND)).toBeUndefined();
    stopPlugin();
    expect(getMonitorKindDefinition(KIND)).toBeUndefined();
  });
});
