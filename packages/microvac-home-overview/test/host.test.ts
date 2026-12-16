import { describe, expect, it } from "vitest";
import { Config, name } from "../src/index.js";

describe("home-overview host face", () => {
  it("is named after its package and has nothing to configure", () => {
    expect(name).toBe("@microvac/plugin-home-overview");
    expect(Config({})).toEqual({});
  });
});
