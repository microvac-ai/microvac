import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerMonitorKind, __unregisterMonitorKindForTests } from "@paperclipai/shared";
import { normalizeIssueExecutionPolicy, redactIssueMonitorExternalRef } from "../../services/issue-execution-policy.js";
import { displayableProbeMonitorExternalRef, normalizeProbeMonitorExternalRef, normalizeProbeMonitorMatch } from "./policy.js";

const NEXT = "2026-12-10T12:00:00.000Z";

describe("probe monitor policy", () => {
  // MON-1841: `http_content_match`/`external_service` are bundled-plugin
  // monitor kinds opened at runtime via the monitor-kind registry, not built
  // in to the schema; register them so normalizeIssueExecutionPolicy accepts
  // the fixtures below the same way it would once the owning plugin
  // registers them in production.
  beforeEach(() => {
    registerMonitorKind("http_content_match");
    registerMonitorKind("external_service");
  });
  afterEach(() => {
    __unregisterMonitorKindForTests("http_content_match");
    __unregisterMonitorKindForTests("external_service");
  });

  it("canonicalizes probe refs and leaves other kinds to the caller", () => {
    expect(normalizeProbeMonitorExternalRef("http_content_match", " https://Example.com/v#x ")).toBe("https://example.com/v");
    expect(normalizeProbeMonitorExternalRef("github_workflow_run", "https://github.com/o/r/actions/runs/7/attempts/2#every=600"))
      .toBe("https://github.com/o/r/actions/runs/7#every=600");
    expect(normalizeProbeMonitorExternalRef("external_service", "anything")).toBeUndefined();
    expect(() => normalizeProbeMonitorExternalRef("http_content_match", "ftp://example.com")).toThrow(/http\(s\) URL/);
    expect(() => normalizeProbeMonitorExternalRef("github_workflow_run", "https://github.com/o/r/pull/1")).toThrow(/actions\/runs/);
  });

  it("requires a match for http_content_match only", () => {
    expect(normalizeProbeMonitorMatch("http_content_match", { type: "literal", pattern: "x", header: "X-Version", negate: false }))
      .toEqual({ type: "literal", pattern: "x", header: "x-version" });
    expect(() => normalizeProbeMonitorMatch("http_content_match", null)).toThrow(/needs match/);
    expect(() => normalizeProbeMonitorMatch("github_workflow_run", { type: "literal", pattern: "x" })).toThrow(/only applies/);
    expect(normalizeProbeMonitorMatch("external_service", null)).toBeNull();
  });

  it("shows canonical probe refs of their own kind and redacts the rest", () => {
    expect(displayableProbeMonitorExternalRef("http_content_match", "https://example.com/v")).toBe("https://example.com/v");
    expect(displayableProbeMonitorExternalRef("http_content_match", "https://example.com/v?token=1")).toBeNull();
    expect(redactIssueMonitorExternalRef("https://example.com/v", "http_content_match")).toBe("https://example.com/v");
    expect(redactIssueMonitorExternalRef("https://example.com/v", "external_service")).not.toBe("https://example.com/v");
    expect(redactIssueMonitorExternalRef("https://example.com/v")).not.toBe("https://example.com/v");
  });

  it("normalizes a full execution policy with a probe monitor", () => {
    const policy = normalizeIssueExecutionPolicy({
      monitor: {
        nextCheckAt: NEXT, kind: "http_content_match", externalRef: "https://staging.example.com/version",
        match: { type: "regex", pattern: "rc\\.58" },
      },
    });
    expect(policy?.monitor).toMatchObject({
      kind: "http_content_match",
      externalRef: "https://staging.example.com/version",
      match: { type: "regex", pattern: "rc\\.58" },
    });
    const plain = normalizeIssueExecutionPolicy({ monitor: { nextCheckAt: NEXT, kind: "external_service", externalRef: "secret" } });
    expect(plain?.monitor && "match" in plain.monitor).toBe(false);
    expect(() => normalizeIssueExecutionPolicy({
      monitor: { nextCheckAt: NEXT, kind: "http_content_match", externalRef: "https://example.com/" },
    })).toThrow(/needs match/);
    expect(() => normalizeIssueExecutionPolicy({
      monitor: { nextCheckAt: NEXT, kind: "http_content_match", externalRef: "https://example.com/", match: { type: "regex", pattern: "(a+)+" } },
    })).toThrow();
  });
});
