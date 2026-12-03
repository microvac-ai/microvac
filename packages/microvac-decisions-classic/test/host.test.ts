import { describe, expect, it } from "vitest";
import { Config, name } from "../src/index.js";

describe("decisions-classic host face", () => {
  it("is named after its package and has nothing to configure", () => {
    expect(name).toBe("@microvac/plugin-decisions-classic");
    expect(Config({})).toEqual({});
  });
});
