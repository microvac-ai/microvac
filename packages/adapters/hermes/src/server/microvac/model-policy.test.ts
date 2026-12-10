import { describe, expect, it } from "vitest";
import {
  checkSessionModel,
  isModelAllowed,
  ModelPolicyConfigError,
  parseModelAllowlist,
  resolveModelChain,
  type ModelAllowlist,
} from "./model-policy.js";

const codex = { provider: "openai-codex", model: "gpt-6.1-terra" };
const opus = { provider: "anthropic", model: "claude-opus-5-5" };
const sonnet = { provider: "anthropic", model: "claude-sonnet-5" };
const flash = { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash" };
const ALL: ModelAllowlist = { mode: "all" };

function only(...entries: string[]): ModelAllowlist {
  return parseModelAllowlist(entries);
}

describe("parseModelAllowlist", () => {
  it("allows every model when absent, '*' or 'all'", () => {
    expect(parseModelAllowlist(undefined)).toEqual(ALL);
    expect(parseModelAllowlist(null)).toEqual(ALL);
    expect(parseModelAllowlist("*")).toEqual(ALL);
    expect(parseModelAllowlist(" All ")).toEqual(ALL);
  });

  it("reads 'provider:model', bare models and objects", () => {
    expect(parseModelAllowlist(["openai-codex:gpt-6.1-terra", "claude-sonnet-5", { provider: "openrouter", model: "x/y:free" }]))
      .toEqual({
        mode: "selected",
        entries: [codex, { provider: null, model: "claude-sonnet-5" }, { provider: "openrouter", model: "x/y:free" }],
      });
  });

  it("keeps an empty list as 'no model allowed'", () => {
    expect(parseModelAllowlist([])).toEqual({ mode: "selected", entries: [] });
  });

  it("reads the settings form's text, one entry per line or comma", () => {
    expect(parseModelAllowlist("   ")).toEqual(ALL);
    expect(parseModelAllowlist("openai-codex:gpt-6.1-terra\n\n claude-sonnet-5 , anthropic:claude-opus-5-5"))
      .toEqual({ mode: "selected", entries: [codex, { provider: null, model: "claude-sonnet-5" }, opus] });
  });

  it.each([[":model"], [42], [[""]], [[":model"]], [[{ provider: "anthropic" }]], [{ model: "x" }]])(
    "rejects %j instead of guessing",
    (value) => {
      expect(() => parseModelAllowlist(value)).toThrow(ModelPolicyConfigError);
    },
  );
});

describe("isModelAllowed", () => {
  it("matches provider and model, case-insensitively", () => {
    const list = only("OpenAI-Codex:GPT-6.1-terra");
    expect(isModelAllowed(list, codex)).toBe(true);
    expect(isModelAllowed(list, { provider: "openrouter", model: "gpt-6.1-terra" })).toBe(false);
  });

  it("lets an entry without provider match the model on any provider", () => {
    expect(isModelAllowed(only("gpt-6.1-terra"), { provider: "copilot", model: "gpt-6.1-terra" })).toBe(true);
  });

  it("refuses a model with unknown provider when the entry names one", () => {
    expect(isModelAllowed(only("openai-codex:gpt-6.1-terra"), { provider: null, model: "gpt-6.1-terra" })).toBe(false);
  });
});

describe("resolveModelChain", () => {
  const base = { mission: null, agent: null, profile: null, profileFallbacks: [], allowlist: ALL };

  it("starts on the mission model, then the agent default, then the profile default", () => {
    const all = { ...base, mission: codex, agent: sonnet, profile: opus };
    expect(resolveModelChain(all)).toMatchObject({ ok: true, primary: { ...codex, source: "mission" }, warnings: [] });
    expect(resolveModelChain({ ...all, mission: null })).toMatchObject({ ok: true, primary: { ...sonnet, source: "agent" } });
    expect(resolveModelChain({ ...all, mission: null, agent: null })).toMatchObject({ ok: true, primary: { ...opus, source: "profile" } });
  });

  it("treats 'auto' as no choice, so the next level decides", () => {
    const result = resolveModelChain({ ...base, mission: { provider: null, model: "auto" }, agent: sonnet });
    expect(result).toMatchObject({ ok: true, primary: { source: "agent" } });
  });

  it("skips a forbidden mission model with a warning and falls back to the agent default", () => {
    const result = resolveModelChain({ ...base, mission: codex, agent: sonnet, profile: opus, allowlist: only("anthropic:claude-sonnet-5") });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.primary).toEqual({ ...sonnet, source: "agent" });
    expect(result.warnings).toEqual([
      "Skipped the mission model openai-codex:gpt-6.1-terra: it is not in this agent's allowed models.",
      "Skipped the Hermes profile default model anthropic:claude-opus-5-5: it is not in this agent's allowed models.",
      "Falling back from the mission model openai-codex:gpt-6.1-terra to the agent default model anthropic:claude-sonnet-5.",
    ]);
  });

  it("applies the list to the profile's fallbacks too", () => {
    const result = resolveModelChain({
      ...base, agent: codex, profile: opus, profileFallbacks: [sonnet, flash], allowlist: only("openrouter:deepseek/deepseek-v4.1-flash"),
    });
    expect(result).toMatchObject({ ok: true, primary: { ...flash, source: "profile_fallback" } });
    if (!result.ok) return;
    expect(result.warnings).toContain(
      "Skipped the Hermes profile fallback model anthropic:claude-sonnet-5: it is not in this agent's allowed models.",
    );
  });

  it("warns that Hermes may still switch to a forbidden profile fallback mid-run", () => {
    const result = resolveModelChain({ ...base, agent: codex, profileFallbacks: [sonnet], allowlist: only("openai-codex:gpt-6.1-terra") });
    expect(result.ok).toBe(true);
    expect(result.warnings.at(-1)).toBe(
      "Hermes reads its fallback chain from the profile and may still switch to anthropic:claude-sonnet-5 mid-run; Microvac checks the model after the run and fails it if so.",
    );
  });

  it("stops when no candidate is allowed", () => {
    const result = resolveModelChain({ ...base, mission: codex, agent: sonnet, profileFallbacks: [flash], allowlist: only("anthropic:claude-haiku-5") });
    expect(result).toMatchObject({ ok: false, errorCode: "hermes_model_not_allowed" });
    if (result.ok) return;
    expect(result.message).toContain("openai-codex:gpt-6.1-terra, anthropic:claude-sonnet-5, openrouter:deepseek/deepseek-v4.1-flash");
    expect(result.warnings).toHaveLength(3);
  });

  it("stops on an empty list and when nothing names a model", () => {
    expect(resolveModelChain({ ...base, agent: codex, allowlist: only() })).toMatchObject({ ok: false });
    expect(resolveModelChain(base)).toMatchObject({ ok: false, message: expect.stringContaining("(none)") });
  });

  it("checks and reports a model once even when several levels name it", () => {
    const result = resolveModelChain({ ...base, mission: sonnet, agent: sonnet, profileFallbacks: [sonnet], allowlist: only("openai-codex:gpt-6.1-terra") });
    expect(result.warnings).toEqual([
      "Skipped the mission model anthropic:claude-sonnet-5: it is not in this agent's allowed models.",
    ]);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("candidates (anthropic:claude-sonnet-5) is") });
  });
});

