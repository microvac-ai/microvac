// @ts-check
// Microvac PR CI monitor (docs/microvac/pr-ci-monitor.md): read the CI result
// of one GitHub pull request. `fetch` is injectable so tests use fixtures.

import { PR_CI_MONITOR_MERGE_METHOD } from "@paperclipai/shared";

/** @typedef {(url: string, init: RequestInit) => Promise<Response>} PrCiFetch */

/**
 * Subset of `GET /repos/{o}/{r}/pulls/{n}`.
 * @typedef {{
 *   state: "open" | "closed" | string,
 *   merged?: boolean | null,
 *   merged_at?: string | null,
 *   draft?: boolean | null,
 *   mergeable?: boolean | null,
 *   mergeable_state?: string | null,
 *   head?: { sha?: string | null } | null,
 *   base?: { repo?: { private?: boolean | null } | null } | null,
 *   merge_commit_sha?: string | null,
 * }} GitHubPullRequestFixture
 */

/**
 * Subset of one item of `GET /repos/{o}/{r}/commits/{sha}/check-runs`.
 * @typedef {{
 *   id: number,
 *   name: string,
 *   status: "queued" | "in_progress" | "completed" | "waiting" | "requested" | "pending" | string,
 *   conclusion?: string | null,
 * }} GitHubCheckRunFixture
 */

/**
 * Subset of one item of `GET /repos/{o}/{r}/commits/{sha}/status` -> `statuses`.
 * @typedef {{ context: string, state: "pending" | "success" | "failure" | "error" | string }} GitHubCommitStatusFixture
 */

/** @typedef {"passed" | "failed" | "pending" | "merged" | "closed"} PrCiStatus */

/**
 * @typedef {{
 *   status: PrCiStatus,
 *   headSha: string | null,
 *   failingChecks: string[],
 *   pendingChecks: string[],
 *   passedCount: number,
 *   totalChecks: number,
 *   mergeable: boolean | null,
 *   mergeableState: string | null,
 *   draft: boolean,
 * }} PrCiClassification
 */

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
 * @param {{ pullRequest: GitHubPullRequestFixture, checkRuns: readonly GitHubCheckRunFixture[], statuses: readonly GitHubCommitStatusFixture[] }} input
 * @returns {PrCiClassification}
 */
