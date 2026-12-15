// Watch plan check deciders (ADR 0037 / MON-1785, MON-1786): `pr_merge`
// merges the pull request with a merge commit pinned to the head SHA an
// earlier check verified. Writes only with a company token that can write
// (never the instance-wide server token, same rule as `mergeOnGreen`, ADR
// 0032). `workflow_on_sha` finds the run of a named workflow whose head is
// the merge SHA, following a concurrency-cancelled run to its successor.
// `npm_version` waits for a package's dist-tag to point at a version whose
// release git tag contains the merge SHA.
import { describe, expect, it } from "vitest";
import type { PrCiFetch } from "../pr-ci-monitor/github.js";
import type { PrCiCredential } from "../pr-ci-monitor/decide.js";
import type { GitHubWorkflowRunFixture } from "../probe-monitors/github-workflow.js";
import type { NpmFetch } from "./npm-registry.js";
import { createPrMergeCheckDecider, createWorkflowOnShaCheckDecider, createNpmVersionCheckDecider, createHttpContentMatchCheckDecider, createExternalServiceCheckDecider } from "./check-deciders.js";
import type { WatchPlanCheckDeciderInput } from "./check-deciders.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const MERGE_SHA = "fedcba9876543210fedcba9876543210fedcba98";
const PR_URL = "https://github.com/microvac-ai/microvac/pull/120";
const NOW = new Date("2026-12-15T12:00:00.000Z");

function minutes(n: number): number {
  return n * 60_000;
}

function input(overrides: Partial<WatchPlanCheckDeciderInput> = {}): WatchPlanCheckDeciderInput {
  return {
    companyId: "co-1",
    issueId: "issue-1",
    params: { prUrl: PR_URL },
    outputs: { headSha: SHA },
    nextAttemptCount: 1,
    now: NOW,
    manual: false,
    firstAttemptAt: null,
    ...overrides,
  };
}

function fakeGitHub(routes: Record<string, { status?: number; body?: unknown }>): PrCiFetch {
  return async (url) => {
    const key = Object.keys(routes).find((suffix) => url.includes(suffix));
    const route = key ? routes[key]! : { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(route.body ?? {}), { status: route.status ?? 200 });
  };
}

