import { describe, expect, it } from "vitest";
import { activeMicrovacGlobalPoliciesPromptBlock, registerMicrovacGlobalPoliciesPromptSource } from "./global-policies.js";

describe("activeMicrovacGlobalPoliciesPromptBlock", () => {
  it("is empty when no source is registered", () => {
    expect(activeMicrovacGlobalPoliciesPromptBlock()).toBe("");
  });

  it("joins only enabled policies' instructions, in source order", () => {
    const unregister = registerMicrovacGlobalPoliciesPromptSource(() => [
      { instructions: "First block.", enabled: true },
      { instructions: "Off, must not appear.", enabled: false },
      { instructions: "Second block.", enabled: true },
    ]);
    try {
      expect(activeMicrovacGlobalPoliciesPromptBlock()).toBe("First block.\n\nSecond block.");
    } finally {
      unregister();
    }
  });

  it("reverts to empty once unregistered", () => {
    const unregister = registerMicrovacGlobalPoliciesPromptSource(() => [{ instructions: "Block.", enabled: true }]);
    unregister();
    expect(activeMicrovacGlobalPoliciesPromptBlock()).toBe("");
  });

  it("drops blank instructions", () => {
    const unregister = registerMicrovacGlobalPoliciesPromptSource(() => [{ instructions: "   ", enabled: true }]);
    try {
      expect(activeMicrovacGlobalPoliciesPromptBlock()).toBe("");
    } finally {
      unregister();
    }
  });
});
