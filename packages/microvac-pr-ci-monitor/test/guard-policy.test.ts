import { describe, expect, it } from "vitest";
import { shouldRefuseAgentCiWait } from "../src/index.js";

describe("shouldRefuseAgentCiWait", () => {
  const monitor = { kind: "external_service", serviceName: "github-ci" };

  it("refuses only agents under the enabled policy", () => {
    expect(shouldRefuseAgentCiWait({ type: "agent" }, monitor, true)).toBe(true);
    expect(shouldRefuseAgentCiWait({ type: "agent" }, monitor, false)).toBe(false);
    expect(shouldRefuseAgentCiWait({ type: "board" }, monitor, true)).toBe(false);
    expect(shouldRefuseAgentCiWait(null, monitor, true)).toBe(false);
    expect(shouldRefuseAgentCiWait({ type: "agent" }, { kind: "github_pr_checks", notes: "CI" }, true)).toBe(false);
  });
});
