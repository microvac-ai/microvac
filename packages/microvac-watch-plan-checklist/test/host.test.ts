import { describe, expect, it } from "vitest";
import { apply, name } from "../src/index.js";

describe("watch-plan-checklist host plugin", () => {
  it("is a purely client-side plugin: the host face declares its name and starts nothing", () => {
    expect(name).toBe("@microvac/plugin-watch-plan-checklist");
    expect(() => apply()).not.toThrow();
  });
});