describe("checkSessionModel", () => {
  it("says nothing when the session ran on the model it started on", () => {
    expect(checkSessionModel(ALL, codex, codex)).toEqual({ warning: null, violation: null });
    expect(checkSessionModel(ALL, { provider: null, model: "gpt-6.1-terra" }, codex)).toEqual({ warning: null, violation: null });
  });

  it("warns on an allowed fallback", () => {
    expect(checkSessionModel(only("openai-codex:gpt-6.1-terra", "anthropic:claude-sonnet-5"), codex, sonnet)).toEqual({
      warning: "Hermes fell back from openai-codex:gpt-6.1-terra to anthropic:claude-sonnet-5 during the run.",
      violation: null,
    });
  });

  it("fails the run on a fallback outside the list", () => {
    const { violation } = checkSessionModel(only("openai-codex:gpt-6.1-terra"), codex, flash);
    expect(violation).toBe(
      "Hermes fell back to openrouter:deepseek/deepseek-v4.1-flash, which is not in this agent's allowed models. The run fails and is not replayed.",
    );
  });

  it("sees a provider switch on the same model as a fallback", () => {
    const { warning } = checkSessionModel(ALL, codex, { provider: "copilot", model: "gpt-6.1-terra" });
    expect(warning).toContain("fell back");
  });
});
