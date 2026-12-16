import { describe, expect, it } from "vitest";
import { decidePrCiMonitor, type PrCiCredential } from "../src/decide.js";
import { isDisplayablePrCiMonitorExternalRef, normalizePrCiMergeOnGreen, normalizePrCiMonitorExternalRef } from "../src/policy.js";
import type { PrCiFetch } from "../src/github.js";

const SHA = "abcdef0123456789abcdef0123456789abcdef01";
const PR_URL = "https://github.com/microvac-ai/microvac/pull/120";
const NOW = new Date("2026-12-05T12:00:00.000Z");
const companyToken: PrCiCredential = { token: "company-token", source: "company_secret" };

function github(opts: {
  pr?: Record<string, unknown>;
  runs?: Array<{ id: number; name: string; status: string; conclusion?: string | null }>;
  statuses?: Array<{ context: string; state: string }>;
  pullStatus?: number;
}): PrCiFetch {
  return async (url) => {
    if (url.includes("/pulls/")) {
      if (opts.pullStatus) return new Response("{}", { status: opts.pullStatus });
      return Response.json({ state: "open", merged: false, head: { sha: SHA }, base: { repo: { private: true } }, ...opts.pr });
    }
    if (url.includes("/check-runs")) return Response.json({ total_count: opts.runs?.length ?? 0, check_runs: opts.runs ?? [] });
    return Response.json({ statuses: opts.statuses ?? [] });
  };
}

const pending = github({ runs: [{ id: 1, name: "test", status: "in_progress" }] });

function decide(overrides: Partial<Parameters<typeof decidePrCiMonitor>[0]> = {}) {
  return decidePrCiMonitor({
    externalRef: PR_URL,
    nextAttemptCount: 1,
    maxAttempts: 6,
    timeoutAt: null,
    now: NOW,
    manual: false,
    resolveCredential: async () => companyToken,
    fetch: pending,
    ...overrides,
  });
}

