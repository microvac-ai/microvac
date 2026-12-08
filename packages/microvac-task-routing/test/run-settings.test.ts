import { describe, expect, it } from "vitest";
import { chooseRunSettings, runSettingsLabel } from "../src/run-settings.js";
import { normalizeSettings, readChoice, type Agent } from "../src/routing.js";

const settings = normalizeSettings({
  enabled: true,
  quotaLimit: 90,
  pinnedModelAgentIds: ["rei"],
  allowlist: [
    { model: "claude-haiku-5-5", effort: "low", provider: "anthropic" },
    { model: "claude-sonnet-5", effort: "low", provider: "anthropic" },
    { model: "claude-sonnet-5", effort: "medium", provider: "anthropic" },
    { model: "gpt-6.1-terra", effort: "medium", provider: "openai-codex" },
    { model: "claude-opus-5-5", effort: "high", provider: "anthropic" },
  ],
});
const options = [...settings.allowlist.map((entry) => `${entry.model}@${entry.effort}`), "keep"];

function agent(id: string, overrides: Partial<Agent> = {}): Agent {
  return { id, name: id, title: null, capabilities: null, status: "idle", model: "claude-sonnet-5", effort: "medium", provider: "anthropic", ...overrides };
}

function reading(choice: string, probabilities: Record<string, number> = { [choice]: 0.9 }) {
  return readChoice({ type: "choice", choice, probabilities }, options)!;
}

describe("chooseRunSettings", () => {
  it("applies a confident decider choice whose provider has quota", () => {
    expect(chooseRunSettings({ reading: reading("claude-haiku-5-5@low"), agent: agent("kaito"), settings, usage: { anthropic: 40 } })).toEqual({
      entry: { model: "claude-haiku-5-5", effort: "low", provider: "anthropic" },
      model: "claude-haiku-5-5",
      effort: "low",
      source: "decider",
    });
  });

  it("keeps the agent's model when the decider says keep, and names it", () => {
    expect(chooseRunSettings({ reading: reading("keep"), agent: agent("kaito"), settings, usage: {} })).toEqual({
      entry: null,
      model: "claude-sonnet-5",
      effort: "medium",
      source: "agent",
    });
  });

  it("keeps the agent's model when the decider is not confident", () => {
    const unsure = reading("claude-opus-5-5@high", { "claude-opus-5-5@high": 0.5, keep: 0.45 });
    expect(chooseRunSettings({ reading: unsure, agent: agent("kaito"), settings, usage: {} }).source).toBe("agent");
  });

  it("never overrides a pinned agent's model, whatever the decider or the quota", () => {
    const rei = agent("rei", { model: "claude-opus-5-5", effort: "medium" });
    expect(chooseRunSettings({ reading: reading("claude-haiku-5-5@low"), agent: rei, settings, usage: { anthropic: 99 } })).toEqual({
      entry: null,
      model: "claude-opus-5-5",
      effort: "medium",
      source: "pinned",
    });
  });

  it("steps down to the decider's next choice with quota when the chosen provider is low", () => {
    const choice = reading("claude-opus-5-5@high", { "claude-opus-5-5@high": 0.8, "gpt-6.1-terra@medium": 0.15, "claude-sonnet-5@medium": 0.05 });
    expect(chooseRunSettings({ reading: choice, agent: agent("kaito"), settings, usage: { anthropic: 93, "openai-codex": 0 } })).toEqual({
      entry: { model: "gpt-6.1-terra", effort: "medium", provider: "openai-codex" },
      model: "gpt-6.1-terra",
      effort: "medium",
      source: "quota",
      quota: { provider: "anthropic", usedPercent: 93 },
    });
  });

  it("without other ranked option, takes the nearest cheaper entry with quota, else the cheapest one", () => {
    const opus = reading("claude-opus-5-5@high", { "claude-opus-5-5@high": 0.9 });
    expect(chooseRunSettings({ reading: opus, agent: agent("kaito"), settings, usage: { anthropic: 95 } }).model).toBe("gpt-6.1-terra");
    const sonnet = reading("claude-sonnet-5@medium", { "claude-sonnet-5@medium": 0.9 });
    expect(chooseRunSettings({ reading: sonnet, agent: agent("kaito"), settings, usage: { anthropic: 95 } }).model).toBe("gpt-6.1-terra");
  });

  it("moves a kept model off a low provider", () => {
    const result = chooseRunSettings({ reading: reading("keep"), agent: agent("kaito"), settings, usage: { anthropic: 90 } });
    expect(result).toMatchObject({ model: "gpt-6.1-terra", source: "quota", quota: { provider: "anthropic", usedPercent: 90 } });
  });

  it("when every provider is low, uses the cheapest entry of the least used provider", () => {
    const opus = reading("claude-opus-5-5@high");
    const result = chooseRunSettings({ reading: opus, agent: agent("kaito"), settings, usage: { anthropic: 97, "openai-codex": 92 } });
    expect(result).toMatchObject({ model: "gpt-6.1-terra", source: "quota" });
    const claudeLeast = chooseRunSettings({ reading: opus, agent: agent("kaito"), settings, usage: { anthropic: 91, "openai-codex": 99 } });
    expect(claudeLeast).toMatchObject({ model: "claude-haiku-5-5", source: "quota" });
  });

  it("treats an unknown quota as available", () => {
    expect(chooseRunSettings({ reading: reading("claude-opus-5-5@high"), agent: agent("kaito"), settings, usage: {} }).source).toBe("decider");
  });

  it("without a reading (run settings not asked), keeps the agent's model", () => {
    expect(chooseRunSettings({ reading: null, agent: agent("kaito"), settings, usage: {} }).source).toBe("agent");
  });
});

describe("runSettingsLabel", () => {
  it("names the model, effort and why", () => {
    expect(runSettingsLabel({ entry: null, model: "claude-sonnet-5", effort: "low", source: "decider" })).toBe("claude-sonnet-5 · low");
    expect(runSettingsLabel({ entry: null, model: "claude-sonnet-5", effort: "medium", source: "agent" })).toBe("claude-sonnet-5 · medium (agent's model)");
    expect(runSettingsLabel({ entry: null, model: "claude-opus-5-5", effort: null, source: "pinned" })).toBe("claude-opus-5-5 (agent's fixed model)");
    expect(
      runSettingsLabel({ entry: null, model: "gpt-6.1-terra", effort: "medium", source: "quota", quota: { provider: "anthropic", usedPercent: 93 } }),
    ).toBe("gpt-6.1-terra · medium (anthropic quota at 93 %)");
    expect(runSettingsLabel({ entry: null, model: null, effort: null, source: "agent" })).toBeNull();
  });
});
