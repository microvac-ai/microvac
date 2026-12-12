import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerIssueCommands } from "../commands/client/issue.js";
import { buildPrCiMonitorPolicy } from "../microvac/issue-monitor-pr.js";

const ISSUE_ID = "44444444-4444-4444-8444-444444444444";
const PR_URL = "https://github.com/microvac-ai/microvac/pull/120";

function createProgram(): Command {
  const program = new Command();
  program.exitOverride();
  program.configureOutput({ writeOut: () => {}, writeErr: () => {} });
  registerIssueCommands(program);
  return program;
}

async function run(args: string[]) {
  await createProgram().parseAsync([...args, "--api-base", "http://localhost:3100", "--api-key", "test-key"], { from: "user" });
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("issue monitor-pr", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.PAPERCLIP_API_KEY;
    delete process.env.PAPERCLIP_API_URL;
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reads the issue, then PATCHes a github_pr_checks monitor and keeps the other policy fields", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        id: ISSUE_ID, identifier: "MV-7", status: "in_review",
        executionPolicy: { mode: "normal", commentRequired: false, stages: [{ id: "s1" }], monitor: { kind: "external_service" } },
      }))
      .mockResolvedValueOnce(jsonResponse({ id: ISSUE_ID }));
    vi.stubGlobal("fetch", fetchMock);
    const before = Date.now();

    await run(["issue", "monitor-pr", "MV-7", "--pr", `${PR_URL}/checks`, "--every", "5m", "--max-attempts", "4"]);

    expect(fetchMock.mock.calls.map((call) => [call[1]?.method ?? "GET", call[0]])).toEqual([
      ["GET", "http://localhost:3100/api/issues/MV-7"],
      ["PATCH", `http://localhost:3100/api/issues/${ISSUE_ID}`],
    ]);
    const body = JSON.parse(String(fetchMock.mock.calls[1]![1]!.body));
    expect(body.executionPolicy).toMatchObject({
      mode: "normal",
      commentRequired: false,
      stages: [{ id: "s1" }],
      monitor: {
        kind: "github_pr_checks",
        serviceName: "GitHub PR checks",
        externalRef: `${PR_URL}#every=300`,
        maxAttempts: 4,
        scheduledBy: "assignee",
        recoveryPolicy: "wake_owner",
        timeoutAt: null,
      },
    });
    const nextCheckAt = Date.parse(body.executionPolicy.monitor.nextCheckAt);
    expect(nextCheckAt - before).toBeGreaterThanOrEqual(300_000);
    expect(nextCheckAt - before).toBeLessThan(310_000);
  });

  it("uses a 10 minute interval and 6 attempts by default", () => {
    const now = new Date("2026-12-05T12:00:00.000Z");
    const policy = buildPrCiMonitorPolicy({ status: "in_progress", executionPolicy: null }, { pr: PR_URL, now, timeout: "2h" });
    expect(policy.monitor).toMatchObject({
      nextCheckAt: "2026-12-05T12:10:00.000Z",
      externalRef: PR_URL,
      maxAttempts: 6,
      timeoutAt: "2026-12-05T14:00:00.000Z",
    });
    expect(policy).toMatchObject({ mode: "normal", commentRequired: true, stages: [] });
  });

  it("asks the server to merge on green only with --merge-on-green (MON-1665)", () => {
    const now = new Date("2026-12-05T12:00:00.000Z");
    const merging = buildPrCiMonitorPolicy({ status: "in_review", executionPolicy: null }, { pr: PR_URL, now, mergeOnGreen: true });
    expect(merging.monitor).toMatchObject({ kind: "github_pr_checks", externalRef: PR_URL, mergeOnGreen: true });
    const plain = buildPrCiMonitorPolicy({ status: "in_review", executionPolicy: null }, { pr: PR_URL, now });
    expect(plain.monitor).not.toHaveProperty("mergeOnGreen");
  });

  it("refuses an issue that is not in_progress or in_review, and a bad PR URL", () => {
    expect(() => buildPrCiMonitorPolicy({ status: "done", executionPolicy: null }, { pr: PR_URL }))
      .toThrow(/in_progress or in_review/);
    expect(() => buildPrCiMonitorPolicy({ status: "in_progress", executionPolicy: null }, { pr: "https://github.com/a/b/issues/1" }))
      .toThrow(/--pr must be/);
    expect(() => buildPrCiMonitorPolicy({ status: "in_progress", executionPolicy: null }, { pr: PR_URL, every: "10s" }))
      .toThrow(/--every/);
    expect(() => buildPrCiMonitorPolicy({ status: "in_progress", executionPolicy: null }, { pr: PR_URL, maxAttempts: "0" }))
      .toThrow(/--max-attempts/);
  });

  it("does not PATCH when the issue is closed", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ id: ISSUE_ID, status: "done", executionPolicy: null }));
    vi.stubGlobal("fetch", fetchMock);
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(run(["issue", "monitor-pr", ISSUE_ID, "--pr", PR_URL])).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
