import { describe, expect, it } from "vitest";
import {
  formatPrCiMonitorExternalRef,
  isCanonicalPrCiMonitorExternalRef,
  parseGitHubPullRequestUrl,
  parsePrCiMonitorInterval,
  PR_CI_MONITOR_DEFAULT_INTERVAL_MS,
} from "./pr-ci-monitor.js";
import { ISSUE_EXECUTION_MONITOR_KINDS } from "../constants.js";
import { issueExecutionMonitorPolicySchema } from "../validators/issue.js";

describe("parseGitHubPullRequestUrl", () => {
  it("accepts a pull request URL and canonicalizes it", () => {
    expect(parseGitHubPullRequestUrl("https://github.com/microvac-ai/microvac/pull/120")).toEqual({
      owner: "microvac-ai",
      repo: "microvac",
      number: 120,
      url: "https://github.com/microvac-ai/microvac/pull/120",
      intervalMs: PR_CI_MONITOR_DEFAULT_INTERVAL_MS,
    });
    expect(parseGitHubPullRequestUrl("https://www.github.com/a/b.c/pull/7/checks#issuecomment-1")?.url)
      .toBe("https://github.com/a/b.c/pull/7");
    expect(parseGitHubPullRequestUrl("https://github.com/a/b/pull/7/")?.url).toBe("https://github.com/a/b/pull/7");
  });

  it.each([
    "http://github.com/a/b/pull/1",
    "https://gitlab.com/a/b/pull/1",
    "https://github.com/a/b/issues/1",
    "https://github.com/a/b/pull/0",
    "https://github.com/a/b/pull/1?token=abc",
    "https://user:pass@github.com/a/b/pull/1",
    "https://github.com:8443/a/b/pull/1",
    "https://github.com/a/b/pull/1/merge",
    "https://github.com/a/b/pull/1#every=5",
    "not a url",
    42,
  ])("rejects %s", (value) => {
    expect(parseGitHubPullRequestUrl(value)).toBeNull();
  });

  it("round-trips a custom interval through the external ref", () => {
    const ref = parseGitHubPullRequestUrl("https://github.com/a/b/pull/3#every=300")!;
    expect(ref.intervalMs).toBe(300_000);
    expect(formatPrCiMonitorExternalRef(ref)).toBe("https://github.com/a/b/pull/3#every=300");
    expect(isCanonicalPrCiMonitorExternalRef("https://github.com/a/b/pull/3#every=300")).toBe(true);
    expect(isCanonicalPrCiMonitorExternalRef("https://github.com/a/b/pull/3/checks")).toBe(false);
    expect(isCanonicalPrCiMonitorExternalRef("https://example.test/deploy?token=x")).toBe(false);
  });
});

describe("parsePrCiMonitorInterval", () => {
  it("parses s, m, h and bare minutes inside the bounds", () => {
    expect(parsePrCiMonitorInterval("10m")).toBe(600_000);
    expect(parsePrCiMonitorInterval("90s")).toBe(90_000);
    expect(parsePrCiMonitorInterval("1h")).toBe(3_600_000);
    expect(parsePrCiMonitorInterval("15")).toBe(900_000);
    expect(parsePrCiMonitorInterval("30s")).toBeNull();
    expect(parsePrCiMonitorInterval("7h")).toBeNull();
    expect(parsePrCiMonitorInterval("ten")).toBeNull();
  });
});

describe("github_pr_checks monitor kind", () => {
  it("is a valid monitor kind in the shared schema", () => {
    expect(ISSUE_EXECUTION_MONITOR_KINDS).toContain("github_pr_checks");
    const parsed = issueExecutionMonitorPolicySchema.safeParse({
      nextCheckAt: "2026-12-05T12:00:00.000Z",
      kind: "github_pr_checks",
      serviceName: "GitHub PR checks",
      externalRef: "https://github.com/a/b/pull/3",
      maxAttempts: 6,
    });
    expect(parsed.success).toBe(true);
  });
});
