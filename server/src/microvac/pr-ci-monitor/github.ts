// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): read the CI result
// of one GitHub pull request. `fetch` is injectable so tests use fixtures.

import { PR_CI_MONITOR_MERGE_METHOD, type GitHubPullRequestRef } from "@paperclipai/shared";

export type PrCiFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Subset of `GET /repos/{o}/{r}/pulls/{n}`. */
export interface GitHubPullRequestFixture {
  state: "open" | "closed" | string;
  merged?: boolean | null;
  merged_at?: string | null;
  draft?: boolean | null;
  /** `null` while GitHub is still computing it. */
  mergeable?: boolean | null;
  /** For example `clean`, `dirty` (conflict), `blocked`, `behind`, `unstable`, `unknown`. */
  mergeable_state?: string | null;
  head?: { sha?: string | null } | null;
  base?: { repo?: { private?: boolean | null } | null } | null;
  /** The merge commit GitHub created, once `merged` is true. */
  merge_commit_sha?: string | null;
}

/** Subset of one item of `GET /repos/{o}/{r}/commits/{sha}/check-runs`. */
export interface GitHubCheckRunFixture {
  id: number;
  name: string;
  status: "queued" | "in_progress" | "completed" | "waiting" | "requested" | "pending" | string;
  conclusion?: string | null;
}

/** Subset of one item of `GET /repos/{o}/{r}/commits/{sha}/status` → `statuses`. */
export interface GitHubCommitStatusFixture {
  context: string;
  state: "pending" | "success" | "failure" | "error" | string;
}

export type PrCiStatus = "passed" | "failed" | "pending" | "merged" | "closed";

export interface PrCiClassification {
  status: PrCiStatus;
  headSha: string | null;
  failingChecks: string[];
  pendingChecks: string[];
  passedCount: number;
  totalChecks: number;
  /** GitHub's view of the pull request, used by a `mergeOnGreen` monitor. */
  mergeable: boolean | null;
  mergeableState: string | null;
  draft: boolean;
}

const FAILING_CONCLUSIONS = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure"]);
const PASSING_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);

/**
 * Classify the CI state of a pull request head commit.
 *
 * - A merged or closed pull request wins over the checks.
 * - Check runs are de-duplicated by name; the newest run (highest id) counts, so a
 *   re-run replaces the failed attempt.
 * - `pending` while any check is not complete, or while the head has no checks yet
 *   (CI may not have started). Else `failed` when any check failed, else `passed`.
 */
export function classifyPullRequestCi(input: {
  pullRequest: GitHubPullRequestFixture;
  checkRuns: readonly GitHubCheckRunFixture[];
  statuses: readonly GitHubCommitStatusFixture[];
}): PrCiClassification {
  const headSha = input.pullRequest.head?.sha ?? null;
  const latestRuns = new Map<string, GitHubCheckRunFixture>();
  for (const run of input.checkRuns) {
    const previous = latestRuns.get(run.name);
    if (!previous || run.id > previous.id) latestRuns.set(run.name, run);
  }
  const latestStatuses = new Map<string, GitHubCommitStatusFixture>();
  for (const status of input.statuses) {
    if (!latestStatuses.has(status.context)) latestStatuses.set(status.context, status);
  }

  const failingChecks: string[] = [];
  const pendingChecks: string[] = [];
  let passedCount = 0;
  for (const run of latestRuns.values()) {
    if (run.status !== "completed") pendingChecks.push(run.name);
    else if (run.conclusion && FAILING_CONCLUSIONS.has(run.conclusion)) failingChecks.push(run.name);
    else if (run.conclusion && PASSING_CONCLUSIONS.has(run.conclusion)) passedCount += 1;
    else pendingChecks.push(run.name); // `stale` or a missing conclusion: not final yet.
  }
  for (const status of latestStatuses.values()) {
    if (status.state === "success") passedCount += 1;
    else if (status.state === "failure" || status.state === "error") failingChecks.push(status.context);
    else pendingChecks.push(status.context);
  }
  failingChecks.sort();
  pendingChecks.sort();
  const totalChecks = latestRuns.size + latestStatuses.size;
  const base = {
    headSha, failingChecks, pendingChecks, passedCount, totalChecks,
    mergeable: typeof input.pullRequest.mergeable === "boolean" ? input.pullRequest.mergeable : null,
    mergeableState: typeof input.pullRequest.mergeable_state === "string" ? input.pullRequest.mergeable_state : null,
    draft: input.pullRequest.draft === true,
  };

  if (input.pullRequest.merged || input.pullRequest.merged_at) return { status: "merged", ...base };
  if (input.pullRequest.state === "closed") return { status: "closed", ...base };
  if (pendingChecks.length > 0 || totalChecks === 0) return { status: "pending", ...base };
  if (failingChecks.length > 0) return { status: "failed", ...base };
  return { status: "passed", ...base };
}

