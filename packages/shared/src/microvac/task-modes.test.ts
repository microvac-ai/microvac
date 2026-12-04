import { afterEach, describe, expect, it } from "vitest";
import {
  forgetTaskModeBasesForTests,
  isCoreTaskMode,
  isPluginTaskModeId,
  rememberTaskModeBase,
  resolveBaseMode,
  taskModeIdSchema,
} from "./task-modes.js";

afterEach(() => forgetTaskModeBasesForTests());

describe("resolveBaseMode", () => {
  it("returns a core mode unchanged", () => {
    for (const mode of ["standard", "ask", "planning", "skill_test"] as const) expect(resolveBaseMode(mode)).toBe(mode);
  });

  it("returns the base mode a plugin mode declared", () => {
    rememberTaskModeBase("wayfinder.grilling", "ask");
    expect(resolveBaseMode("wayfinder.grilling")).toBe("ask");
  });

  it("resolves an unknown mode (plugin removed) and an empty value to standard", () => {
    expect(resolveBaseMode("gone.mode")).toBe("standard");
    expect(resolveBaseMode(null)).toBe("standard");
    expect(resolveBaseMode(undefined)).toBe("standard");
    expect(resolveBaseMode("")).toBe("standard");
  });

  it("keeps a plugin mode's base after its plugin stops", () => {
    const forget = rememberTaskModeBase("wayfinder.grilling", "ask");
    forget();
    expect(resolveBaseMode("wayfinder.grilling")).toBe("ask");
  });

  it("refuses a base that is not standard, ask or planning, and a malformed id", () => {
    expect(() => rememberTaskModeBase("x.y", "skill_test" as never)).toThrow();
    expect(() => rememberTaskModeBase("planning", "ask")).toThrow();
    expect(() => rememberTaskModeBase("NoNamespace", "ask")).toThrow();
  });
});

describe("task mode ids", () => {
  it("tells core modes from namespaced plugin modes", () => {
    expect(isCoreTaskMode("planning")).toBe(true);
    expect(isCoreTaskMode("wayfinder.map")).toBe(false);
    expect(isPluginTaskModeId("wayfinder.map")).toBe(true);
    expect(isPluginTaskModeId("planning")).toBe(false);
    expect(isPluginTaskModeId("Wayfinder.Map")).toBe(false);
    expect(isPluginTaskModeId("a.b.c")).toBe(false);
  });

  it("accepts core and well-formed plugin ids, rejects the rest", () => {
    expect(taskModeIdSchema.parse("ask")).toBe("ask");
    expect(taskModeIdSchema.parse("wayfinder.grilling")).toBe("wayfinder.grilling");
    expect(taskModeIdSchema.safeParse("unknown").success).toBe(false);
    expect(taskModeIdSchema.safeParse("x".repeat(70) + ".y").success).toBe(false);
  });
});
