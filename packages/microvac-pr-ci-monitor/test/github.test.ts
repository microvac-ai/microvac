import { describe, expect, it } from "vitest";
import {
  classifyPullRequestCi,
  fetchPullRequestCi,
  fetchPullRequestSnapshot,
  mergePullRequest,
  type GitHubCheckRunFixture,
  type GitHubCommitStatusFixture,
  type GitHubPullRequestFixture,
  type PrCiFetch,
} from "../src/github.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const openPr: GitHubPullRequestFixture = { state: "open", merged: false, head: { sha: SHA }, base: { repo: { private: false } } };
const run = (id: number, name: string, status: string, conclusion: string | null = null): GitHubCheckRunFixture =>
  ({ id, name, status, conclusion });
const status = (context: string, state: string): GitHubCommitStatusFixture => ({ context, state });

describe("classifyPullRequestCi", () => {
  it("passes when every check run and status succeeded (skipped and neutral count as pass)", () => {
    const result = classifyPullRequestCi({
      pullRequest: openPr,
      checkRuns: [run(1, "typecheck", "completed", "success"), run(2, "e2e", "completed", "skipped"), run(3, "lint", "completed", "neutral")],
      statuses: [status("vercel", "success")],
    });
    expect(result).toMatchObject({ status: "passed", headSha: SHA, failingChecks: [], pendingChecks: [], passedCount: 4, totalChecks: 4 });
  });

  it("fails with the failing check names once every check is complete", () => {
    const result = classifyPullRequestCi({
      pullRequest: openPr,
      checkRuns: [run(1, "test", "completed", "failure"), run(2, "build", "completed", "success"), run(3, "deploy", "completed", "timed_out")],
      statuses: [status("ci/legacy", "error")],
    });
    expect(result.status).toBe("failed");
    expect(result.failingChecks).toEqual(["ci/legacy", "deploy", "test"]);
  });

  it("stays pending while a check runs, even when another check already failed", () => {
    const result = classifyPullRequestCi({
      pullRequest: openPr,
      checkRuns: [run(1, "test", "completed", "failure"), run(2, "build", "in_progress")],
      statuses: [status("vercel", "pending")],
    });
    expect(result.status).toBe("pending");
    expect(result.pendingChecks).toEqual(["build", "vercel"]);
    expect(result.failingChecks).toEqual(["test"]);
  });

  it("is pending when the head commit has no checks yet", () => {
    expect(classifyPullRequestCi({ pullRequest: openPr, checkRuns: [], statuses: [] }).status).toBe("pending");
  });

  it("uses the newest run of a re-run check", () => {
    const result = classifyPullRequestCi({
      pullRequest: openPr,
      checkRuns: [run(10, "test", "completed", "failure"), run(11, "test", "completed", "success")],
      statuses: [],
    });
    expect(result).toMatchObject({ status: "passed", failingChecks: [], totalChecks: 1 });
  });

  it("uses the newest commit status of a context (GitHub lists newest first)", () => {
    const result = classifyPullRequestCi({ pullRequest: openPr, checkRuns: [], statuses: [status("ci", "success"), status("ci", "failure")] });
    expect(result.status).toBe("passed");
  });

  it("reports merged and closed pull requests before the checks", () => {
    const checkRuns = [run(1, "test", "in_progress")];
    expect(classifyPullRequestCi({ pullRequest: { ...openPr, state: "closed", merged: true }, checkRuns, statuses: [] }).status).toBe("merged");
    expect(classifyPullRequestCi({ pullRequest: { ...openPr, state: "closed", merged: false }, checkRuns, statuses: [] }).status).toBe("closed");
  });
});

function fakeGitHub(routes: Record<string, { status?: number; body?: unknown; headers?: Record<string, string> }>) {
  const calls: Array<{ url: string; authorization: string | null }> = [];
  const fetch: PrCiFetch = async (url, init) => {
    const headers = new Headers(init.headers);
    calls.push({ url, authorization: headers.get("authorization") });
    const key = Object.keys(routes).find((suffix) => url.includes(suffix));
    const route = key ? routes[key]! : { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(route.body ?? {}), { status: route.status ?? 200, headers: route.headers });
  };
  return { fetch, calls };
}

