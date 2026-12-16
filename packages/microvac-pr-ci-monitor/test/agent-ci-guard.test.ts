import { describe, expect, it } from "vitest";
import { isGenericCiWaitMonitor } from "../src/index.js";

describe("CI wait policy", () => {
  it("identifies generic CI waits but not script monitors or unrelated waits", () => {
    expect(isGenericCiWaitMonitor({ kind: "external_service", notes: "gh pr checks 123" })).toBe(true);
    expect(isGenericCiWaitMonitor({ kind: "github_pr_checks", notes: "CI" })).toBe(false);
    expect(isGenericCiWaitMonitor({ notes: "installed release" })).toBe(false);
  });
});
