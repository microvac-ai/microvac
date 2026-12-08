import { describe, expect, it } from "vitest";
import { HERMES_REASONING_LEVELS, hermesReasoningArgs } from "./reasoning.js";

describe("hermesReasoningArgs", () => {
  it("passes the configured effort as --reasoning", () => {
    expect(hermesReasoningArgs({ reasoningEffort: "high" }, ["--foo"])).toEqual({
      args: ["--reasoning", "high"],
      extraArgs: ["--foo"],
    });
  });

  it("drops a reasoning flag from extraArgs so the configured effort wins", () => {
    expect(hermesReasoningArgs({ reasoningEffort: "low" }, [
      "--reasoning", "xhigh", "--keep", "--reasoning=max", "--reasoning-effort", "high", "--reasoning-effort=none", "-v",
    ])).toEqual({ args: ["--reasoning", "low"], extraArgs: ["--keep", "-v"] });
  });

  it("leaves extraArgs alone without a configured effort", () => {
    const extraArgs = ["--reasoning", "xhigh"];
    expect(hermesReasoningArgs({}, extraArgs)).toEqual({ args: [], extraArgs });
    expect(hermesReasoningArgs({ reasoningEffort: "" }, undefined)).toEqual({ args: [], extraArgs: undefined });
  });

  it("ignores a level Hermes does not know, keeping extraArgs", () => {
    expect(hermesReasoningArgs({ reasoningEffort: "turbo" }, ["--reasoning", "high"])).toEqual({
      args: [],
      extraArgs: ["--reasoning", "high"],
    });
  });

  it("accepts every level of `hermes chat --reasoning`", () => {
    expect(HERMES_REASONING_LEVELS).toEqual(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);
    for (const level of HERMES_REASONING_LEVELS) {
      expect(hermesReasoningArgs({ reasoningEffort: level }, undefined).args).toEqual(["--reasoning", level]);
    }
  });
});