describe("fetchPullRequestCi", () => {
  const ref = { owner: "microvac-ai", repo: "microvac", number: 120 };

  it("reads the PR, its head check runs and commit status, and sends the token as a bearer header", async () => {
    const github = fakeGitHub({
      "/pulls/120": { body: openPr },
      [`/commits/${SHA}/check-runs`]: { body: { total_count: 2, check_runs: [run(1, "test", "completed", "success"), run(2, "lint", "completed", "failure")] } },
      [`/commits/${SHA}/status`]: { body: { state: "success", statuses: [] } },
    });
    const result = await fetchPullRequestCi({ ref, token: "test-token", fetch: github.fetch });
    expect(result).toMatchObject({ ok: true, status: "failed", failingChecks: ["lint"], isPrivate: false });
    expect(github.calls.map((call) => new URL(call.url).pathname)).toEqual([
      "/repos/microvac-ai/microvac/pulls/120",
      `/repos/microvac-ai/microvac/commits/${SHA}/check-runs`,
      `/repos/microvac-ai/microvac/commits/${SHA}/status`,
    ]);
    expect(github.calls.every((call) => call.authorization === "Bearer test-token")).toBe(true);
  });

  it("maps GitHub failures to reasons without throwing", async () => {
    expect(await fetchPullRequestCi({ ref, token: "t", fetch: fakeGitHub({}).fetch })).toEqual({ ok: false, reason: "github_not_found", httpStatus: 404 });
    expect(await fetchPullRequestCi({ ref, token: "t", fetch: fakeGitHub({ "/pulls/120": { status: 401 } }).fetch }))
      .toEqual({ ok: false, reason: "github_unauthorized", httpStatus: 401 });
    expect(await fetchPullRequestCi({ ref, token: "t", fetch: fakeGitHub({ "/pulls/120": { status: 403, headers: { "x-ratelimit-remaining": "0" } } }).fetch }))
      .toEqual({ ok: false, reason: "github_rate_limited", httpStatus: 403 });
    expect(await fetchPullRequestCi({ ref, token: "t", fetch: async () => { throw new Error("ECONNRESET"); } }))
      .toEqual({ ok: false, reason: "github_unreachable" });
  });
});

describe("mergePullRequest (MON-1665)", () => {
  const ref = { owner: "microvac-ai", repo: "microvac", number: 120 };
  function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetch: PrCiFetch = async (url, init) => {
      calls.push({ url, init });
      return Response.json(body, { status, headers });
    };
    return { fetch, calls };
  }

  it("asks GitHub for a merge commit pinned to the head SHA and returns the merge commit", async () => {
    const gh = answer(200, { sha: "fedcba9876543210fedcba9876543210fedcba98", merged: true, message: "Pull Request successfully merged" });
    const result = await mergePullRequest({ ref, token: "tok", sha: SHA, fetch: gh.fetch });
    expect(result).toEqual({ ok: true, sha: "fedcba9876543210fedcba9876543210fedcba98" });
    expect(gh.calls).toHaveLength(1);
    expect(gh.calls[0]!.url).toBe("https://api.github.com/repos/microvac-ai/microvac/pulls/120/merge");
    expect(gh.calls[0]!.init.method).toBe("PUT");
    expect(JSON.parse(String(gh.calls[0]!.init.body))).toEqual({ merge_method: "merge", sha: SHA });
    expect(new Headers(gh.calls[0]!.init.headers).get("authorization")).toBe("Bearer tok");
  });

  it("maps GitHub refusals to a reason and keeps GitHub's message, never the token", async () => {
    const cases: Array<[number, string, Record<string, string>?]> = [
      [405, "not_mergeable"], [422, "not_mergeable"], [409, "head_changed"], [404, "github_not_found"],
      [403, "merge_forbidden"], [401, "merge_forbidden"], [403, "github_rate_limited", { "x-ratelimit-remaining": "0" }],
      [429, "github_rate_limited"], [500, "github_error"],
    ];
    for (const [status, reason, headers] of cases) {
      const result = await mergePullRequest({ ref, token: "secret-token", sha: SHA, fetch: answer(status, { message: "Nope." }, headers).fetch });
      expect(result).toEqual({ ok: false, reason, httpStatus: status, message: "Nope." });
      expect(JSON.stringify(result)).not.toContain("secret-token");
    }
  });

  it("reports an unreachable GitHub and a merge response without a commit", async () => {
    const offline: PrCiFetch = async () => { throw new Error("connect ECONNREFUSED"); };
    expect(await mergePullRequest({ ref, token: "t", sha: SHA, fetch: offline })).toEqual({ ok: false, reason: "github_unreachable", message: null });
    expect(await mergePullRequest({ ref, token: "t", sha: SHA, fetch: answer(200, { merged: false, message: "odd" }).fetch }))
      .toEqual({ ok: false, reason: "github_error", httpStatus: 200, message: "odd" });
  });
});

