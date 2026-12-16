import { describe, expect, it, afterEach } from "vitest";
import {
  formatProbeMonitorExternalRef,
  GITHUB_WORKFLOW_RUN_MONITOR_KIND,
  HTTP_CONTENT_MATCH_MONITOR_KIND,
  isCanonicalProbeMonitorExternalRef,
  parseGitHubWorkflowRunUrl,
  parseHttpProbeUrl,
  probeMatchPatternProblem,
  probeTextMatches,
  PROBE_MONITOR_DEFAULT_INTERVAL_MS,
} from "./probe-monitors.js";
import { ISSUE_EXECUTION_MONITOR_KINDS } from "../constants.js";
import { issueExecutionMonitorPolicySchema } from "../validators/issue.js";
import { __unregisterMonitorKindForTests, registerMonitorKind } from "./monitor-kind-registry.js";

describe("parseHttpProbeUrl", () => {
  it("accepts http and https URLs, drops the fragment and keeps the query", () => {
    expect(parseHttpProbeUrl("https://staging.example.com/api/health?format=json#top")).toEqual({
      url: "https://staging.example.com/api/health?format=json",
      intervalMs: PROBE_MONITOR_DEFAULT_INTERVAL_MS,
    });
    expect(parseHttpProbeUrl("http://example.com:8080/version")?.url).toBe("http://example.com:8080/version");
  });

  it("reads a #every= interval within bounds", () => {
    expect(parseHttpProbeUrl("https://example.com/v#every=120")?.intervalMs).toBe(120_000);
    expect(parseHttpProbeUrl("https://example.com/v#every=10")).toBeNull();
    expect(parseHttpProbeUrl("https://example.com/v#every=999999")).toBeNull();
  });

  it("rejects other schemes, credentials and secret-looking query parameters", () => {
    for (const value of [
      "ftp://example.com/file",
      "file:///etc/passwd",
      "gopher://example.com",
      "https://user:pass@example.com/",
      "https://example.com/?token=abc",
      "https://example.com/?api_key=abc",
      "https://example.com/?X-Amz-Signature=abc",
      "not a url",
      "",
      null,
      42,
      `https://example.com/${"a".repeat(600)}`,
    ]) expect(parseHttpProbeUrl(value), String(value)).toBeNull();
  });
});

describe("parseGitHubWorkflowRunUrl", () => {
  it("canonicalizes a run URL and drops attempt, job and query suffixes", () => {
    const expected = {
      owner: "microvac-ai", repo: "microvac", runId: 123456789,
      url: "https://github.com/microvac-ai/microvac/actions/runs/123456789",
      intervalMs: PROBE_MONITOR_DEFAULT_INTERVAL_MS,
    };
    expect(parseGitHubWorkflowRunUrl("https://github.com/microvac-ai/microvac/actions/runs/123456789")).toEqual(expected);
    expect(parseGitHubWorkflowRunUrl("https://github.com/microvac-ai/microvac/actions/runs/123456789/")).toEqual(expected);
    expect(parseGitHubWorkflowRunUrl("https://github.com/microvac-ai/microvac/actions/runs/123456789/attempts/2")).toEqual(expected);
    expect(parseGitHubWorkflowRunUrl("https://github.com/microvac-ai/microvac/actions/runs/123456789/job/987?pr=12")).toEqual(expected);
    expect(parseGitHubWorkflowRunUrl("https://github.com/microvac-ai/microvac/actions/runs/123456789#every=600")?.intervalMs).toBe(600_000);
  });

  it("rejects other hosts, paths and malformed ids", () => {
    for (const value of [
      "http://github.com/o/r/actions/runs/1",
      "https://gitlab.com/o/r/actions/runs/1",
      "https://github.com:444/o/r/actions/runs/1",
      "https://github.com/o/r/actions/workflows/ci.yml",
      "https://github.com/o/r/pull/1",
      "https://github.com/o/r/actions/runs/abc",
      "https://github.com/o/r/actions/runs/0",
      "https://github.com/o/r/actions/runs/1/logs/2",
      "https://github.com/o/../actions/runs/1",
    ]) expect(parseGitHubWorkflowRunUrl(value), value).toBeNull();
  });
});