describe("createPrMergeCheckDecider", () => {
  it("fails without attempting a merge when no company write credential is available", async () => {
    const decider = createPrMergeCheckDecider({ resolveCredential: async () => null, fetch: fakeGitHub({}) });
    const decision = await decider(input());
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/GitHub token/);
  });

  it("refuses to merge with the instance-wide server token (ADR 0032)", async () => {
    const credential: PrCiCredential = { token: "server-token", source: "server_env" };
    const decider = createPrMergeCheckDecider({ resolveCredential: async () => credential, fetch: fakeGitHub({}) });
    const decision = await decider(input());
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/instance-wide token/);
  });

  it("fails when no earlier check verified a head SHA", async () => {
    const credential: PrCiCredential = { token: "tok", source: "company_secret" };
    const decider = createPrMergeCheckDecider({ resolveCredential: async () => credential, fetch: fakeGitHub({}) });
    const decision = await decider(input({ outputs: {} }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/verified head SHA/);
  });

  it("passes without merging when the pull request is already merged, and outputs the merge SHA", async () => {
    const credential: PrCiCredential = { token: "tok", source: "managed_connection" };
    const calls: string[] = [];
    const fetch: PrCiFetch = async (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
      return Response.json({ state: "closed", merged: true, merge_commit_sha: MERGE_SHA, head: { sha: SHA } });
    };
    const decider = createPrMergeCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input());
    expect(decision).toEqual({ outcome: "passed", outputs: { mergeSha: MERGE_SHA }, note: expect.stringContaining(PR_URL) });
    expect(calls).toEqual(["GET /repos/microvac-ai/microvac/pulls/120"]);
  });

  it("fails when the pull request is closed without a merge", async () => {
    const credential: PrCiCredential = { token: "tok", source: "company_secret" };
    const fetch = fakeGitHub({ "/pulls/120": { body: { state: "closed", merged: false, head: { sha: SHA } } } });
    const decider = createPrMergeCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input());
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/closed without a merge/);
  });

  it("merges an open pull request with a merge commit pinned to the verified head SHA", async () => {
    const credential: PrCiCredential = { token: "tok", source: "company_secret" };
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const fetch: PrCiFetch = async (url, init) => {
      const path = new URL(url).pathname;
      calls.push({ method: init?.method ?? "GET", path, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (init?.method === "PUT") return Response.json({ sha: MERGE_SHA, merged: true });
      return Response.json({ state: "open", merged: false, head: { sha: SHA } });
    };
    const decider = createPrMergeCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input());
    expect(decision).toEqual({ outcome: "passed", outputs: { mergeSha: MERGE_SHA }, note: expect.stringContaining(MERGE_SHA) });
    expect(calls).toEqual([
      { method: "GET", path: "/repos/microvac-ai/microvac/pulls/120", body: null },
      { method: "PUT", path: "/repos/microvac-ai/microvac/pulls/120/merge", body: { merge_method: "merge", sha: SHA } },
    ]);
  });

  it("fails with GitHub's reason when branch protection or a conflict refuses the merge", async () => {
    const credential: PrCiCredential = { token: "tok", source: "company_secret" };
    const fetch: PrCiFetch = async (url, init) => {
      if (init?.method === "PUT") return Response.json({ message: "At least 1 approving review is required" }, { status: 405 });
      return Response.json({ state: "open", merged: false, head: { sha: SHA } });
    };
    const decider = createPrMergeCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input());
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") {
      expect(decision.reason).toMatch(/branch protection/);
      expect(decision.reason).toContain("At least 1 approving review is required");
    }
  });

  it("never squashes or rebases: the merge call always pins merge_method to merge", async () => {
    const credential: PrCiCredential = { token: "tok", source: "company_secret" };
    let mergeBody: unknown = null;
    const fetch: PrCiFetch = async (url, init) => {
      if (init?.method === "PUT") { mergeBody = JSON.parse(String(init.body)); return Response.json({ sha: MERGE_SHA, merged: true }); }
      return Response.json({ state: "open", merged: false, head: { sha: SHA } });
    };
    const decider = createPrMergeCheckDecider({ resolveCredential: async () => credential, fetch });
    await decider(input());
    expect(mergeBody).toMatchObject({ merge_method: "merge" });
  });
});

function workflowRun(overrides: Partial<GitHubWorkflowRunFixture> & { id: number }): GitHubWorkflowRunFixture {
  return {
    name: "quality-release",
    status: "completed",
    conclusion: "success",
    head_sha: MERGE_SHA,
    head_branch: "rc",
    html_url: `https://github.com/microvac-ai/microvac/actions/runs/${overrides.id}`,
    ...overrides,
  };
}

/** Routes `/actions/runs` (by head_sha or by branch) and `/compare/{base}...{head}`. */
function fakeWorkflowGitHub(routes: {
  byHeadSha: GitHubWorkflowRunFixture[];
  byBranch?: GitHubWorkflowRunFixture[];
  compare?: Record<string, string>;
}): PrCiFetch {
  return async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/actions/runs")) {
      const runs = parsed.searchParams.has("head_sha") ? routes.byHeadSha : (routes.byBranch ?? routes.byHeadSha);
      return Response.json({ workflow_runs: runs });
    }
    const compareMatch = parsed.pathname.match(/\/compare\/(.+)$/);
    if (compareMatch) {
      const status = routes.compare?.[decodeURIComponent(compareMatch[1]!)] ?? "diverged";
      return Response.json({ status });
    }
    return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
  };
}

