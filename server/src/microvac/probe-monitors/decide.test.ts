import { describe, expect, it } from "vitest";
import type { ProbeMonitorMatch } from "@paperclipai/shared";
import { decideProbeMonitor, type ProbeDecisionInput } from "./decide.js";
import type { HttpProbeResult } from "./http-probe.js";

const NOW = new Date("2026-12-10T12:00:00.000Z");
const URL_REF = "https://staging.example.com/api/version";
const RUN_REF = "https://github.com/microvac-ai/microvac/actions/runs/42";
const MATCH: ProbeMonitorMatch = { type: "literal", pattern: "rc.58" };

function ok(body: string, extra: Partial<Extract<HttpProbeResult, { ok: true }>> = {}): HttpProbeResult {
  return { ok: true, status: 200, finalUrl: URL_REF, headers: {}, body, truncated: false, ...extra };
}

function httpInput(result: HttpProbeResult, overrides: Partial<ProbeDecisionInput> = {}): ProbeDecisionInput {
  return {
    kind: "http_content_match", externalRef: URL_REF, match: MATCH,
    nextAttemptCount: 1, maxAttempts: null, timeoutAt: null, now: NOW, manual: false,
    httpProbe: async () => result,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function runInput(response: () => Response, overrides: Partial<ProbeDecisionInput> = {}): ProbeDecisionInput & { calls: string[]; tokens: (string | null)[] } {
  const calls: string[] = [];
  const tokens: (string | null)[] = [];
  return {
    kind: "github_workflow_run", externalRef: RUN_REF, match: null,
    nextAttemptCount: 1, maxAttempts: null, timeoutAt: null, now: NOW, manual: false,
    resolveCredential: async () => ({ token: "ghs_company", source: "company_secret" as const }),
    fetch: async (url, init) => {
      calls.push(url);
      tokens.push((init.headers as Record<string, string>).authorization ?? null);
      return response();
    },
    calls, tokens,
    ...overrides,
  };
}

describe("decideProbeMonitor: http_content_match", () => {
  it("wakes with the result when the body matches", async () => {
    const decision = await decideProbeMonitor(httpInput(ok("{\"version\":\"0.2.0-rc.58\"}")));
    expect(decision.action).toBe("wake");
    expect(decision.context).toMatchObject({ kind: "http_content_match", status: "matched", httpStatus: 200, reason: null, target: URL_REF });
    expect(decision.context.summary).toContain("now matches");
  });

  it("reschedules without waking on no match, default interval 5 min", async () => {
    const decision = await decideProbeMonitor(httpInput(ok("{\"version\":\"0.2.0-rc.57\"}")));
    expect(decision).toMatchObject({ action: "reschedule", nextCheckAt: new Date("2026-12-10T12:05:00.000Z") });
    expect(decision.context).toMatchObject({ status: "pending", reason: "no_match", attempt: 1, maxAttempts: 24 });
  });

  it("uses the #every= interval and clamps the next check to timeoutAt", async () => {
    expect(await decideProbeMonitor(httpInput(ok("rc.57"), { externalRef: `${URL_REF}#every=120` })))
      .toMatchObject({ action: "reschedule", nextCheckAt: new Date("2026-12-10T12:02:00.000Z") });
    expect(await decideProbeMonitor(httpInput(ok("rc.57"), { timeoutAt: "2026-12-10T12:01:00.000Z" })))
      .toMatchObject({ action: "reschedule", nextCheckAt: new Date("2026-12-10T12:01:00.000Z") });
  });

  it("matches a header, a regex and a negated pattern", async () => {
    expect((await decideProbeMonitor(httpInput(ok("", { headers: { "x-release": "rc.58" } }), {
      match: { type: "literal", pattern: "rc.58", header: "X-Release" },
    }))).context.status).toBe("matched");
    expect((await decideProbeMonitor(httpInput(ok("rc.61"), { match: { type: "regex", pattern: "rc\\.(59|6\\d)" } }))).context.status).toBe("matched");
    expect((await decideProbeMonitor(httpInput(ok("rc.58"), { match: { type: "literal", pattern: "rc.57", negate: true } }))).context.status).toBe("matched");
  });

  it("treats a non-2xx response and a network error as pending", async () => {
    const notFound = await decideProbeMonitor(httpInput(ok("rc.58", { status: 503 })));
    expect(notFound).toMatchObject({ action: "reschedule" });
    expect(notFound.context).toMatchObject({ reason: "http_status", httpStatus: 503 });
    const timeout = await decideProbeMonitor(httpInput({ ok: false, reason: "timeout" }));
    expect(timeout).toMatchObject({ action: "reschedule" });
    expect(timeout.context.reason).toBe("timeout");
  });

  it("wakes when the attempt budget, the timeout or a manual check ends the wait", async () => {
    const exhausted = await decideProbeMonitor(httpInput(ok("rc.57"), { nextAttemptCount: 3, maxAttempts: 3 }));
    expect(exhausted.action).toBe("wake");
    expect(exhausted.context).toMatchObject({ status: "pending", reason: "attempts_exhausted" });
    expect(exhausted.context.summary).toContain("After 3 of 3 checks");
    const timedOut = await decideProbeMonitor(httpInput(ok("rc.57"), { timeoutAt: "2026-12-10T11:00:00.000Z" }));
    expect(timedOut).toMatchObject({ action: "wake", context: { reason: "timeout" } });
    const manual = await decideProbeMonitor(httpInput({ ok: false, reason: "dns_error" }, { manual: true }));
    expect(manual).toMatchObject({ action: "wake", context: { reason: "manual_check", status: "pending" } });
  });

  it("wakes unchecked on a blocked address, an invalid URL or a missing match, without fetching", async () => {
    expect(await decideProbeMonitor(httpInput({ ok: false, reason: "blocked_address" })))
      .toMatchObject({ action: "wake", context: { status: "unchecked", reason: "blocked_address" } });
    let fetched = false;
    const probe = async () => { fetched = true; return ok("rc.58"); };
    expect(await decideProbeMonitor(httpInput(ok(""), { externalRef: "file:///etc/passwd", httpProbe: probe })))
      .toMatchObject({ action: "wake", context: { status: "unchecked", reason: "invalid_url" } });
    expect(await decideProbeMonitor(httpInput(ok(""), { match: null, httpProbe: probe })))
      .toMatchObject({ action: "wake", context: { status: "unchecked", reason: "invalid_match" } });
    expect(await decideProbeMonitor(httpInput(ok(""), { match: { type: "regex", pattern: "(a+)+" }, httpProbe: probe })))
      .toMatchObject({ action: "wake", context: { reason: "invalid_match" } });
    expect(fetched).toBe(false);
  });
});

describe("decideProbeMonitor: github_workflow_run", () => {
  const RUN = { id: 42, name: "Release", status: "in_progress", conclusion: null, head_sha: "abcdef1234567890", run_attempt: 1, repository: { private: false } };

  it("reschedules while the run is not completed", async () => {
    const input = runInput(() => jsonResponse(RUN));
    const decision = await decideProbeMonitor(input);
    expect(decision).toMatchObject({ action: "reschedule", nextCheckAt: new Date("2026-12-10T12:05:00.000Z") });
    expect(decision.context).toMatchObject({ status: "pending", runStatus: "in_progress", workflowName: "Release", credentialSource: "company_secret" });
    expect(input.calls).toEqual(["https://api.github.com/repos/microvac-ai/microvac/actions/runs/42"]);
    expect(input.tokens).toEqual(["Bearer ghs_company"]);
  });

  it("wakes with the conclusion once completed", async () => {
    for (const conclusion of ["success", "failure", "cancelled"]) {
      const decision = await decideProbeMonitor(runInput(() => jsonResponse({ ...RUN, status: "completed", conclusion })));
      expect(decision.action).toBe("wake");
      expect(decision.context).toMatchObject({ status: "completed", conclusion, headSha: "abcdef1234567890" });
      expect(decision.context.summary).toContain(`completed with conclusion ${conclusion}`);
    }
  });

  it("retries transient GitHub errors and wakes when the budget is spent", async () => {
    expect(await decideProbeMonitor(runInput(() => jsonResponse({}, 502))))
      .toMatchObject({ action: "reschedule", context: { reason: "github_error" } });
    expect(await decideProbeMonitor(runInput(() => jsonResponse({}, 502), { nextAttemptCount: 2, maxAttempts: 2 })))
      .toMatchObject({ action: "wake", context: { reason: "attempts_exhausted" } });
  });

  it("wakes unchecked without a credential, on 404 and on a bad URL", async () => {
    expect(await decideProbeMonitor(runInput(() => jsonResponse(RUN), { resolveCredential: async () => null })))
      .toMatchObject({ action: "wake", context: { status: "unchecked", reason: "no_credential" } });
    expect(await decideProbeMonitor(runInput(() => jsonResponse({}, 404))))
      .toMatchObject({ action: "wake", context: { status: "unchecked", reason: "github_not_found" } });
    expect(await decideProbeMonitor(runInput(() => jsonResponse(RUN), { externalRef: "https://github.com/o/r/pull/1" })))
      .toMatchObject({ action: "wake", context: { status: "unchecked", reason: "invalid_url" } });
  });

  it("does not report a private or unknown repository through the server token", async () => {
    const serverToken = async () => ({ token: "ghs_server", source: "server_env" as const });
    expect(await decideProbeMonitor(runInput(() => jsonResponse({ ...RUN, repository: { private: true } }), { resolveCredential: serverToken })))
      .toMatchObject({ action: "wake", context: { reason: "company_token_required" } });
    expect(await decideProbeMonitor(runInput(() => jsonResponse({}, 404), { resolveCredential: serverToken })))
      .toMatchObject({ action: "wake", context: { reason: "company_token_required" } });
    expect(await decideProbeMonitor(runInput(() => jsonResponse(RUN), { resolveCredential: serverToken })))
      .toMatchObject({ action: "reschedule" });
  });
});