describe("canonical probe refs", () => {
  it("formats a non-default interval and recognizes only canonical values of the right kind", () => {
    const ref = parseHttpProbeUrl("https://example.com/v#every=60")!;
    const stored = formatProbeMonitorExternalRef(ref);
    expect(stored).toBe("https://example.com/v#every=60");
    expect(isCanonicalProbeMonitorExternalRef(HTTP_CONTENT_MATCH_MONITOR_KIND, stored)).toBe(true);
    expect(isCanonicalProbeMonitorExternalRef(HTTP_CONTENT_MATCH_MONITOR_KIND, "https://EXAMPLE.com/v")).toBe(false);
    expect(isCanonicalProbeMonitorExternalRef("external_service", stored)).toBe(false);
    expect(isCanonicalProbeMonitorExternalRef(null, stored)).toBe(false);
    expect(isCanonicalProbeMonitorExternalRef(GITHUB_WORKFLOW_RUN_MONITOR_KIND, "https://github.com/o/r/actions/runs/5")).toBe(true);
  });
});

describe("probe match", () => {
  it("matches literals, regexes and negations", () => {
    expect(probeTextMatches({ type: "literal", pattern: "rc.58" }, "version 0.2.0-rc.58")).toBe(true);
    expect(probeTextMatches({ type: "literal", pattern: "RC.58" }, "version 0.2.0-rc.58")).toBe(false);
    expect(probeTextMatches({ type: "regex", pattern: "rc\\.(5[8-9]|[6-9]\\d)" }, "rc.61")).toBe(true);
    expect(probeTextMatches({ type: "literal", pattern: "rc.57", negate: true }, "rc.58")).toBe(true);
    expect(probeTextMatches({ type: "literal", pattern: "rc.57", negate: true }, "rc.57")).toBe(false);
  });

  it("refuses invalid and catastrophic-backtracking regexes", () => {
    expect(probeMatchPatternProblem({ type: "regex", pattern: "(" })).toMatch(/not a valid/);
    expect(probeMatchPatternProblem({ type: "regex", pattern: "(a+)+$" })).toMatch(/nest/);
    expect(probeMatchPatternProblem({ type: "regex", pattern: "(\\w*)*" })).toMatch(/nest/);
    expect(probeMatchPatternProblem({ type: "regex", pattern: "(a|b)\\1" })).toMatch(/back-reference/);
    expect(probeMatchPatternProblem({ type: "regex", pattern: "(a|aa)+$" })).toMatch(/alternation/);
    expect(probeMatchPatternProblem({ type: "regex", pattern: "rc\\.(58|59)" })).toBeNull();
    expect(probeMatchPatternProblem({ type: "regex", pattern: "x".repeat(301) })).toMatch(/at most/);
    expect(probeMatchPatternProblem({ type: "regex", pattern: "\"version\":\\s*\"0\\.2\\.0-rc\\.58\"" })).toBeNull();
    expect(probeMatchPatternProblem({ type: "literal", pattern: "(a+)+" })).toBeNull();
    expect(probeTextMatches({ type: "regex", pattern: "(a+)+$" }, "aaaa")).toBe(false);
  });
});

describe("monitor policy schema", () => {
  const base = { nextCheckAt: "2026-12-05T12:00:00.000Z" };

  afterEach(() => {
    __unregisterMonitorKindForTests(HTTP_CONTENT_MATCH_MONITOR_KIND);
    __unregisterMonitorKindForTests(GITHUB_WORKFLOW_RUN_MONITOR_KIND);
  });

  it("are not build-time kinds: a plugin registers them at runtime (MON-1841)", () => {
    expect(ISSUE_EXECUTION_MONITOR_KINDS).not.toContain("http_content_match");
    expect(ISSUE_EXECUTION_MONITOR_KINDS).not.toContain("github_workflow_run");
  });

  it("refuses http_content_match while its plugin is off, accepts it once registered (MON-1841)", () => {
    const policy = {
      ...base, kind: "http_content_match", externalRef: "https://example.com/v",
      match: { type: "literal", pattern: "rc.58", header: "x-version" },
    };
    expect(issueExecutionMonitorPolicySchema.safeParse(policy).success).toBe(false);
    registerMonitorKind(HTTP_CONTENT_MATCH_MONITOR_KIND);
    const parsed = issueExecutionMonitorPolicySchema.parse(policy);
    expect(parsed.match).toEqual({ type: "literal", pattern: "rc.58", header: "x-version" });
  });

  it("keeps monitors without a match unchanged", () => {
    expect("match" in issueExecutionMonitorPolicySchema.parse(base)).toBe(false);
  });

  it("rejects malformed match specs", () => {
    for (const match of [
      { type: "glob", pattern: "x" },
      { type: "literal", pattern: "" },
      { type: "regex", pattern: "(a+)+" },
      { type: "literal", pattern: "x", header: "bad header" },
      { type: "literal", pattern: "x", extra: true },
    ]) expect(issueExecutionMonitorPolicySchema.safeParse({ ...base, match }).success, JSON.stringify(match)).toBe(false);
  });
});
