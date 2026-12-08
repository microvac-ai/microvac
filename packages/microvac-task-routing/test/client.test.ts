import { describe, expect, it } from "vitest";
import { cleanSettings, settingsPath, type TaskRoutingSettings } from "../src/settings-model.js";

const draft: TaskRoutingSettings = {
  enabled: true,
  minProbability: 0.7,
  minMargin: 0.15,
  hesitation: "decision-card",
  fallbackAgentId: "haruki",
  allowlist: [
    { model: " claude-sonnet-5 ", effort: " low ", whenToUse: "  " },
    { model: "", effort: "high" },
    { model: "claude-opus-5-5", effort: "", whenToUse: "Hard work" },
  ],
  projectRouting: true,
  reservedProjects: true,
  decisionOrder: "project-first",
};

describe("settings panel", () => {
  it("cleans a draft before saving", () => {
    expect(cleanSettings(draft)).toEqual({
      ...draft,
      fallbackAgentId: null,
      allowlist: [
        { model: "claude-sonnet-5", effort: "low" },
        { model: "claude-opus-5-5", effort: null, whenToUse: "Hard work" },
      ],
    });
    expect(cleanSettings({ ...draft, hesitation: "fallback-agent" }).fallbackAgentId).toBe("haruki");
  });

  it("reads and writes the company's settings", () => {
    expect(settingsPath("c1")).toBe("/companies/c1/microvac/task-routing");
  });
});
