import { describe, expect, it, vi } from "vitest";
import { GITHUB_PR_CHECKS_MONITOR_KIND } from "@paperclipai/shared";
import { createPrCiMonitorHook } from "../src/index.js";

const NOW = new Date("2026-01-01T00:00:00.000Z");
const CLAIMED = { id: "issue-1", companyId: "co", executionPolicy: null };

function fakePort(overrides: Partial<ReturnType<typeof basePort>> = {}) {
  return { ...basePort(), ...overrides };
}

function basePort() {
  return {
    credentialSources: vi.fn(() => ({
      managed: async () => ({ configured: false }),
      legacy: async () => ({ token: "legacy", source: "company_secret" as const }),
      issue: async () => null,
    })),
    reschedule: vi.fn(async () => true),
    recordResultComment: vi.fn(async () => "comment-1"),
    closeMergedTask: vi.fn(async () => ({ closed: true } as const)),
  };
}

function githubFetch(status: "open" | "closed", checks: Array<{ status: string; conclusion?: string | null }>) {
  return vi.fn(async (url: string) => {
    if (url.includes("/pulls/")) {
      return Response.json({ state: status, merged: false, head: { sha: "a".repeat(40) }, base: { repo: { private: true } } });
    }
    if (url.includes("/check-runs")) {
      return Response.json({ total_count: checks.length, check_runs: checks.map((c, i) => ({ id: i, name: `check-${i}`, ...c })) });
    }
    return Response.json({ statuses: [] });
  });
}

describe("createPrCiMonitorHook (plugin orchestration, no database)", () => {
  it("ignores a non-PR-CI monitor", async () => {
    const port = fakePort();
    const hook = createPrCiMonitorHook(port);
    expect(hook.isPrCiMonitor({ kind: "http_content_match" })).toBe(false);
    const result = await hook.evaluate(CLAIMED, {
      monitor: { kind: "http_content_match" }, nextAttemptCount: 1, scheduledAtIso: NOW.toISOString(),
      now: NOW, activitySource: "scheduled", claimCondition: undefined,
    });
    expect(result).toBeNull();
    expect(port.reschedule).not.toHaveBeenCalled();
  });

  it("reschedules a pending PR with the injected port and fetch", async () => {
    const port = fakePort();
    const fetch = githubFetch("open", [{ status: "in_progress" }]);
    const hook = createPrCiMonitorHook(port, { fetch, resolveCredential: async () => ({ token: "t", source: "company_secret" }) });
    const result = await hook.evaluate(CLAIMED, {
      monitor: { kind: GITHUB_PR_CHECKS_MONITOR_KIND, externalRef: "https://github.com/o/r/pull/1", maxAttempts: 10, timeoutAt: null },
      nextAttemptCount: 1, scheduledAtIso: NOW.toISOString(), now: NOW, activitySource: "scheduled", claimCondition: undefined,
    });
    expect(result?.outcome).toBe("rescheduled");
    expect(port.reschedule).toHaveBeenCalledTimes(1);
    expect(port.recordResultComment).not.toHaveBeenCalled();
  });

  it("wakes with the recorded comment once CI finishes", async () => {
    const port = fakePort();
    const fetch = githubFetch("open", [{ status: "completed", conclusion: "success" }]);
    const hook = createPrCiMonitorHook(port, { fetch, resolveCredential: async () => ({ token: "t", source: "company_secret" }) });
    const result = await hook.evaluate(CLAIMED, {
      monitor: { kind: GITHUB_PR_CHECKS_MONITOR_KIND, externalRef: "https://github.com/o/r/pull/1", maxAttempts: 10, timeoutAt: null },
      nextAttemptCount: 1, scheduledAtIso: NOW.toISOString(), now: NOW, activitySource: "scheduled", claimCondition: undefined,
    });
    expect(result?.outcome).toBe("wake");
    expect(port.recordResultComment).toHaveBeenCalledTimes(1);
    if (result?.outcome === "wake") expect(result.wakeContext.wakeCommentId).toBe("comment-1");
  });

  it("merges, closes the task and reports merged when closeMergedTask succeeds", async () => {
    const port = fakePort();
    const fetch = githubFetch("open", [{ status: "completed", conclusion: "success" }]);
    fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return Response.json({ sha: "b".repeat(40), merged: true }, { status: 200 });
      if (url.includes("/pulls/")) {
        return Response.json({ state: "open", merged: false, head: { sha: "a".repeat(40) }, base: { repo: { private: true } }, mergeable: true, mergeable_state: "clean" });
      }
      if (url.includes("/check-runs")) return Response.json({ total_count: 1, check_runs: [{ id: 0, name: "check", status: "completed", conclusion: "success" }] });
      return Response.json({ statuses: [] });
    });
    const hook = createPrCiMonitorHook(port, { fetch, resolveCredential: async () => ({ token: "t", source: "company_secret" }) });
    const result = await hook.evaluate(CLAIMED, {
      monitor: { kind: GITHUB_PR_CHECKS_MONITOR_KIND, externalRef: "https://github.com/o/r/pull/1", maxAttempts: 10, timeoutAt: null, mergeOnGreen: true },
      nextAttemptCount: 1, scheduledAtIso: NOW.toISOString(), now: NOW, activitySource: "scheduled", claimCondition: undefined,
    });
    expect(result?.outcome).toBe("merged");
    expect(port.closeMergedTask).toHaveBeenCalledTimes(1);
  });

  it("falls back to a wake and reports the close failure when closeMergedTask throws", async () => {
    const onCloseMergedTaskError = vi.fn();
    const port = fakePort({ closeMergedTask: vi.fn(async () => { throw new Error("db down"); }) });
    const fetch = githubFetch("open", [{ status: "completed", conclusion: "success" }]);
    fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return Response.json({ sha: "b".repeat(40), merged: true }, { status: 200 });
      if (url.includes("/pulls/")) {
        return Response.json({ state: "open", merged: false, head: { sha: "a".repeat(40) }, base: { repo: { private: true } }, mergeable: true, mergeable_state: "clean" });
      }
      if (url.includes("/check-runs")) return Response.json({ total_count: 1, check_runs: [{ id: 0, name: "check", status: "completed", conclusion: "success" }] });
      return Response.json({ statuses: [] });
    });
    const hook = createPrCiMonitorHook(port, { fetch, resolveCredential: async () => ({ token: "t", source: "company_secret" }), onCloseMergedTaskError });
    const result = await hook.evaluate(CLAIMED, {
      monitor: { kind: GITHUB_PR_CHECKS_MONITOR_KIND, externalRef: "https://github.com/o/r/pull/1", maxAttempts: 10, timeoutAt: null, mergeOnGreen: true },
      nextAttemptCount: 1, scheduledAtIso: NOW.toISOString(), now: NOW, activitySource: "scheduled", claimCondition: undefined,
    });
    expect(result?.outcome).toBe("wake");
    expect(onCloseMergedTaskError).toHaveBeenCalledTimes(1);
    if (result?.outcome === "wake") expect(result.wakeContext.prCi.summary).toContain("closing the task failed");
  });
});