describe("decidePrCiMonitor", () => {
  it("reschedules a pending PR 10 minutes later without a wake", async () => {
    const decision = await decide();
    expect(decision.action).toBe("reschedule");
    if (decision.action !== "reschedule") return;
    expect(decision.nextCheckAt.toISOString()).toBe("2026-12-05T12:10:00.000Z");
    expect(decision.context).toMatchObject({ status: "pending", pendingChecks: ["test"], attempt: 1, credentialSource: "company_secret" });
  });

  it("uses the interval stored in the ref and clamps it to timeoutAt", async () => {
    const custom = await decide({ externalRef: `${PR_URL}#every=300` });
    expect(custom.action === "reschedule" && custom.nextCheckAt.toISOString()).toBe("2026-12-05T12:05:00.000Z");
    const clamped = await decide({ timeoutAt: "2026-12-05T12:03:00.000Z" });
    expect(clamped.action === "reschedule" && clamped.nextCheckAt.toISOString()).toBe("2026-12-05T12:03:00.000Z");
  });

  it("wakes with the result when CI passed", async () => {
    const decision = await decide({ fetch: github({ runs: [{ id: 1, name: "test", status: "completed", conclusion: "success" }] }) });
    expect(decision).toMatchObject({ action: "wake", context: { status: "passed", reason: null, headSha: SHA } });
    expect(decision.context.summary).toBe(`CI passed for ${PR_URL} (head abcdef0). 1 of 1 checks passed.`);
  });

  it("wakes with the failing check names when CI failed", async () => {
    const decision = await decide({
      fetch: github({
        runs: [{ id: 1, name: "test", status: "completed", conclusion: "failure" }, { id: 2, name: "lint", status: "completed", conclusion: "success" }],
        statuses: [{ context: "e2e", state: "failure" }],
      }),
    });
    expect(decision).toMatchObject({ action: "wake", context: { status: "failed", failingChecks: ["e2e", "test"] } });
    expect(decision.context.summary).toContain("Failed checks: e2e, test.");
  });

  it("wakes when the PR is merged or closed, even with pending checks", async () => {
    const merged = await decide({ fetch: github({ pr: { state: "closed", merged: true }, runs: [{ id: 1, name: "t", status: "queued" }] }) });
    expect(merged).toMatchObject({ action: "wake", context: { status: "merged" } });
    const closed = await decide({ fetch: github({ pr: { state: "closed", merged: false } }) });
    expect(closed).toMatchObject({ action: "wake", context: { status: "closed" } });
  });

  it("extends the limits once, without a wake, when the budget is spent while checks run", async () => {
    const decision = await decide({ nextAttemptCount: 6 });
    expect(decision.action).toBe("reschedule");
    if (decision.action !== "reschedule") return;
    expect(decision.nextCheckAt.toISOString()).toBe("2026-12-05T12:10:00.000Z");
    // Default interval 10 min: the 3 h grace is 18 more checks, bounded by a timeout.
    expect(decision.extendLimits).toEqual({ maxAttempts: 24, timeoutAt: new Date("2026-12-05T15:00:00.000Z") });
    expect(decision.context).toMatchObject({ status: "pending", reason: null, pendingChecks: ["test"], attempt: 6, maxAttempts: 24 });
    expect(decision.context.summary).toContain("checks are still running");
  });

  it("does not extend twice: once a timeout bounds the wait, the budget wakes", async () => {
    const decision = await decide({ nextAttemptCount: 24, maxAttempts: 24, timeoutAt: "2026-12-05T15:00:00.000Z" });
    expect(decision).toMatchObject({ action: "wake", context: { status: "pending", reason: "attempts_exhausted", attempt: 24, maxAttempts: 24 } });
  });

  it("caps the extension at the schema ceiling of 100 attempts", async () => {
    const decision = await decide({ nextAttemptCount: 95, maxAttempts: 95 });
    expect(decision).toMatchObject({ action: "reschedule", extendLimits: { maxAttempts: 100 } });
    expect(await decide({ nextAttemptCount: 100, maxAttempts: 100 })).toMatchObject({ action: "wake", context: { reason: "attempts_exhausted" } });
  });

  it("wakes on the last attempt when the head has no checks at all", async () => {
    const decision = await decide({ nextAttemptCount: 6, fetch: github({}) });
    expect(decision).toMatchObject({ action: "wake", context: { status: "pending", reason: "attempts_exhausted", attempt: 6, maxAttempts: 6 } });
    expect(decision.context.summary).toContain("CI is still pending after 6 of 6 checks");
    expect(decision.context.summary).toContain("The head commit has no CI checks yet.");
  });

  it("wakes at timeoutAt and on a manual check while CI is still pending", async () => {
    expect(await decide({ timeoutAt: "2026-12-05T11:59:00.000Z" })).toMatchObject({ action: "wake", context: { reason: "timeout" } });
    expect(await decide({ manual: true })).toMatchObject({ action: "wake", context: { reason: "manual_check" } });
  });

  it("degrades to a blind wake that says so when no credential exists", async () => {
    let fetched = false;
    const decision = await decide({ resolveCredential: async () => null, fetch: async () => { fetched = true; return Response.json({}); } });
    expect(fetched).toBe(false);
    expect(decision).toMatchObject({ action: "wake", context: { status: "unchecked", reason: "no_credential", credentialSource: null } });
    expect(decision.context.summary).toContain("did not check CI");
  });

  it("does not use the server token for a private repository", async () => {
    const serverEnv = async (): Promise<PrCiCredential> => ({ token: "server-token", source: "server_env" });
    const privateRepo = await decide({ resolveCredential: serverEnv });
    expect(privateRepo).toMatchObject({ action: "wake", context: { status: "unchecked", reason: "company_token_required" } });
    const notFound = await decide({ resolveCredential: serverEnv, fetch: github({ pullStatus: 404 }) });
    expect(notFound).toMatchObject({ action: "wake", context: { reason: "company_token_required" } });
    const publicRepo = await decide({ resolveCredential: serverEnv, fetch: github({ pr: { base: { repo: { private: false } } } }) });
    expect(publicRepo).toMatchObject({ action: "reschedule", context: { credentialSource: "server_env" } });
  });

  it("reschedules a transient GitHub error but wakes on a refused token", async () => {
    expect((await decide({ fetch: github({ pullStatus: 502 }) })).action).toBe("reschedule");
    expect(await decide({ fetch: github({ pullStatus: 502 }), nextAttemptCount: 6 }))
      .toMatchObject({ action: "wake", context: { status: "unchecked", reason: "github_error" } });
    expect(await decide({ fetch: github({ pullStatus: 401 }) }))
      .toMatchObject({ action: "wake", context: { reason: "github_unauthorized" } });
  });

  it("never puts the token in the wake context", async () => {
    const decision = await decide({ fetch: github({ runs: [{ id: 1, name: "t", status: "completed", conclusion: "success" }] }) });
    expect(JSON.stringify(decision)).not.toContain("company-token");
  });
});

