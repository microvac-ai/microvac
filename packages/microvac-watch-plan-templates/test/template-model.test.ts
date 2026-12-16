import { describe, expect, it } from "vitest";
import {
  buildChecksPayload,
  checkDraftToSpec,
  emptyCheckDraft,
  moveCheck,
  specToCheckDraft,
  templatePath,
  templatesPath,
  type CheckDraft,
} from "../src/template-model.js";

function filled(draft: CheckDraft, patch: Partial<CheckDraft>): CheckDraft {
  return { ...draft, ...patch };
}

describe("checkDraftToSpec", () => {
  it("builds a minimal pr_ci check with no optional params", () => {
    expect(checkDraftToSpec(emptyCheckDraft("pr_ci"), 0)).toEqual({ type: "pr_ci", params: {} });
  });

  it("builds a pr_ci check with optional params set", () => {
    const draft = filled(emptyCheckDraft("pr_ci"), { maxAttempts: "5", timeoutAt: "2026-01-01T00:00:00Z" });
    expect(checkDraftToSpec(draft, 0)).toEqual({
      type: "pr_ci",
      params: { maxAttempts: 5, timeoutAt: "2026-01-01T00:00:00Z" },
    });
  });

  it("rejects a non-integer max attempts", () => {
    const draft = filled(emptyCheckDraft("pr_ci"), { maxAttempts: "abc" });
    expect(checkDraftToSpec(draft, 0)).toEqual({ error: expect.stringContaining("max attempts") });
  });

  it("builds a bare pr_merge check", () => {
    expect(checkDraftToSpec(emptyCheckDraft("pr_merge"), 0)).toEqual({ type: "pr_merge", params: {} });
  });

  it("requires workflowName and branch for workflow_on_sha", () => {
    expect(checkDraftToSpec(emptyCheckDraft("workflow_on_sha"), 2)).toEqual({ error: expect.stringContaining("Check 3") });
  });

  it("builds a full workflow_on_sha check", () => {
    const draft = filled(emptyCheckDraft("workflow_on_sha"), {
      workflowName: "quality-release",
      branch: "rc",
      appearTimeoutMs: "60000",
      completeTimeoutMs: "600000",
      intervalMs: "15000",
    });
    expect(checkDraftToSpec(draft, 0)).toEqual({
      type: "workflow_on_sha",
      params: { workflowName: "quality-release", branch: "rc", appearTimeoutMs: 60000, completeTimeoutMs: 600000, intervalMs: 15000 },
    });
  });

  it("requires package and distTag for npm_version", () => {
    expect(checkDraftToSpec(emptyCheckDraft("npm_version"), 0)).toEqual({ error: expect.stringContaining("package") });
  });

  it("builds an npm_version check with a tag prefix", () => {
    const draft = filled(emptyCheckDraft("npm_version"), { package: "@microvac/cli", distTag: "beta", tagPrefix: "microvac-v" });
    expect(checkDraftToSpec(draft, 0)).toEqual({
      type: "npm_version",
      params: { package: "@microvac/cli", distTag: "beta", tagPrefix: "microvac-v" },
    });
  });

  it("requires url and match pattern for http_content_match", () => {
    expect(checkDraftToSpec(emptyCheckDraft("http_content_match"), 0)).toEqual({ error: expect.stringContaining("URL") });
  });

  it("builds an http_content_match check with a regex match and negate", () => {
    const draft = filled(emptyCheckDraft("http_content_match"), {
      url: "https://example.test/status",
      matchType: "regex",
      matchPattern: "^ok$",
      matchHeader: "x-status",
      matchNegate: true,
    });
    expect(checkDraftToSpec(draft, 0)).toEqual({
      type: "http_content_match",
      params: { url: "https://example.test/status", match: { type: "regex", pattern: "^ok$", header: "x-status", negate: true } },
    });
  });

  it("requires serviceName for external_service", () => {
    expect(checkDraftToSpec(emptyCheckDraft("external_service"), 0)).toEqual({ error: expect.stringContaining("service name") });
  });

  it("builds an external_service check with notes", () => {
    const draft = filled(emptyCheckDraft("external_service"), { serviceName: "staging deploy", notes: "manual step" });
    expect(checkDraftToSpec(draft, 0)).toEqual({
      type: "external_service",
      params: { serviceName: "staging deploy", notes: "manual step" },
    });
  });
});

describe("specToCheckDraft", () => {
  it("round-trips a workflow_on_sha check", () => {
    const spec = { type: "workflow_on_sha" as const, params: { workflowName: "quality-release", branch: "rc", intervalMs: 15000 } };
    const draft = specToCheckDraft(spec);
    expect(checkDraftToSpec(draft, 0)).toEqual({
      type: "workflow_on_sha",
      params: { workflowName: "quality-release", branch: "rc", intervalMs: 15000 },
    });
  });

  it("round-trips an http_content_match check with a nested match", () => {
    const spec = {
      type: "http_content_match" as const,
      params: { url: "https://example.test", match: { type: "literal", pattern: "ok" } },
    };
    const draft = specToCheckDraft(spec);
    expect(draft.matchType).toBe("literal");
    expect(draft.matchPattern).toBe("ok");
    expect(checkDraftToSpec(draft, 0)).toEqual(spec);
  });
});

describe("buildChecksPayload", () => {
  it("rejects an empty check list", () => {
    expect(buildChecksPayload([])).toEqual({ error: expect.stringContaining("At least one check") });
  });

  it("stops at the first invalid check and reports its position", () => {
    const drafts = [emptyCheckDraft("pr_merge"), emptyCheckDraft("workflow_on_sha")];
    expect(buildChecksPayload(drafts)).toEqual({ error: expect.stringContaining("Check 2") });
  });

  it("builds an ordered checks array", () => {
    const drafts = [emptyCheckDraft("pr_ci"), emptyCheckDraft("pr_merge")];
    expect(buildChecksPayload(drafts)).toEqual({
      checks: [
        { type: "pr_ci", params: {} },
        { type: "pr_merge", params: {} },
      ],
    });
  });
});

describe("moveCheck", () => {
  it("moves an item up", () => {
    expect(moveCheck(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
  });

  it("moves an item down", () => {
    expect(moveCheck(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
  });

  it("is a no-op out of range", () => {
    expect(moveCheck(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moveCheck(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });
});

describe("paths", () => {
  it("builds the collection and item paths", () => {
    expect(templatesPath("p1")).toBe("/projects/p1/watch-plan-templates");
    expect(templatePath("p1", "t1")).toBe("/projects/p1/watch-plan-templates/t1");
  });
});
