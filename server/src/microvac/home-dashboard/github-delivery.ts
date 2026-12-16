// MON-1635: read a project's "delivered" signal for the Microvac home
// aggregation — merged pull requests in the last 7 days and the latest
// release — straight from its workspace's GitHub repository.
//
// A GitHub outage, rate limit or missing credential must never break the home
// page (docs/microvac/home-dashboard.md): any read failure degrades to
// `githubUnavailable: true` so the row still renders with "—" instead of
// throwing. Only a project with no linked repository reports
// `repoAvailable: false`.

import type { HomeDashboardDelivery } from "@paperclipai/shared";
import { createGitHubJsonGetter, gitHubRepoApiPath, type GitHubJsonGetter } from "@microvac/plugin-pr-ci-monitor";
import { isGitHubDotCom } from "../../services/github-fetch.js";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** Parse `https://github.com/{owner}/{repo}` (optionally with a trailing `.git`). Returns
 *  null for anything else (non-GitHub host, missing parts, malformed URL). */
export function parseGitHubRepoUrl(repoUrl: string | null | undefined): { owner: string; repo: string } | null {
  if (!repoUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(repoUrl);
  } catch {
    return null;
  }
  if (!isGitHubDotCom(parsed.hostname)) return null;
  const [owner, repoRaw] = parsed.pathname.replace(/^\/+/, "").split("/");
  if (!owner || !repoRaw) return null;
  return { owner, repo: repoRaw.replace(/\.git$/, "") };
}

interface GitHubReleaseFixture {
  tag_name: string;
  published_at: string | null;
  draft?: boolean;
  prerelease?: boolean;
}

interface GitHubSearchIssuesFixture {
  total_count: number;
}

const UNAVAILABLE: HomeDashboardDelivery = {
  repoAvailable: false, mergedPrCount7d: null, latestRelease: null, githubUnavailable: false,
};

/**
 * Reads the 7-day merged-PR count and the latest published release for one
 * repository. `getJson` is injectable for tests; production builds one per
 * call with `readProjectDelivery.buildGetter`.
 */
export async function readProjectDelivery(input: {
  repoUrl: string | null | undefined;
  getJson: GitHubJsonGetter;
  now?: Date;
}): Promise<HomeDashboardDelivery> {
  const ref = parseGitHubRepoUrl(input.repoUrl);
  if (!ref) return UNAVAILABLE;
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - SEVEN_DAYS_MS).toISOString().slice(0, 10);
  const repoPath = gitHubRepoApiPath(ref);

  const [mergedResult, releaseResult] = await Promise.all([
    input.getJson<GitHubSearchIssuesFixture>(
      `https://api.github.com/search/issues?q=${encodeURIComponent(
        `repo:${ref.owner}/${ref.repo} is:pr is:merged merged:>=${since}`,
      )}`,
    ),
    input.getJson<GitHubReleaseFixture>(`${repoPath}/releases/latest`),
  ]);

  const githubUnavailable = !mergedResult.ok || (!releaseResult.ok && releaseResult.reason !== "github_not_found");
  return {
    repoAvailable: true,
    mergedPrCount7d: mergedResult.ok ? mergedResult.body.total_count : null,
    latestRelease: releaseResult.ok && releaseResult.body.published_at
      ? { tag: releaseResult.body.tag_name, publishedAt: releaseResult.body.published_at }
      : null,
    githubUnavailable,
  };
}

/** Builds the injectable GitHub JSON getter for a resolved company token. */
export function buildHomeDashboardGitHubGetter(token: string | null): GitHubJsonGetter {
  return createGitHubJsonGetter({ token, userAgent: "microvac-home-dashboard" });
}
