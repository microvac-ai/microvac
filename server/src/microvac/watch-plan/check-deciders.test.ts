// Watch plan check deciders (ADR 0037 / MON-1785): `pr_merge` merges the pull
// request with a merge commit pinned to the head SHA an earlier check
// verified. Writes only with a company token that can write (never the
// instance-wide server token, same rule as `mergeOnGreen`, ADR 0032).
import { describe, expect, it } from "vitest";
import type { PrCiFetch } from "../pr-ci-monitor/github.js";
import type { PrCiCredential } from "../pr-ci-monitor/decide.js";
import { createPrMergeCheckDecider } from "./check-deciders.js";
import type { WatchPlanCheckDeciderInput } from "./check-deciders.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const MERGE_SHA = "fedcba9876543210fedcba9876543210fedcba98";
const PR_URL = "https://github.com/microvac-ai/microvac/pull/120";

function input(overrides: Partial<WatchPlanCheckDeciderInput> = {}): WatchPlanCheckDeciderInput {
  return {
    companyId: "co-1",
    issueId: "issue-1",
    params: { prUrl: PR_URL },
    outputs: { headSha: SHA },
    nextAttemptCount: 1,
    now: new Date("2026-12-15T12:00:00.000Z"),
    manual: false,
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
