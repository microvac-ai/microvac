import { describe, expect, it } from "vitest";
import { activeWatchPlanPlugin, serveWatchPlanPlugin } from "./port.js";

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
