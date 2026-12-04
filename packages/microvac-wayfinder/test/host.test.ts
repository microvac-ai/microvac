import { describe, expect, it } from "vitest";
import * as host from "../src/index.js";
import { childAssignee, MODES } from "../src/modes.js";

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
    expect(host.Config({})).toEqual({ childAssignment: "parent", agents: {}, companies: {} });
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

  it("wires the configured assignment into the Wayfinder mode", () => {
    const map = boot({ childAssignment: "perMode", agents: { planning: "agent-planner" } }).find((mode) => mode.id === "wayfinder.map")!;
    expect(map.hooks?.childAssignee?.(child("planning") as never)).toEqual({ assigneeAgentId: "agent-planner" });
  });
});