describe("createWorkflowOnShaCheckDecider", () => {
  const params = { prUrl: PR_URL, workflowName: "quality-release", branch: "rc" };
  const credential: PrCiCredential = { token: "tok", source: "company_secret" };

  it("fails without looking at GitHub when no credential is available", async () => {
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => null, fetch: fakeWorkflowGitHub({ byHeadSha: [] }) });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA } }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/GitHub token/);
  });

  it("fails when no earlier check verified a merge SHA", async () => {
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => credential, fetch: fakeWorkflowGitHub({ byHeadSha: [] }) });
    const decision = await decider(input({ params, outputs: {} }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/verified merge SHA/);
  });

  it("passes and outputs the run URL when the run for the merge SHA already succeeded", async () => {
    const fetch = fakeWorkflowGitHub({ byHeadSha: [workflowRun({ id: 42 })] });
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA } }));
    expect(decision).toEqual({
      outcome: "passed",
      outputs: { workflowRunUrl: "https://github.com/microvac-ai/microvac/actions/runs/42" },
      note: expect.stringContaining("passed"),
    });
  });

  it("fails when the run for the merge SHA completed with a non-success conclusion", async () => {
    const fetch = fakeWorkflowGitHub({ byHeadSha: [workflowRun({ id: 42, conclusion: "failure" })] });
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA } }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/"failure"/);
  });

  it("reschedules while no run has appeared yet, before the 15-minute appear timeout", async () => {
    const fetch = fakeWorkflowGitHub({ byHeadSha: [] });
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(5)) }));
    expect(decision).toMatchObject({ outcome: "pending" });
    if (decision.outcome === "pending") expect(decision.nextCheckAt.getTime()).toBe(NOW.getTime() + minutes(7));
  });

  it("fails once the 15-minute appear timeout has elapsed with no run found", async () => {
    const fetch = fakeWorkflowGitHub({ byHeadSha: [] });
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(16)) }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/No "quality-release" run appeared/);
  });

  it("reschedules while the run is still running, before the 1-hour complete timeout", async () => {
    const fetch = fakeWorkflowGitHub({ byHeadSha: [workflowRun({ id: 42, status: "in_progress", conclusion: null })] });
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(10)) }));
    expect(decision).toMatchObject({ outcome: "pending" });
  });

  it("fails once the 1-hour complete timeout has elapsed while the run is still not completed", async () => {
    const fetch = fakeWorkflowGitHub({ byHeadSha: [workflowRun({ id: 42, status: "in_progress", conclusion: null })] });
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(61)) }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/did not complete within 60 minutes/);
  });

  it("follows a run cancelled by concurrency to the newer run whose head contains the merge SHA, and passes", async () => {
    const cancelled = workflowRun({ id: 100, conclusion: "cancelled" });
    const successor = workflowRun({ id: 101, head_sha: "feedfeedfeedfeedfeedfeedfeedfeedfeedfeed" });
    const fetch = fakeWorkflowGitHub({
      byHeadSha: [cancelled],
      byBranch: [cancelled, successor],
      compare: { [`${MERGE_SHA}...feedfeedfeedfeedfeedfeedfeedfeedfeedfeed`]: "ahead" },
    });
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => credential, fetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA } }));
    expect(decision).toEqual({
      outcome: "passed",
      outputs: { workflowRunUrl: "https://github.com/microvac-ai/microvac/actions/runs/101" },
      note: expect.stringContaining("cancelled by concurrency"),
    });
  });

  it("fails immediately (not a timeout) when a cancelled run has no successor containing the merge SHA", async () => {
    const cancelled = workflowRun({ id: 100, conclusion: "cancelled" });
    const fetch = fakeWorkflowGitHub({ byHeadSha: [cancelled], byBranch: [cancelled] });
    const decider = createWorkflowOnShaCheckDecider({ resolveCredential: async () => credential, fetch });
    // Barely a minute in: if this were treated as a timeout it would still be pending.
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(1)) }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/was cancelled/);
  });
});

function fakeNpmRegistry(distTags: Record<string, string>, status = 200): NpmFetch {
  return async () => new Response(JSON.stringify({ "dist-tags": distTags }), { status });
}

function unreachableNpmRegistry(): NpmFetch {
  return async () => {
    throw new Error("network down");
  };
}

