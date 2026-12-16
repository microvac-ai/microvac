// Watch plan paused-plan poller (ADR 0037 / MON-1785, MON-1787).
import { describe, expect, it } from "vitest";
import type { PrCiFetch } from "../pr-ci-monitor/github.js";
import type { PrCiCredential } from "../pr-ci-monitor/decide.js";
import { createPausedPlanHeadPoller } from "./paused-plan-poll.js";

const PR_URL = "https://github.com/microvac-ai/microvac/pull/355";
const credential: PrCiCredential = { token: "tok", source: "company_secret" };

function input(overrides: Partial<Parameters<ReturnType<typeof createPausedPlanHeadPoller>>[0]> = {}) {
  return { companyId: "co-1", issueId: "issue-1", planId: "plan-1", prUrl: PR_URL, ...overrides };
}

describe("createPausedPlanHeadPoller", () => {
  it("is unavailable without a valid pull request URL", async () => {
    const poller = createPausedPlanHeadPoller({ resolveCredential: async () => credential });
    expect(await poller(input({ prUrl: "not a url" }))).toEqual({ kind: "unavailable" });
  });

  it("is unavailable without a credential", async () => {
    const poller = createPausedPlanHeadPoller({ resolveCredential: async () => null });
    expect(await poller(input())).toEqual({ kind: "unavailable" });
  });

  it("is unavailable when GitHub cannot be read", async () => {
    const fetch: PrCiFetch = async () => new Response(JSON.stringify({ message: "boom" }), { status: 500 });
    const poller = createPausedPlanHeadPoller({ resolveCredential: async () => credential, fetch });
    expect(await poller(input())).toEqual({ kind: "unavailable" });
  });

  it("reports the current head when the pull request is still open", async () => {
    const fetch: PrCiFetch = async () => Response.json({ state: "open", merged: false, head: { sha: "abc1234" } });
    const poller = createPausedPlanHeadPoller({ resolveCredential: async () => credential, fetch });
    expect(await poller(input())).toEqual({ kind: "head", headSha: "abc1234" });
  });

  it("reports an external close when the pull request was merged outside the watch plan", async () => {
    const fetch: PrCiFetch = async () => Response.json({ state: "closed", merged: true, merge_commit_sha: "deadbee", head: { sha: "abc1234" } });
    const poller = createPausedPlanHeadPoller({ resolveCredential: async () => credential, fetch });
    const result = await poller(input());
    expect(result).toMatchObject({ kind: "closed_externally" });
    if (result.kind === "closed_externally") expect(result.reason).toMatch(/merged outside the watch plan/);
  });

  it("reports an external close when the pull request was closed without a merge", async () => {
    const fetch: PrCiFetch = async () => Response.json({ state: "closed", merged: false, head: { sha: "abc1234" } });
    const poller = createPausedPlanHeadPoller({ resolveCredential: async () => credential, fetch });
    const result = await poller(input());
    expect(result).toMatchObject({ kind: "closed_externally" });
    if (result.kind === "closed_externally") expect(result.reason).toMatch(/closed without a merge/);
  });
});
