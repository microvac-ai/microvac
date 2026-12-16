import { describe, expect, it } from "vitest";
import { t } from "../src/i18n.js";

describe("watch-plan-checklist messages", () => {
  it("translates the title, check statuses and known check types in English", () => {
    expect(t("title")).toBe("Watch plan");
    expect(t("status.passed")).toBe("Passed");
    expect(t("status.failed")).toBe("Failed");
    expect(t("check.pr_ci")).toBe("PR CI checks");
    expect(t("nextCheck", { date: "Dec 16, 2026" })).toContain("Dec 16, 2026");
    expect(t("pausedReason", { reason: "CI failed" })).toContain("CI failed");
    expect(t("restartedAt", { sha: "abcdef1" })).toContain("abcdef1");
  });
});
