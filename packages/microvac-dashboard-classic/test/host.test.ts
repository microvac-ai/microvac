import { describe, expect, it } from "vitest";
import { Config, name } from "../src/index.js";

describe("dashboard-classic host face", () => {
  it("is named after its package and has nothing to configure", () => {
    expect(name).toBe("@microvac/plugin-dashboard-classic");
    expect(Config({})).toEqual({});
  });
});