/** Routes `/git/ref/tags/{tag}` and `/compare/{base}...{head}`; the tag ref points straight at a commit (lightweight tag). */
function fakeNpmGitHub(routes: { tagCommits?: Record<string, string>; compare?: Record<string, string> }): PrCiFetch {
  return async (url) => {
    const parsed = new URL(url);
    const tagMatch = parsed.pathname.match(/\/git\/ref\/tags\/(.+)$/);
    if (tagMatch) {
      const sha = routes.tagCommits?.[decodeURIComponent(tagMatch[1]!)];
      if (!sha) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      return Response.json({ object: { sha, type: "commit" } });
    }
    const compareMatch = parsed.pathname.match(/\/compare\/(.+)$/);
    if (compareMatch) {
      const status = routes.compare?.[decodeURIComponent(compareMatch[1]!)] ?? "diverged";
      return Response.json({ status });
    }
    return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
  };
}

describe("createNpmVersionCheckDecider", () => {
  const params = { prUrl: PR_URL, package: "@microvac/cli", distTag: "beta" };
  const credential: PrCiCredential = { token: "tok", source: "company_secret" };
  const TAG = "microvac-v0.2.0-rc.92";
  const TAG_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

  it("fails without looking at npm when no credential is available", async () => {
    const decider = createNpmVersionCheckDecider({ resolveCredential: async () => null, fetch: fakeNpmGitHub({}), npmFetch: fakeNpmRegistry({}) });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA } }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/GitHub token/);
  });

  it("fails when no earlier check verified a merge SHA", async () => {
    const decider = createNpmVersionCheckDecider({ resolveCredential: async () => credential, fetch: fakeNpmGitHub({}), npmFetch: fakeNpmRegistry({}) });
    const decision = await decider(input({ params, outputs: {} }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/verified merge SHA/);
  });

  it("passes when the dist-tag's version tag commit contains the merge SHA", async () => {
    const fetch = fakeNpmGitHub({ tagCommits: { [TAG]: TAG_SHA }, compare: { [`${MERGE_SHA}...${TAG_SHA}`]: "identical" } });
    const npmFetch = fakeNpmRegistry({ beta: "0.2.0-rc.92" });
    const decider = createNpmVersionCheckDecider({ resolveCredential: async () => credential, fetch, npmFetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA } }));
    expect(decision).toEqual({
      outcome: "passed",
      outputs: { version: "0.2.0-rc.92", tag: TAG },
      note: expect.stringContaining("0.2.0-rc.92"),
    });
  });

  it("reschedules while the dist-tag's commit does not contain the merge SHA yet, before the 30-minute timeout", async () => {
    const fetch = fakeNpmGitHub({ tagCommits: { [TAG]: TAG_SHA }, compare: { [`${MERGE_SHA}...${TAG_SHA}`]: "diverged" } });
    const npmFetch = fakeNpmRegistry({ beta: "0.2.0-rc.92" });
    const decider = createNpmVersionCheckDecider({ resolveCredential: async () => credential, fetch, npmFetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(10)) }));
    expect(decision).toMatchObject({ outcome: "pending" });
  });

  it("fails with an explicit, dual-cause reason once the 30-minute timeout elapses without the merge appearing in the dist-tag", async () => {
    const fetch = fakeNpmGitHub({ tagCommits: { [TAG]: TAG_SHA }, compare: { [`${MERGE_SHA}...${TAG_SHA}`]: "diverged" } });
    const npmFetch = fakeNpmRegistry({ beta: "0.2.0-rc.92" });
    const decider = createNpmVersionCheckDecider({ resolveCredential: async () => credential, fetch, npmFetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(31)) }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") {
      expect(decision.reason).toMatch(/npm registry has not caught up/);
      expect(decision.reason).toMatch(/refactor\/chore/);
    }
  });

  it("reschedules while the npm registry is unreachable, before the timeout", async () => {
    const decider = createNpmVersionCheckDecider({ resolveCredential: async () => credential, fetch: fakeNpmGitHub({}), npmFetch: unreachableNpmRegistry() });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(5)) }));
    expect(decision).toMatchObject({ outcome: "pending" });
  });

  it("fails once the timeout elapses while the npm registry stays unreachable", async () => {
    const decider = createNpmVersionCheckDecider({ resolveCredential: async () => credential, fetch: fakeNpmGitHub({}), npmFetch: unreachableNpmRegistry() });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(31)) }));
    expect(decision).toMatchObject({ outcome: "failed" });
  });

  it("fails immediately when the dist-tag itself does not exist on npm (not a registry-lag case)", async () => {
    const decider = createNpmVersionCheckDecider({
      resolveCredential: async () => credential, fetch: fakeNpmGitHub({}), npmFetch: fakeNpmRegistry({ latest: "0.1.1" }),
    });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA } }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/dist-tag/);
  });

  it("reschedules when the git tag is not visible on GitHub yet, before the timeout", async () => {
    const npmFetch = fakeNpmRegistry({ beta: "0.2.0-rc.92" });
    const decider = createNpmVersionCheckDecider({ resolveCredential: async () => credential, fetch: fakeNpmGitHub({}), npmFetch });
    const decision = await decider(input({ params, outputs: { mergeSha: MERGE_SHA }, firstAttemptAt: NOW, now: new Date(NOW.getTime() + minutes(5)) }));
    expect(decision).toMatchObject({ outcome: "pending" });
    if (decision.outcome === "pending") expect(decision.note).toMatch(/not visible on GitHub yet/);
  });
});

