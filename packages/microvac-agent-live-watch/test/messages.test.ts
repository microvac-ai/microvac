import { describe, expect, it } from "vitest";
import { t } from "../src/i18n.js";

describe("agent-live-watch messages", () => {
  it("translates the toggle and panel strings in English", () => {
    expect(t("toggle.open")).toBe("Live");
    expect(t("toggle.close")).toBe("Hide live");
    expect(t("panel.noRun")).toContain("No agent run is active");
    expect(t("panel.accessLost")).toContain("no longer have access");
  });
});
