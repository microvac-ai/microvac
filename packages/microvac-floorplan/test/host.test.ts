import { describe, expect, it } from "vitest";
import * as plugin from "../src/index.js";

describe("host face", () => {
  it("names the plugin and injects nothing (routes already live in server core)", () => {
    expect(plugin.name).toBe("@microvac/plugin-floorplan");
    expect(plugin.apply()).toBeUndefined();
  });
});