describe("createHttpContentMatchCheckDecider", () => {
  const httpParams = { url: "https://example.test/status", match: { type: "literal" as const, pattern: "ready" } };

  it("passes once the body matches", async () => {
    const httpProbe = async () => ({ ok: true as const, status: 200, finalUrl: httpParams.url, headers: {}, body: "service ready", truncated: false });
    const decider = createHttpContentMatchCheckDecider({ httpProbe });
    const decision = await decider(input({ params: httpParams }));
    expect(decision).toMatchObject({ outcome: "passed" });
  });

  it("reschedules while the body does not match yet, within the attempt budget", async () => {
    const httpProbe = async () => ({ ok: true as const, status: 200, finalUrl: httpParams.url, headers: {}, body: "service starting", truncated: false });
    const decider = createHttpContentMatchCheckDecider({ httpProbe });
    const decision = await decider(input({ params: httpParams, nextAttemptCount: 1 }));
    expect(decision).toMatchObject({ outcome: "pending" });
  });

  it("fails once the attempt budget is spent without a match", async () => {
    const httpProbe = async () => ({ ok: true as const, status: 200, finalUrl: httpParams.url, headers: {}, body: "service starting", truncated: false });
    const decider = createHttpContentMatchCheckDecider({ httpProbe });
    const decision = await decider(input({ params: { ...httpParams, maxAttempts: 1 }, nextAttemptCount: 1 }));
    expect(decision).toMatchObject({ outcome: "failed" });
  });

  it("fails immediately on an invalid URL, without calling the probe", async () => {
    const httpProbe = async () => { throw new Error("must not be called"); };
    const decider = createHttpContentMatchCheckDecider({ httpProbe });
    const decision = await decider(input({ params: { url: "ftp://example.test", match: httpParams.match } }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/valid http\(s\) URL/);
  });

  it("fails immediately when the server refuses the address (SSRF guard)", async () => {
    const httpProbe = async () => ({ ok: false as const, reason: "blocked_address" as const });
    const decider = createHttpContentMatchCheckDecider({ httpProbe });
    const decision = await decider(input({ params: httpParams }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/did not check/);
  });
});

describe("createExternalServiceCheckDecider", () => {
  it("fails on an automatic tick, naming the service and its notes", async () => {
    const decider = createExternalServiceCheckDecider();
    const decision = await decider(input({ params: { serviceName: "Vendor dashboard", notes: "check the migration banner" } }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") {
      expect(decision.reason).toMatch(/Vendor dashboard/);
      expect(decision.reason).toMatch(/migration banner/);
    }
  });

  it("passes on a manual recheck", async () => {
    const decider = createExternalServiceCheckDecider();
    const decision = await decider(input({ params: { serviceName: "Vendor dashboard" }, manual: true }));
    expect(decision).toMatchObject({ outcome: "passed" });
  });

  it("fails without a serviceName, manual or not", async () => {
    const decider = createExternalServiceCheckDecider();
    const decision = await decider(input({ params: {}, manual: true }));
    expect(decision).toMatchObject({ outcome: "failed" });
    if (decision.outcome === "failed") expect(decision.reason).toMatch(/serviceName/);
  });
});