describe("fetchPullRequestSnapshot (MON-1785)", () => {
  const ref = { owner: "microvac-ai", repo: "microvac", number: 120 };

  it("reads only the pull request, not its check runs or status", async () => {
    const github = fakeGitHub({ "/pulls/120": { body: { ...openPr, mergeable: true, mergeable_state: "clean" } } });
    const result = await fetchPullRequestSnapshot({ ref, token: "test-token", fetch: github.fetch });
    expect(result).toEqual({
      ok: true,
      snapshot: { headSha: SHA, state: "open", merged: false, mergeCommitSha: null, mergeable: true, mergeableState: "clean", draft: false },
    });
    expect(github.calls).toHaveLength(1);
    expect(new URL(github.calls[0]!.url).pathname).toBe("/repos/microvac-ai/microvac/pulls/120");
  });

  it("reports an already-merged pull request with its merge commit", async () => {
    const github = fakeGitHub({
      "/pulls/120": { body: { ...openPr, state: "closed", merged: true, merge_commit_sha: "fedcba9876543210fedcba9876543210fedcba98" } },
    });
    const result = await fetchPullRequestSnapshot({ ref, token: "t", fetch: github.fetch });
    expect(result).toMatchObject({ ok: true, snapshot: { merged: true, mergeCommitSha: "fedcba9876543210fedcba9876543210fedcba98" } });
  });

  it("reports a pull request closed without a merge", async () => {
    const github = fakeGitHub({ "/pulls/120": { body: { ...openPr, state: "closed", merged: false } } });
    const result = await fetchPullRequestSnapshot({ ref, token: "t", fetch: github.fetch });
    expect(result).toMatchObject({ ok: true, snapshot: { state: "closed", merged: false } });
  });

  it("maps GitHub failures to reasons without throwing", async () => {
    expect(await fetchPullRequestSnapshot({ ref, token: "t", fetch: fakeGitHub({}).fetch })).toEqual({ ok: false, reason: "github_not_found", httpStatus: 404 });
    expect(await fetchPullRequestSnapshot({ ref, token: "t", fetch: async () => { throw new Error("ECONNRESET"); } }))
      .toEqual({ ok: false, reason: "github_unreachable" });
  });
});

describe("classifyPullRequestCi mergeability (MON-1665)", () => {
  it("reports GitHub's mergeable fields and the draft flag", () => {
    const result = classifyPullRequestCi({
      pullRequest: { ...openPr, mergeable: false, mergeable_state: "dirty", draft: true },
      checkRuns: [run(1, "test", "completed", "success")],
      statuses: [],
    });
    expect(result).toMatchObject({ status: "passed", mergeable: false, mergeableState: "dirty", draft: true });
    const unknown = classifyPullRequestCi({ pullRequest: openPr, checkRuns: [], statuses: [] });
    expect(unknown).toMatchObject({ mergeable: null, mergeableState: null, draft: false });
  });
});
