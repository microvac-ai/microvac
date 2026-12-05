import { afterEach, describe, expect, it } from "vitest";
import {
  forgetTaskModeBasesForTests,
  isCoreTaskMode,
  isPluginTaskModeId,
  localizeTaskMode,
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

  it("resolves a plugin mode whose plugin never loaded to standard", () => {
    expect(resolveBaseMode("gone.mode")).toBe("standard");
  });

  it("returns values that are not plugin ids unchanged, so upstream checks keep their meaning", () => {
    expect(resolveBaseMode(null)).toBeNull();
    expect(resolveBaseMode(undefined)).toBeUndefined();
    expect(resolveBaseMode("")).toBe("");
    expect(resolveBaseMode("something_new")).toBe("something_new");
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

describe("localizeTaskMode", () => {
  const mode = {
    label: "Wayfinder",
    description: "Maps an initiative.",
    tab: { label: "Map" },
    translations: { fr: { label: "Éclaireur", tabLabel: "Carte" } },
  };

  it("takes the language's text and keeps English where it is missing", () => {
    expect(localizeTaskMode(mode, "fr")).toMatchObject({ label: "Éclaireur", description: "Maps an initiative.", tab: { label: "Carte" } });
    expect(localizeTaskMode(mode, "fr-CA").label).toBe("Éclaireur");
    expect(localizeTaskMode(mode, "en")).toBe(mode);
    expect(localizeTaskMode({ ...mode, translations: null }, "fr")).toMatchObject({ label: "Wayfinder" });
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