export type PrCiFetchResult =
  | ({ ok: true; isPrivate: boolean | null } & PrCiClassification)
  | { ok: false; reason: "github_not_found" | "github_unauthorized" | "github_rate_limited" | "github_error" | "github_unreachable"; httpStatus?: number };

const MAX_CHECK_RUN_PAGES = 5;

export type GitHubFetchFailure = Extract<PrCiFetchResult, { ok: false }>;
export type GitHubJsonGetter = <T>(url: string) => Promise<{ ok: true; body: T } | GitHubFetchFailure>;

/**
 * A GET helper for the GitHub REST API, shared by the PR CI monitor and the
 * `github_workflow_run` probe monitor. Never throws for GitHub failures; the result
 * says what went wrong. The token is sent only in the `Authorization` header.
 */
export function createGitHubJsonGetter(input: {
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
  userAgent?: string;
}): GitHubJsonGetter {
  const doFetch: PrCiFetch = input.fetch ?? ((url, init) => fetch(url, init));
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": input.userAgent ?? "microvac-pr-ci-monitor",
  };
  if (input.token) headers.authorization = `Bearer ${input.token}`;
  const timeoutMs = input.timeoutMs ?? 15_000;

  return async function getJson<T>(url: string) {
    let response: Response;
    try {
      response = await doFetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      return { ok: false, reason: "github_unreachable" } as const;
    }
    if (response.ok) {
      try {
        return { ok: true, body: (await response.json()) as T } as const;
      } catch {
        return { ok: false, reason: "github_error", httpStatus: response.status } as const;
      }
    }
    const httpStatus = response.status;
    if (httpStatus === 404) return { ok: false, reason: "github_not_found", httpStatus } as const;
    if (httpStatus === 401) return { ok: false, reason: "github_unauthorized", httpStatus } as const;
    if (httpStatus === 429 || (httpStatus === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
      return { ok: false, reason: "github_rate_limited", httpStatus } as const;
    }
    if (httpStatus === 403) return { ok: false, reason: "github_unauthorized", httpStatus } as const;
    return { ok: false, reason: "github_error", httpStatus } as const;
  };
}

