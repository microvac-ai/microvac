import { describe, expect, it } from "vitest";
import { cleanSettings, settingsPath, toggleEntryAgent, type TaskRoutingSettings } from "../src/settings-model.js";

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

  it("keeps the providers, the pinned agents and the quota limit it does not edit (MON-1368)", () => {
    const saved = cleanSettings({
      ...draft,
      allowlist: [{ model: "gpt-6.1-terra", effort: "medium", provider: " openai-codex " }],
      pinnedModelAgentIds: ["rei"],
      quotaLimit: 85,
    });
    expect(saved.allowlist).toEqual([{ model: "gpt-6.1-terra", effort: "medium", provider: "openai-codex" }]);
    expect(saved).toMatchObject({ pinnedModelAgentIds: ["rei"], quotaLimit: 85 });
  });

  it("toggles the agents an entry is reserved to and keeps them on save", () => {
    const entry = { model: "gpt-6-luna", effort: "medium" };
    const reserved = toggleEntryAgent(toggleEntryAgent(entry, "takumi"), "kael");
    expect(reserved.agentIds).toEqual(["takumi", "kael"]);
    expect(toggleEntryAgent(toggleEntryAgent(reserved, "takumi"), "kael")).toEqual(entry);
    expect(cleanSettings({ ...draft, allowlist: [reserved] }).allowlist).toEqual([{ ...entry, agentIds: ["takumi", "kael"] }]);
  });

  it("reads and writes the company's settings", () => {
    expect(settingsPath("c1")).toBe("/companies/c1/microvac/task-routing");
  });
});
