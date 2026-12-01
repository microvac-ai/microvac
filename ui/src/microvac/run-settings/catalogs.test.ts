// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Agent } from "@paperclipai/shared";
import { composerEfforts, mergeComposerRunSettings, readComposerRunSettings } from "@/components/task-chat/composer-run-settings";
import { thinkingEffortKeyFor, thinkingEffortOptionsFor, thinkingEffortValueFor } from "@/components/issue-properties/helpers";
import { ISSUE_OVERRIDE_ADAPTER_TYPES, buildAssigneeAdapterOverrides } from "@/lib/issue-assignee-overrides";
import { runSettingsCatalogFor } from "./catalogs";

const hermes = { adapterType: "hermes_local", adapterConfig: { model: "anthropic/claude-sonnet-4" } } as unknown as Agent;
const levels = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

describe("run settings catalogs", () => {
  it("serves the catalog an adapter declares", () => {
    expect(runSettingsCatalogFor("hermes_local")?.effortKey).toBe("reasoningEffort");
    expect(runSettingsCatalogFor("process")).toBeUndefined();
    expect(runSettingsCatalogFor(null)).toBeUndefined();
  });

  it("offers Hermes effort in the composer, with or without a model", () => {
    expect(composerEfforts(hermes, "openai/gpt-6", [])).toEqual(levels);
    expect(composerEfforts({ ...hermes, adapterConfig: {} } as Agent, "", [])).toEqual(levels);
  });

  it("stores the composer's effort under the catalog's key", () => {
    const overrides = mergeComposerRunSettings(null, "hermes_local", { model: "openai/gpt-6", effort: "xhigh", fast: false });
    expect(overrides).toEqual({ adapterConfig: { model: "openai/gpt-6", reasoningEffort: "xhigh" } });
    expect(readComposerRunSettings(overrides, "hermes_local")).toEqual({ model: "openai/gpt-6", effort: "xhigh", fast: false });
  });

  it("lets the issue properties panel edit Hermes run settings", () => {
    expect(ISSUE_OVERRIDE_ADAPTER_TYPES.has("hermes_local")).toBe(true);
    expect(thinkingEffortKeyFor("hermes_local")).toBe("reasoningEffort");
    expect(thinkingEffortValueFor("hermes_local", { reasoningEffort: "max" })).toBe("max");
    expect(thinkingEffortOptionsFor("hermes_local", "")).toEqual([
      { value: "", label: "Default" },
      ...levels.map((value) => ({ value, label: expect.any(String) })),
    ]);
    expect(buildAssigneeAdapterOverrides({
      adapterType: "hermes_local", lane: "custom", modelOverride: "openai/gpt-6", thinkingEffortOverride: "low", chrome: true,
    })).toEqual({ adapterConfig: { model: "openai/gpt-6", reasoningEffort: "low" } });
  });
});
