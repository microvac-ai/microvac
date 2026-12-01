import { afterEach, describe, expect, it } from "vitest";
import { overridesAfterReassignment, resolveTaskRunConfig, runSettingsTrace, taskOverrideKeysFromEnv } from "./task-run-overrides.js";

describe("resolveTaskRunConfig", () => {
  afterEach(() => {
    delete process.env.MICROVAC_TASK_OVERRIDE_KEYS;
  });

  it("lets the issue's run settings win over the agent config", () => {
    const agent = { model: "agent-model", provider: "anthropic", timeoutSec: 60 };
    expect(resolveTaskRunConfig(agent, { model: "issue-model", reasoningEffort: "high" })).toEqual({
      model: "issue-model", provider: "anthropic", timeoutSec: 60, reasoningEffort: "high",
    });
    expect(agent).toEqual({ model: "agent-model", provider: "anthropic", timeoutSec: 60 });
  });

  it("returns a copy of the agent config without run settings", () => {
    const agent = { model: "agent-model" };
    const resolved = resolveTaskRunConfig(agent, null);
    expect(resolved).toEqual(agent);
    expect(resolved).not.toBe(agent);
    expect(resolveTaskRunConfig(agent, undefined)).toEqual(agent);
  });

  describe("model-scoped keys", () => {
    const agent = { model: "agent-model", provider: "anthropic" };

    it("drops them when the issue picks another model without them", () => {
      expect(resolveTaskRunConfig(agent, { model: "openai/gpt-6" }, { modelScopedKeys: ["provider"] }))
        .toEqual({ model: "openai/gpt-6" });
    });

    it("keeps the issue's own value", () => {
      expect(resolveTaskRunConfig(agent, { model: "gpt-6", provider: "openai" }, { modelScopedKeys: ["provider"] }))
        .toEqual({ model: "gpt-6", provider: "openai" });
    });

    it("keeps the agent's value when the model does not change", () => {
      expect(resolveTaskRunConfig(agent, { model: "agent-model", reasoningEffort: "low" }, { modelScopedKeys: ["provider"] }))
        .toEqual({ model: "agent-model", provider: "anthropic", reasoningEffort: "low" });
      expect(resolveTaskRunConfig(agent, { reasoningEffort: "low" }, { modelScopedKeys: ["provider"] }))
        .toEqual({ model: "agent-model", provider: "anthropic", reasoningEffort: "low" });
    });

    it("leaves other adapters' keys alone", () => {
      expect(resolveTaskRunConfig(agent, { model: "other" })).toEqual({ model: "other", provider: "anthropic" });
    });
  });

  describe("override policy", () => {
    it("accepts every key by default", () => {
      expect(taskOverrideKeysFromEnv(undefined)).toBe("*");
      expect(taskOverrideKeysFromEnv(" * ")).toBe("*");
      expect(resolveTaskRunConfig({}, { anything: 1 })).toEqual({ anything: 1 });
    });

    it("restricts the keys an issue can set when MICROVAC_TASK_OVERRIDE_KEYS lists them", () => {
      process.env.MICROVAC_TASK_OVERRIDE_KEYS = "model, reasoningEffort";
      expect(resolveTaskRunConfig({ model: "a", cwd: "/agent" }, { model: "b", reasoningEffort: "high", cwd: "/elsewhere" }))
        .toEqual({ model: "b", reasoningEffort: "high", cwd: "/agent" });
    });

    it("parses the list", () => {
      expect(taskOverrideKeysFromEnv("model,,effort ")).toEqual(new Set(["model", "effort"]));
      expect(taskOverrideKeysFromEnv("")).toEqual(new Set());
    });
  });
});

describe("runSettingsTrace", () => {
  it("records the model and the effort the adapter receives", () => {
    expect(runSettingsTrace({ model: "m", reasoningEffort: "high", env: { SECRET: "x" } }, "reasoningEffort"))
      .toEqual({ model: "m", effort: "high", effortKey: "reasoningEffort" });
  });

  it("finds the effort under a known key without a catalog", () => {
    expect(runSettingsTrace({ model: "m", modelReasoningEffort: "low" }, undefined))
      .toEqual({ model: "m", effort: "low", effortKey: "modelReasoningEffort" });
    expect(runSettingsTrace({ effort: "max" }, undefined)).toEqual({ model: null, effort: "max", effortKey: "effort" });
  });

  it("records nulls when the config sets neither", () => {
    expect(runSettingsTrace({ cwd: "/x" }, "reasoningEffort")).toEqual({ model: null, effort: null, effortKey: null });
  });
});

describe("overridesAfterReassignment", () => {
  const overrides = { adapterConfig: { model: "claude-opus", effort: "high" }, useProjectWorkspace: true };

  it("drops the run settings when the new assignee runs another adapter", () => {
    expect(overridesAfterReassignment(overrides, "claude_local", "hermes_local")).toEqual({ useProjectWorkspace: true });
    expect(overridesAfterReassignment({ adapterConfig: { model: "m" } }, "claude_local", "hermes_local")).toBeNull();
    expect(overridesAfterReassignment(overrides, "claude_local", null)).toEqual({ useProjectWorkspace: true });
  });

  it("keeps them for an assignee on the same adapter", () => {
    expect(overridesAfterReassignment(overrides, "claude_local", "claude_local")).toBeUndefined();
  });

  it("has nothing to change without run settings", () => {
    expect(overridesAfterReassignment(null, "claude_local", "hermes_local")).toBeUndefined();
    expect(overridesAfterReassignment({ useProjectWorkspace: false }, "claude_local", "hermes_local")).toBeUndefined();
  });
});
