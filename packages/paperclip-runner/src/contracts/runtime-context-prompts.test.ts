import { describe, expect, it } from "vitest";
import { PAPERCLIP_EXECUTION_PROMPT } from "./runtime-context-prompts.js";

describe("execution monitor guidance", () => {
  it("recommends wake-free PR checks and caps other external waits", () => {
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("kind: github_pr_checks");
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("externalRef: the canonical PR URL");
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("at least 60 minutes out");
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("default to maxAttempts 4");
  });

  it("points URL, deployment and workflow waits to the probe monitor kinds", () => {
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("kind: http_content_match");
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("kind: github_workflow_run");
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("docs/microvac/probe-monitors.md");
  });

  it("offers mergeOnGreen so the server merges a green PR without a wake (MON-1665)", () => {
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("mergeOnGreen: true");
    expect(PAPERCLIP_EXECUTION_PROMPT).toContain("merge commit");
  });
});
