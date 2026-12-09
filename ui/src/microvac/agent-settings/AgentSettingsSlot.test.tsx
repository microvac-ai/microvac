import { describe, expect, it } from "vitest";
import { MICROVAC_AGENT_SETTINGS_SLOT } from "@paperclipai/shared";
import { MICROVAC_SLOTS } from "../kernel/paperclip-slots";

describe("agent settings slot", () => {
  it("is declared as a Microvac slot", () => {
    expect(MICROVAC_AGENT_SETTINGS_SLOT).toBe("microvac.agent-settings");
    expect(MICROVAC_SLOTS).toContain(MICROVAC_AGENT_SETTINGS_SLOT);
  });
});
