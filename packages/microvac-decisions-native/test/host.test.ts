import { describe, expect, it } from "vitest";
import { Config, name } from "../src/index.js";

describe("decisions-native host face", () => {
  it("is named after its package and has nothing to configure", () => {
    expect(name).toBe("@microvac/plugin-decisions-native");
    expect(Config({})).toEqual({});
  });
});
