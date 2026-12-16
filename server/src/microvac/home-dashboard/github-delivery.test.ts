import { describe, expect, it } from "vitest";
import { parseGitHubRepoUrl, readProjectDelivery } from "./github-delivery.js";
import type { GitHubJsonGetter } from "@microvac/plugin-pr-ci-monitor";

describe("parseGitHubRepoUrl", () => {
  it("parses a github.com repo URL", () => {
    expect(parseGitHubRepoUrl("https://github.com/microvac-ai/microvac")).toEqual({ owner: "microvac-ai", repo: "microvac" });
  });
  it("strips a trailing .git", () => {
    expect(parseGitHubRepoUrl("https://github.com/microvac-ai/microvac.git")).toEqual({ owner: "microvac-ai", repo: "microvac" });
  });
  it("returns null for a non-GitHub host", () => {
    expect(parseGitHubRepoUrl("https://gitlab.com/owner/repo")).toBeNull();
  });
  it("returns null for no URL", () => {
    expect(parseGitHubRepoUrl(null)).toBeNull();
  });
});

describe("readProjectDelivery", () => {
  const neverCalled: GitHubJsonGetter = async () => {
    throw new Error("should not be called for a project with no repo");
  };

  it("reports the repo unavailable without calling GitHub when there is no repo URL", async () => {
    const result = await readProjectDelivery({ repoUrl: null, getJson: neverCalled });
    expect(result).toEqual({ repoAvailable: false, mergedPrCount7d: null, latestRelease: null, githubUnavailable: false });
  });

  it("degrades to githubUnavailable instead of throwing on a GitHub outage", async () => {
    const getJson: GitHubJsonGetter = async () => ({ ok: false, httpStatus: 503, reason: "github_error" });
    const result = await readProjectDelivery({ repoUrl: "https://github.com/acme/widgets", getJson, now: new Date("2026-12-14T00:00:00Z") });
    expect(result.repoAvailable).toBe(true);
    expect(result.githubUnavailable).toBe(true);
    expect(result.mergedPrCount7d).toBeNull();
    expect(result.latestRelease).toBeNull();
  });

  it("reports the merged PR count and latest release on a successful read", async () => {
    const getJson = (async (url: string) => {
      if (url.includes("/search/issues")) return { ok: true, body: { total_count: 4 } };
      return { ok: true, body: { tag_name: "v2.0.0", published_at: "2026-12-10T00:00:00.000Z" } };
    }) as GitHubJsonGetter;
    const result = await readProjectDelivery({ repoUrl: "https://github.com/acme/widgets", getJson, now: new Date("2026-12-14T00:00:00Z") });
    expect(result).toEqual({
      repoAvailable: true,
      mergedPrCount7d: 4,
      latestRelease: { tag: "v2.0.0", publishedAt: "2026-12-10T00:00:00.000Z" },
      githubUnavailable: false,
    });
  });

  it("does not flag githubUnavailable when a project simply has no releases yet", async () => {
    const getJson = (async (url: string) => {
      if (url.includes("/search/issues")) return { ok: true, body: { total_count: 0 } };
      return { ok: false, httpStatus: 404, reason: "github_not_found" };
    }) as GitHubJsonGetter;
    const result = await readProjectDelivery({ repoUrl: "https://github.com/acme/widgets", getJson, now: new Date("2026-12-14T00:00:00Z") });
    expect(result.githubUnavailable).toBe(false);
    expect(result.latestRelease).toBeNull();
  });
});
