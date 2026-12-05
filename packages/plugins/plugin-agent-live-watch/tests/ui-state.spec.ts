import { describe, expect, it } from "vitest";
import { deriveLiveRunPanelState } from "../src/ui/index.js";
import type { PluginAgentRunWatchResult } from "@paperclipai/plugin-sdk/ui";

function watch(overrides: Partial<PluginAgentRunWatchResult>): PluginAgentRunWatchResult {
  return {
    issueFound: true,
    running: false,
    runId: null,
    issueStatus: null,
    events: [],
    hydrated: false,
    connected: false,
    accessLost: false,
    error: null,
    ...overrides,
  };
}

describe("deriveLiveRunPanelState", () => {
  it("shows the idle state when the issue has no active run (no polling fallback)", () => {
    expect(deriveLiveRunPanelState(watch({ running: false }))).toEqual({ kind: "idle" });
  });

  it("shows a connecting state until the live transcript backlog is hydrated", () => {
    expect(deriveLiveRunPanelState(watch({ running: true, runId: "run-1", hydrated: false }))).toEqual({
      kind: "connecting",
    });
  });

  it("renders live events once connected and hydrated (criterion 2)", () => {
    const events = [{ text: "hello" }];
    expect(
      deriveLiveRunPanelState(watch({ running: true, runId: "run-1", hydrated: true, connected: true, events })),
    ).toEqual({ kind: "live", events });
  });

  it("closes the live view as soon as access to the issue is lost (criterion 3)", () => {
    expect(
      deriveLiveRunPanelState(
        watch({ running: true, runId: "run-1", hydrated: true, accessLost: true, issueFound: false }),
      ),
    ).toEqual({ kind: "accessLost" });
  });

  it("surfaces a transcript error distinctly from access loss", () => {
    expect(
      deriveLiveRunPanelState(watch({ running: true, runId: "run-1", hydrated: true, error: "boom" })),
    ).toEqual({ kind: "error", message: "boom" });
  });
});
