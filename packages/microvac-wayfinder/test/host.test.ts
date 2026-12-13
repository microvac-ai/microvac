import { describe, expect, it } from "vitest";
import * as host from "../src/index.js";
import { childAssignee, DEFAULT_MODEL_BY_MODE, modeRunSettings, MODES } from "../src/modes.js";

type Registered = { id: string; baseMode: string; skill?: string; hooks?: Record<string, (...args: never[]) => unknown> };

function boot(config: Parameters<typeof host.apply>[1] = {}) {
  const modes: Registered[] = [];
  host.apply({ taskModes: { register: (definition) => void modes.push(definition as Registered) } }, config);
  return modes;
}

const child = (workMode: string, companyId = "c1") => ({
  companyId,
  workMode,
  parent: { id: "map-1", workMode: "wayfinder.map", assigneeAgentId: "agent-parent" },
});

describe("wayfinder plugin", () => {
  it("registers Wayfinder, Grilling, Research and Delivery with their base modes and skills", () => {
    const modes = boot();
    expect(modes.map(({ id, baseMode, skill }) => ({ id, baseMode, skill }))).toEqual([
      { id: "wayfinder.map", baseMode: "standard", skill: "wayfinder" },
      { id: "wayfinder.grilling", baseMode: "ask", skill: "grill-with-docs" },
      { id: "wayfinder.research", baseMode: "standard", skill: undefined },
      { id: "wayfinder.delivery", baseMode: "standard", skill: undefined },
    ]);
  });

  it("makes Grilling a planning mode for liveness and the core plan card", () => {
    const grilling = MODES.find((mode) => mode.id === "wayfinder.grilling")!;
    const task = { workMode: "wayfinder.grilling" };
    expect(grilling.hooks?.planReview?.(task)).toBe(true);
    expect(grilling.hooks?.runLiveness?.(task)).toEqual({ planExempt: true });
    expect(grilling.hooks?.promptSection?.(task)?.join("\n")).toContain("question cards");
  });

  it("defaults child assignment to the parent agent", () => {
    expect(host.Config({})).toMatchObject({ childAssignment: "parent", agents: {}, companies: {} });
  });

  it("only the Wayfinder mode assigns children", () => {
    const modes = boot();
    expect(modes.filter((mode) => mode.hooks?.childAssignee).map((mode) => mode.id)).toEqual(["wayfinder.map"]);
  });

  it("assigns children per the setting, with a per-company override", () => {
    const config = {
      childAssignment: "parent" as const,
      agents: {},
      companies: { c2: { childAssignment: "perMode" as const, agents: { "wayfinder.grilling": "agent-griller" } }, c3: { childAssignment: "none" as const, agents: {} } },
    };
    expect(childAssignee(child("wayfinder.research"), config)).toEqual({ assigneeAgentId: "agent-parent" });
    expect(childAssignee(child("wayfinder.grilling", "c2"), config)).toEqual({ assigneeAgentId: "agent-griller" });
    expect(childAssignee(child("wayfinder.delivery", "c2"), config)).toBeUndefined();
    expect(childAssignee(child("planning", "c3"), config)).toBeUndefined();
    const orphan = { ...child("planning"), parent: { ...child("planning").parent, assigneeAgentId: null } };
    expect(childAssignee(orphan, config)).toBeUndefined();
  });

  it("keeps the instance's child assignment for a company that only overrides models", () => {
    const config = { childAssignment: "parent" as const, agents: {}, modelByMode: {}, companies: { c1: { modelByMode: {} } } };
    expect(childAssignee(child("planning"), config)).toEqual({ assigneeAgentId: "agent-parent" });
  });

  it("wires the configured assignment into the Wayfinder mode", () => {
    const map = boot({ childAssignment: "perMode", agents: { planning: "agent-planner" } }).find((mode) => mode.id === "wayfinder.map")!;
    expect(map.hooks?.childAssignee?.(child("planning") as never)).toEqual({ assigneeAgentId: "agent-planner" });
  });
});

describe("model by mode", () => {
  const opus = { model: "claude-opus-5-5", effort: "high", provider: "anthropic" };

  it("defaults Grilling and Wayfinder to Opus, high, and leaves the other modes to routing", () => {
    expect(host.Config({}).modelByMode).toEqual({ "wayfinder.grilling": opus, "wayfinder.map": opus });
    const modes = boot();
    const settings = Object.fromEntries(modes.map((mode) => [mode.id, mode.hooks?.runSettings?.({ companyId: "c1", workMode: mode.id } as never)]));
    expect(settings).toEqual({ "wayfinder.map": opus, "wayfinder.grilling": opus, "wayfinder.research": null, "wayfinder.delivery": null });
  });

  it("lets a company replace or turn off a mode's entry, one mode at a time", () => {
    const config = {
      modelByMode: DEFAULT_MODEL_BY_MODE,
      companies: {
        c2: { modelByMode: { "wayfinder.map": null, "wayfinder.delivery": { model: "claude-sonnet-5", effort: "medium" } } },
      },
    };
    expect(modeRunSettings({ companyId: "c2", workMode: "wayfinder.map" }, config)).toBeNull();
    expect(modeRunSettings({ companyId: "c2", workMode: "wayfinder.grilling" }, config)).toEqual(opus);
    expect(modeRunSettings({ companyId: "c2", workMode: "wayfinder.delivery" }, config)).toEqual({ model: "claude-sonnet-5", effort: "medium", provider: null });
    expect(modeRunSettings({ companyId: "c1", workMode: "wayfinder.delivery" }, config)).toBeNull();
  });

  it("wires the configured map into every mode", () => {
    const research = { model: "gpt-5.5", effort: "low" };
    const modes = boot({ modelByMode: { "wayfinder.research": research } });
    const of = (id: string) => modes.find((mode) => mode.id === id)!.hooks?.runSettings?.({ companyId: "c1", workMode: id } as never);
    expect(of("wayfinder.research")).toEqual({ ...research, provider: null });
    expect(of("wayfinder.grilling")).toBeNull();
  });

  it("validates entries: a model is required, null turns a mode off", () => {
    expect(() => host.Config({ modelByMode: { "wayfinder.grilling": { effort: "high" } as never } })).toThrow(/model/);
    expect(host.Config({ modelByMode: { "wayfinder.grilling": null } }).modelByMode).toEqual({ "wayfinder.grilling": null });
    expect(host.Config({ companies: { c1: { modelByMode: { "wayfinder.map": null } } as never } }).companies.c1).toMatchObject({ modelByMode: { "wayfinder.map": null } });
  });
});
