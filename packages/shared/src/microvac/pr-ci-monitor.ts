/**
 * PR CI monitor (`docs/microvac/pr-ci-monitor.md`). An issue monitor of kind
 * `github_pr_checks` watches the checks of one GitHub pull request. The server
 * checks GitHub when the monitor is due and wakes the assignee only when CI has
 * finished, the pull request is merged or closed, or the attempt budget is spent.
 *
 * This module has no imports from `../constants.js`, because the constants
 * module imports the monitor kind from here.
 */

export const GITHUB_PR_CHECKS_MONITOR_KIND = "github_pr_checks" as const;
export const GITHUB_PR_CHECKS_SERVICE_NAME = "GitHub PR checks";

export const PR_CI_MONITOR_DEFAULT_INTERVAL_MS = 10 * 60_000;
export const PR_CI_MONITOR_MIN_INTERVAL_MS = 60_000;
export const PR_CI_MONITOR_MAX_INTERVAL_MS = 6 * 60 * 60_000;
export const PR_CI_MONITOR_DEFAULT_MAX_ATTEMPTS = 6;
/**
 * Extra waiting time, past `maxAttempts`, while the head's checks are still
 * running. A busy CI (sharded test jobs queued on shared runners) often takes
 * longer than the attempt budget; waking the agent only to re-arm the monitor
 * costs a full model run per wake (MON-1867). A head with no checks at all
 * still wakes at the budget: CI may never have started.
 */
export const PR_CI_MONITOR_RUNNING_GRACE_MS = 3 * 60 * 60_000;
/**
 * The only merge method a `mergeOnGreen` monitor uses: a merge commit, never a
 * squash or a rebase, so the branch history stays intact (MON-1665).
 */
export const PR_CI_MONITOR_MERGE_METHOD = "merge" as const;

export interface GitHubPullRequestRef {
  owner: string;
  repo: string;
  number: number;
  /** Canonical `https://github.com/<owner>/<repo>/pull/<n>` URL, without the interval. */
  url: string;
  /** Re-check interval. The default applies when the ref carries no `#every=` fragment. */
  intervalMs: number;
}

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const PULL_SUBPAGES = new Set(["", "checks", "files", "commits"]);
const EVERY_FRAGMENT_PATTERN = /^every=(\d{1,6})$/;

/**
 * Parse a GitHub pull request URL. Accepts `https://github.com/<owner>/<repo>/pull/<n>`
 * with an optional `/checks`, `/files` or `/commits` suffix. Rejects a query string,
 * credentials, a port and every other host, so the canonical value never carries a
 * secret. A `#every=<seconds>` fragment stores a non-default re-check interval; other
 * fragments (for example `#issuecomment-1`) are dropped.
 */
export function parseGitHubPullRequestUrl(value: unknown): GitHubPullRequestRef | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search) return null;
  const host = url.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return null;
  const segments = url.pathname.split("/").slice(1);
  if (segments.at(-1) === "" && segments.length > 4) segments.pop();
  if (segments.length < 4 || segments.length > 5) return null;
  const [owner, repo, pull, rawNumber, subpage = ""] = segments;
  if (!owner || !repo || pull !== "pull" || !rawNumber) return null;
  if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo) || repo === "." || repo === "..") return null;
  if (!/^[1-9]\d{0,9}$/.test(rawNumber) || !PULL_SUBPAGES.has(subpage)) return null;
  const number = Number(rawNumber);
  let intervalMs = PR_CI_MONITOR_DEFAULT_INTERVAL_MS;
  const everyMatch = EVERY_FRAGMENT_PATTERN.exec(url.hash.replace(/^#/, ""));
  if (everyMatch) {
    const ms = Number(everyMatch[1]) * 1000;
    if (ms < PR_CI_MONITOR_MIN_INTERVAL_MS || ms > PR_CI_MONITOR_MAX_INTERVAL_MS) return null;
    intervalMs = ms;
  }
  return { owner, repo, number, url: `https://github.com/${owner}/${repo}/pull/${number}`, intervalMs };
}

/** The stored monitor `externalRef`: the canonical URL, plus `#every=<s>` for a non-default interval. */
export function formatPrCiMonitorExternalRef(ref: Pick<GitHubPullRequestRef, "url" | "intervalMs">): string {
  return ref.intervalMs === PR_CI_MONITOR_DEFAULT_INTERVAL_MS
    ? ref.url
    : `${ref.url}#every=${Math.round(ref.intervalMs / 1000)}`;
}

/** True when `value` is already a canonical PR CI monitor ref (safe to show without redaction). */
export function isCanonicalPrCiMonitorExternalRef(value: unknown): value is string {
  const parsed = parseGitHubPullRequestUrl(value);
  return parsed !== null && formatPrCiMonitorExternalRef(parsed) === value;
}

/** Parse a duration such as `90s`, `10m`, `1h` or a bare number of minutes. */
export function parsePrCiMonitorInterval(value: string): number | null {
  const match = /^(\d+)\s*(s|m|h)?$/i.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] ?? "m").toLowerCase();
  const ms = amount * (unit === "s" ? 1000 : unit === "h" ? 3_600_000 : 60_000);
  if (ms < PR_CI_MONITOR_MIN_INTERVAL_MS || ms > PR_CI_MONITOR_MAX_INTERVAL_MS) return null;
  return ms;
}
