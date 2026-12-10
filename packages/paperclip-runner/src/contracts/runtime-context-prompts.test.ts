import { describe, expect, it } from "vitest";
import { PAPERCLIP_EXECUTION_PROMPT } from "./runtime-context-prompts.js";

describe("execution monitor guidance", () => {
  it("recommends wake-free PR checks and caps other external waits", () => {
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("kind: github_pr_checks");
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("externalRef: the canonical PR URL");
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("at least 60 minutes out");
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("default to maxAttempts 4");
  });
});