describe("PR CI monitor policy hooks", () => {
  it("canonicalizes the ref of a github_pr_checks monitor and rejects a bad one", () => {
    expect(normalizePrCiMonitorExternalRef("github_pr_checks", `${PR_URL}/checks`)).toEqual({ ok: true, value: PR_URL });
    expect(normalizePrCiMonitorExternalRef("external_service", "https://example.test?token=x")).toEqual({ ok: true, value: undefined });
    expect(normalizePrCiMonitorExternalRef("github_pr_checks", "https://example.test/pull/1")).toMatchObject({ ok: false, message: expect.stringMatching(/github_pr_checks/) });
    expect(normalizePrCiMonitorExternalRef("github_pr_checks", null)).toMatchObject({ ok: false });
  });

  it("only shows canonical PR URLs unredacted", () => {
    expect(isDisplayablePrCiMonitorExternalRef(PR_URL)).toBe(true);
    expect(isDisplayablePrCiMonitorExternalRef(`${PR_URL}?token=x`)).toBe(false);
    expect(isDisplayablePrCiMonitorExternalRef("run-id-123")).toBe(false);
  });
});

describe("decidePrCiMonitor with mergeOnGreen (MON-1665)", () => {
  const green = [{ id: 1, name: "test", status: "completed", conclusion: "success" as string | null }];
  const MERGE_SHA = "fedcba9876543210fedcba9876543210fedcba98";

  /** GitHub fake that records the merge calls and answers them with `merge`. */
  function mergingGithub(opts: { pr?: Record<string, unknown>; runs?: typeof green; merge?: { status: number; body: unknown } }) {
    const calls: Array<{ url: string; method: string; body: unknown; auth: string | null }> = [];
    const read = github({ pr: opts.pr, runs: opts.runs ?? green });
    const fetch: PrCiFetch = async (url, init) => {
      if (init?.method === "PUT") {
        calls.push({
          url, method: init.method, body: JSON.parse(String(init.body)),
          auth: new Headers(init.headers).get("authorization"),
        });
        const merge = opts.merge ?? { status: 200, body: { sha: MERGE_SHA, merged: true, message: "Pull Request successfully merged" } };
        return Response.json(merge.body, { status: merge.status });
      }
      return read(url, init);
    };
    return { fetch, calls };
  }

  it("merges with a merge commit pinned to the checked head, without a wake", async () => {
    const gh = mergingGithub({});
    const decision = await decide({ mergeOnGreen: true, fetch: gh.fetch });
    expect(gh.calls).toEqual([{
      url: "https://api.github.com/repos/microvac-ai/microvac/pulls/120/merge",
      method: "PUT",
      body: { merge_method: "merge", sha: SHA },
      auth: "Bearer company-token",
    }]);
    expect(decision).toMatchObject({
      action: "merged",
      context: { status: "merged", headSha: SHA, merge: { method: "merge", outcome: "merged", mergeSha: MERGE_SHA, reason: null } },
    });
    expect(decision.context.summary).toBe(
      `CI passed for ${PR_URL} (head abcdef0) and the server merged it with a merge commit: ${MERGE_SHA}. 1 of 1 checks passed.`,
    );
  });

  it("keeps the plain passed wake without mergeOnGreen", async () => {
    const gh = mergingGithub({});
    const decision = await decide({ fetch: gh.fetch });
    expect(gh.calls).toEqual([]);
    expect(decision).toMatchObject({ action: "wake", context: { status: "passed" } });
    expect(decision.context.merge).toBeUndefined();
  });

  it("never merges while CI is pending or failed", async () => {
    const pendingGh = mergingGithub({ runs: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] });
    expect((await decide({ mergeOnGreen: true, fetch: pendingGh.fetch })).action).toBe("reschedule");
    const failedGh = mergingGithub({ runs: [{ id: 1, name: "test", status: "completed", conclusion: "failure" }] });
    const failed = await decide({ mergeOnGreen: true, fetch: failedGh.fetch });
    expect(failed).toMatchObject({ action: "wake", context: { status: "failed" } });
    expect(failed.context.merge).toBeUndefined();
    expect([...pendingGh.calls, ...failedGh.calls]).toEqual([]);
  });

  it("wakes on a merge conflict without calling the merge endpoint", async () => {
    const gh = mergingGithub({ pr: { mergeable: false, mergeable_state: "dirty" } });
    const decision = await decide({ mergeOnGreen: true, fetch: gh.fetch });
    expect(gh.calls).toEqual([]);
    expect(decision).toMatchObject({
      action: "wake",
      context: { status: "passed", merge: { outcome: "failed", reason: "merge_conflict", mergeSha: null } },
    });
    expect(decision.context.summary).toContain("it has a merge conflict with its base branch");
  });

  it("wakes for a draft or an otherwise unmergeable PR", async () => {
    const draft = await decide({ mergeOnGreen: true, fetch: mergingGithub({ pr: { draft: true } }).fetch });
    expect(draft).toMatchObject({ action: "wake", context: { merge: { reason: "draft" } } });
    const blocked = await decide({ mergeOnGreen: true, fetch: mergingGithub({ pr: { mergeable: false, mergeable_state: "blocked" } }).fetch });
    expect(blocked).toMatchObject({ action: "wake", context: { merge: { reason: "not_mergeable" } } });
  });

  it("wakes with GitHub's reason when it refuses the merge", async () => {
    const refused = await decide({
      mergeOnGreen: true,
      fetch: mergingGithub({ merge: { status: 405, body: { message: "Required status check \"e2e\" is expected." } } }).fetch,
    });
    expect(refused).toMatchObject({
      action: "wake",
      context: { status: "passed", merge: { reason: "not_mergeable", message: "Required status check \"e2e\" is expected." } },
    });
    expect(refused.context.summary).toContain("Merge it yourself (merge commit) or fix the cause.");
    const moved = await decide({ mergeOnGreen: true, fetch: mergingGithub({ merge: { status: 409, body: { message: "Head branch was modified." } } }).fetch });
    expect(moved).toMatchObject({ action: "wake", context: { merge: { reason: "head_changed" } } });
    const forbidden = await decide({
      mergeOnGreen: true,
      fetch: mergingGithub({ merge: { status: 403, body: { message: "Resource not accessible by integration" } } }).fetch,
    });
    expect(forbidden).toMatchObject({ action: "wake", context: { merge: { reason: "merge_forbidden" } } });
  });

  it("never merges with the instance-wide token", async () => {
    const gh = mergingGithub({ pr: { base: { repo: { private: false } } } });
    const decision = await decide({
      mergeOnGreen: true, fetch: gh.fetch, resolveCredential: async () => ({ token: "server", source: "server_env" }),
    });
    expect(gh.calls).toEqual([]);
    expect(decision).toMatchObject({ action: "wake", context: { status: "passed", merge: { reason: "merge_credential_unavailable" } } });
  });

  it("still reports an already merged PR without merging", async () => {
    const gh = mergingGithub({ pr: { state: "closed", merged: true } });
    const decision = await decide({ mergeOnGreen: true, fetch: gh.fetch });
    expect(gh.calls).toEqual([]);
    expect(decision).toMatchObject({ action: "wake", context: { status: "merged" } });
  });
});

describe("normalizePrCiMergeOnGreen", () => {
  it("keeps mergeOnGreen only on a github_pr_checks monitor", () => {
    expect(normalizePrCiMergeOnGreen("github_pr_checks", true)).toEqual({ ok: true, value: true });
    expect(normalizePrCiMergeOnGreen("github_pr_checks", false)).toEqual({ ok: true, value: null });
    expect(normalizePrCiMergeOnGreen("http_content_match", null)).toEqual({ ok: true, value: null });
    expect(normalizePrCiMergeOnGreen("external_service", true)).toEqual({ ok: false, message: "monitor.mergeOnGreen only applies to kind github_pr_checks" });
    expect(normalizePrCiMergeOnGreen(null, true)).toEqual({ ok: false, message: "monitor.mergeOnGreen only applies to kind github_pr_checks" });
  });
});
