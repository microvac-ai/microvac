import { describe, expect, it } from "vitest";
import { decidePrCiMonitor, type PrCiCredential } from "./decide.js";
import { isDisplayablePrCiMonitorExternalRef, normalizePrCiMonitorExternalRef } from "./policy.js";
import type { PrCiFetch } from "./github.js";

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

  it("wakes on the last attempt while CI is still pending", async () => {
    const decision = await decide({ nextAttemptCount: 6 });
    expect(decision).toMatchObject({ action: "wake", context: { status: "pending", reason: "attempts_exhausted", attempt: 6, maxAttempts: 6 } });
    expect(decision.context.summary).toContain("CI is still pending after 6 of 6 checks");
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
    expect(normalizePrCiMonitorExternalRef("github_pr_checks", `${PR_URL}/checks`)).toBe(PR_URL);
    expect(normalizePrCiMonitorExternalRef("external_service", "https://example.test?token=x")).toBeUndefined();
    expect(() => normalizePrCiMonitorExternalRef("github_pr_checks", "https://example.test/pull/1")).toThrow(/github_pr_checks/);
    expect(() => normalizePrCiMonitorExternalRef("github_pr_checks", null)).toThrow();
  });

  it("only shows canonical PR URLs unredacted", () => {
    expect(isDisplayablePrCiMonitorExternalRef(PR_URL)).toBe(true);
    expect(isDisplayablePrCiMonitorExternalRef(`${PR_URL}?token=x`)).toBe(false);
    expect(isDisplayablePrCiMonitorExternalRef("run-id-123")).toBe(false);
  });
});