/** `https://api.github.com/repos/<owner>/<repo>` with both parts URL-encoded. */
export function gitHubRepoApiPath(ref: { owner: string; repo: string }) {
  return `https://api.github.com/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;
}

/**
 * Fetch the pull request, its head check runs and its combined commit status, then
 * classify them. Never throws for GitHub failures; the result says what went wrong.
 * The token is sent only in the `Authorization` header and never appears in a result.
 */
export async function fetchPullRequestCi(input: {
  ref: Pick<GitHubPullRequestRef, "owner" | "repo" | "number">;
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<PrCiFetchResult> {
  const repoPath = gitHubRepoApiPath(input.ref);
  const getJson = createGitHubJsonGetter({ token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs });

  const pull = await getJson<GitHubPullRequestFixture>(`${repoPath}/pulls/${input.ref.number}`);
  if (!pull.ok) return pull;
  const pullRequest = pull.body;
  const sha = pullRequest.head?.sha;
  if (!sha || !/^[0-9a-f]{7,64}$/i.test(sha)) return { ok: false, reason: "github_error" };

  const checkRuns: GitHubCheckRunFixture[] = [];
  for (let page = 1; page <= MAX_CHECK_RUN_PAGES; page += 1) {
    const runs = await getJson<{ total_count?: number; check_runs?: GitHubCheckRunFixture[] }>(
      `${repoPath}/commits/${sha}/check-runs?per_page=100&page=${page}`,
    );
    if (!runs.ok) return runs;
    const batch = Array.isArray(runs.body.check_runs) ? runs.body.check_runs : [];
    checkRuns.push(...batch);
    if (batch.length < 100 || checkRuns.length >= (runs.body.total_count ?? 0)) break;
  }
  const combined = await getJson<{ statuses?: GitHubCommitStatusFixture[] }>(`${repoPath}/commits/${sha}/status?per_page=100`);
  if (!combined.ok) return combined;
  const statuses = Array.isArray(combined.body.statuses) ? combined.body.statuses : [];

  const isPrivate = typeof pullRequest.base?.repo?.private === "boolean" ? pullRequest.base.repo.private : null;
  return { ok: true, isPrivate, ...classifyPullRequestCi({ pullRequest, checkRuns, statuses }) };
}

export interface GitHubPullRequestSnapshot {
  headSha: string | null;
  state: "open" | "closed" | string;
  merged: boolean;
  /** The merge commit, once `merged` is true. */
  mergeCommitSha: string | null;
  mergeable: boolean | null;
  mergeableState: string | null;
  draft: boolean;
}

export type PullRequestSnapshotResult =
  | { ok: true; snapshot: GitHubPullRequestSnapshot }
  | GitHubFetchFailure;

/**
 * A lightweight `GET /repos/{o}/{r}/pulls/{n}` read: the pull request's head,
 * merge, and mergeability state, with none of `fetchPullRequestCi`'s check-run
 * or status calls. Used by the `pr_merge` check (MON-1785) and by a paused
 * watch plan polling the PR for a new commit or an external merge/close.
 */
export async function fetchPullRequestSnapshot(input: {
  ref: Pick<GitHubPullRequestRef, "owner" | "repo" | "number">;
  token: string | null;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<PullRequestSnapshotResult> {
  const getJson = createGitHubJsonGetter({ token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs });
  const pull = await getJson<GitHubPullRequestFixture>(`${gitHubRepoApiPath(input.ref)}/pulls/${input.ref.number}`);
  if (!pull.ok) return pull;
  const p = pull.body;
  return {
    ok: true,
    snapshot: {
      headSha: p.head?.sha ?? null,
      state: p.state,
      merged: Boolean(p.merged || p.merged_at),
      mergeCommitSha: typeof p.merge_commit_sha === "string" ? p.merge_commit_sha : null,
      mergeable: typeof p.mergeable === "boolean" ? p.mergeable : null,
      mergeableState: typeof p.mergeable_state === "string" ? p.mergeable_state : null,
      draft: p.draft === true,
    },
  };
}

export type PrMergeFailureReason =
  | "not_mergeable"
  | "head_changed"
  | "merge_forbidden"
  | "github_not_found"
  | "github_rate_limited"
  | "github_error"
  | "github_unreachable";

export type PrMergeResult =
  | { ok: true; sha: string }
  | { ok: false; reason: PrMergeFailureReason; httpStatus?: number; message: string | null };

const MERGE_MESSAGE_LIMIT = 300;

function gitHubMessage(body: unknown): string | null {
  const message = body && typeof body === "object" ? (body as { message?: unknown }).message : null;
  if (typeof message !== "string") return null;
  const trimmed = message.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, MERGE_MESSAGE_LIMIT) : null;
}

/**
 * Merge a pull request with a merge commit (`PUT /repos/{o}/{r}/pulls/{n}/merge`,
 * `merge_method: merge`; never squash or rebase). `sha` pins the head that CI
 * checked: GitHub answers 409 when the branch moved since. Never throws for GitHub
 * failures. The token is sent only in the `Authorization` header and never appears
 * in a result; `message` is GitHub's own error text.
 */
export async function mergePullRequest(input: {
  ref: Pick<GitHubPullRequestRef, "owner" | "repo" | "number">;
  token: string;
  sha: string;
  fetch?: PrCiFetch;
  timeoutMs?: number;
}): Promise<PrMergeResult> {
  const doFetch: PrCiFetch = input.fetch ?? ((url, init) => fetch(url, init));
  let response: Response;
  try {
    response = await doFetch(`${gitHubRepoApiPath(input.ref)}/pulls/${input.ref.number}/merge`, {
      method: "PUT",
      headers: {
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "microvac-pr-ci-monitor",
        authorization: `Bearer ${input.token}`,
      },
      body: JSON.stringify({ merge_method: PR_CI_MONITOR_MERGE_METHOD, sha: input.sha }),
      signal: AbortSignal.timeout(input.timeoutMs ?? 30_000),
    });
  } catch {
    return { ok: false, reason: "github_unreachable", message: null };
  }
  const body: unknown = await response.json().catch(() => null);
  const httpStatus = response.status;
  if (response.ok) {
    const sha = body && typeof body === "object" ? (body as { sha?: unknown; merged?: unknown }).sha : null;
    const merged = body && typeof body === "object" ? (body as { merged?: unknown }).merged : null;
    if (merged !== false && typeof sha === "string" && /^[0-9a-f]{7,64}$/i.test(sha)) return { ok: true, sha };
    return { ok: false, reason: "github_error", httpStatus, message: gitHubMessage(body) };
  }
  const message = gitHubMessage(body);
  if (httpStatus === 405 || httpStatus === 422) return { ok: false, reason: "not_mergeable", httpStatus, message };
  if (httpStatus === 409) return { ok: false, reason: "head_changed", httpStatus, message };
  if (httpStatus === 404) return { ok: false, reason: "github_not_found", httpStatus, message };
  if (httpStatus === 429 || (httpStatus === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    return { ok: false, reason: "github_rate_limited", httpStatus, message };
  }
  if (httpStatus === 401 || httpStatus === 403) return { ok: false, reason: "merge_forbidden", httpStatus, message };
  return { ok: false, reason: "github_error", httpStatus, message };
}