export function classifyPullRequestCi(input) {
  const headSha = input.pullRequest.head?.sha ?? null;
  const latestRuns = new Map();
  for (const run of input.checkRuns) {
    const previous = latestRuns.get(run.name);
    if (!previous || run.id > previous.id) latestRuns.set(run.name, run);
  }
  const latestStatuses = new Map();
  for (const status of input.statuses) {
    if (!latestStatuses.has(status.context)) latestStatuses.set(status.context, status);
  }

  const failingChecks = [];
  const pendingChecks = [];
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

/**
 * @typedef {({ ok: true, isPrivate: boolean | null } & PrCiClassification)
 *   | { ok: false, reason: "github_not_found" | "github_unauthorized" | "github_rate_limited" | "github_error" | "github_unreachable", httpStatus?: number }
 * } PrCiFetchResult
 */

const MAX_CHECK_RUN_PAGES = 5;

/** @typedef {Extract<PrCiFetchResult, { ok: false }>} GitHubFetchFailure */
/** @typedef {<T>(url: string) => Promise<{ ok: true, body: T } | GitHubFetchFailure>} GitHubJsonGetter */

/**
 * A GET helper for the GitHub REST API, shared by the PR CI monitor and the
 * `github_workflow_run` probe monitor. Never throws for GitHub failures; the result
 * says what went wrong. The token is sent only in the `Authorization` header.
 * @param {{ token: string | null, fetch?: PrCiFetch, timeoutMs?: number, userAgent?: string }} input
 * @returns {GitHubJsonGetter}
 */
export function createGitHubJsonGetter(input) {
  const doFetch = input.fetch ?? ((url, init) => fetch(url, init));
  /** @type {Record<string, string>} */
  const headers = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": input.userAgent ?? "microvac-pr-ci-monitor",
  };
  if (input.token) headers.authorization = `Bearer ${input.token}`;
  const timeoutMs = input.timeoutMs ?? 15_000;

  return async function getJson(url) {
    let response;
    try {
      response = await doFetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      return { ok: false, reason: "github_unreachable" };
    }
    if (response.ok) {
      try {
        return { ok: true, body: /** @type {any} */ (await response.json()) };
      } catch {
        return { ok: false, reason: "github_error", httpStatus: response.status };
      }
    }
    const httpStatus = response.status;
    if (httpStatus === 404) return { ok: false, reason: "github_not_found", httpStatus };
    if (httpStatus === 401) return { ok: false, reason: "github_unauthorized", httpStatus };
    if (httpStatus === 429 || (httpStatus === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
      return { ok: false, reason: "github_rate_limited", httpStatus };
    }
    if (httpStatus === 403) return { ok: false, reason: "github_unauthorized", httpStatus };
    return { ok: false, reason: "github_error", httpStatus };
  };
}

/**
 * `https://api.github.com/repos/<owner>/<repo>` with both parts URL-encoded.
 * @param {{ owner: string, repo: string }} ref
 */
export function gitHubRepoApiPath(ref) {
  return `https://api.github.com/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;
}

/**
 * Fetch the pull request, its head check runs and its combined commit status, then
 * classify them. Never throws for GitHub failures; the result says what went wrong.
 * The token is sent only in the `Authorization` header and never appears in a result.
 * @param {{ ref: { owner: string, repo: string, number: number }, token: string | null, fetch?: PrCiFetch, timeoutMs?: number }} input
 * @returns {Promise<PrCiFetchResult>}
 */
export async function fetchPullRequestCi(input) {
  const repoPath = gitHubRepoApiPath(input.ref);
  const getJson = createGitHubJsonGetter({ token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs });

  const pull = await getJson(`${repoPath}/pulls/${input.ref.number}`);
  if (!pull.ok) return pull;
  const pullRequest = pull.body;
  const sha = pullRequest.head?.sha;
  if (!sha || !/^[0-9a-f]{7,64}$/i.test(sha)) return { ok: false, reason: "github_error" };

  const checkRuns = [];
  for (let page = 1; page <= MAX_CHECK_RUN_PAGES; page += 1) {
    const runs = await getJson(`${repoPath}/commits/${sha}/check-runs?per_page=100&page=${page}`);
    if (!runs.ok) return runs;
    const batch = Array.isArray(runs.body.check_runs) ? runs.body.check_runs : [];
    checkRuns.push(...batch);
    if (batch.length < 100 || checkRuns.length >= (runs.body.total_count ?? 0)) break;
  }
  const combined = await getJson(`${repoPath}/commits/${sha}/status?per_page=100`);
  if (!combined.ok) return combined;
  const statuses = Array.isArray(combined.body.statuses) ? combined.body.statuses : [];

  const isPrivate = typeof pullRequest.base?.repo?.private === "boolean" ? pullRequest.base.repo.private : null;
  return { ok: true, isPrivate, ...classifyPullRequestCi({ pullRequest, checkRuns, statuses }) };
}

/**
 * @typedef {{
 *   headSha: string | null,
 *   state: "open" | "closed" | string,
 *   merged: boolean,
 *   mergeCommitSha: string | null,
 *   mergeable: boolean | null,
 *   mergeableState: string | null,
 *   draft: boolean,
 * }} GitHubPullRequestSnapshot
 */

/** @typedef {{ ok: true, snapshot: GitHubPullRequestSnapshot } | GitHubFetchFailure} PullRequestSnapshotResult */

/**
 * A lightweight `GET /repos/{o}/{r}/pulls/{n}` read: the pull request's head,
 * merge, and mergeability state, with none of `fetchPullRequestCi`'s check-run
 * or status calls. Used by the `pr_merge` check (MON-1785) and by a paused
 * watch plan polling the PR for a new commit or an external merge/close.
 * @param {{ ref: { owner: string, repo: string, number: number }, token: string | null, fetch?: PrCiFetch, timeoutMs?: number }} input
 * @returns {Promise<PullRequestSnapshotResult>}
 */
export async function fetchPullRequestSnapshot(input) {
  const getJson = createGitHubJsonGetter({ token: input.token, fetch: input.fetch, timeoutMs: input.timeoutMs });
  const pull = await getJson(`${gitHubRepoApiPath(input.ref)}/pulls/${input.ref.number}`);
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

/**
 * @typedef {"not_mergeable" | "head_changed" | "merge_forbidden" | "github_not_found"
 *   | "github_rate_limited" | "github_error" | "github_unreachable"
 * } PrMergeFailureReason
 */

/** @typedef {{ ok: true, sha: string } | { ok: false, reason: PrMergeFailureReason, httpStatus?: number, message: string | null }} PrMergeResult */

const MERGE_MESSAGE_LIMIT = 300;

/** @param {unknown} body */
function gitHubMessage(body) {
  const message = body && typeof body === "object" ? (/** @type {{ message?: unknown }} */ (body)).message : null;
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
 * @param {{ ref: { owner: string, repo: string, number: number }, token: string, sha: string, fetch?: PrCiFetch, timeoutMs?: number }} input
 * @returns {Promise<PrMergeResult>}
 */
export async function mergePullRequest(input) {
  const doFetch = input.fetch ?? ((url, init) => fetch(url, init));
  let response;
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
  const body = await response.json().catch(() => null);
  const httpStatus = response.status;
  if (response.ok) {
    const sha = body && typeof body === "object" ? (/** @type {{ sha?: unknown, merged?: unknown }} */ (body)).sha : null;
    const merged = body && typeof body === "object" ? (/** @type {{ merged?: unknown }} */ (body)).merged : null;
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
