import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerIssueCommands } from "../commands/client/issue.js";
import { buildProbeMonitorPolicy } from "../microvac/issue-monitor-probe.js";

const ISSUE_ID = "55555555-5555-4555-8555-555555555555";
const RUN_URL = "https://github.com/microvac-ai/microvac/actions/runs/123456789";

function createProgram(): Command {
  const program = new Command();
  program.exitOverride();
  program.configureOutput({ writeOut: () => {}, writeErr: () => {} });
  registerIssueCommands(program);
  return program;
}

async function run(args: string[]) {
  await createProgram().parseAsync([...args, "--api-base", "http://localhost:3100", "--api-key", "k"], { from: "user" });
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("issue monitor-probe", () => {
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

  it("reads the issue, then PATCHes a github_workflow_run monitor and keeps the other policy fields", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        id: ISSUE_ID, identifier: "MV-9", status: "in_progress",
        executionPolicy: { mode: "normal", commentRequired: false, stages: [{ id: "s1" }], monitor: null },
      }))
      .mockResolvedValueOnce(jsonResponse({ id: ISSUE_ID }));
    vi.stubGlobal("fetch", fetchMock);
    const before = Date.now();

    await run(["issue", "monitor-probe", "MV-9", "--kind", "github_workflow_run", "--run", RUN_URL, "--every", "10m", "--max-attempts", "5"]);

    expect(fetchMock.mock.calls.map((call) => [call[1]?.method ?? "GET", call[0]])).toEqual([
      ["GET", "http://localhost:3100/api/issues/MV-9"],
      ["PATCH", `http://localhost:3100/api/issues/${ISSUE_ID}`],
    ]);
    const body = JSON.parse(String(fetchMock.mock.calls[1]![1]!.body));
    expect(body.executionPolicy).toMatchObject({
      mode: "normal",
      commentRequired: false,
      stages: [{ id: "s1" }],
      monitor: {
        kind: "github_workflow_run",
        serviceName: "GitHub workflow run",
        externalRef: `${RUN_URL}#every=600`,
        maxAttempts: 5,
        scheduledBy: "assignee",
        recoveryPolicy: "wake_owner",
        timeoutAt: null,
      },
    });
    const nextCheckAt = Date.parse(body.executionPolicy.monitor.nextCheckAt);
    expect(nextCheckAt - before).toBeGreaterThanOrEqual(600_000);
    expect(nextCheckAt - before).toBeLessThan(610_000);
  });

  it("builds a github_workflow_run policy with the default interval and attempts", () => {
    const now = new Date("2026-12-05T12:00:00.000Z");
    const policy = buildProbeMonitorPolicy(
      { status: "in_progress", executionPolicy: null },
      { kind: "github_workflow_run", run: RUN_URL, now } as never,
    );
    expect(policy.monitor).toMatchObject({
      nextCheckAt: "2026-12-05T12:05:00.000Z",
      externalRef: RUN_URL,
      maxAttempts: 24,
      timeoutAt: null,
    });
  });

  it("builds an external_service policy with a 60 minute floor on --in", () => {
    const now = new Date("2026-12-05T12:00:00.000Z");
    const policy = buildProbeMonitorPolicy(
      { status: "in_review", executionPolicy: null },
      { kind: "external_service", service: "npm publication (@microvac/cli)", in: "90m", now } as never,
    );
    expect(policy.monitor).toMatchObject({
      kind: "external_service",
      serviceName: "npm publication (@microvac/cli)",
      nextCheckAt: "2026-12-05T13:30:00.000Z",
      maxAttempts: 4,
    });
    expect(() => buildProbeMonitorPolicy(
      { status: "in_review", executionPolicy: null },
      { kind: "external_service", service: "x", in: "10m", now } as never,
    )).toThrow(/--in must be a duration from 60m to 24h/);
  });

  it("refuses an issue that is not in_progress or in_review, and a bad run URL", () => {
    expect(() => buildProbeMonitorPolicy({ status: "done", executionPolicy: null }, { kind: "github_workflow_run", run: RUN_URL } as never))
      .toThrow(/in_progress or in_review/);
    expect(() => buildProbeMonitorPolicy(
      { status: "in_progress", executionPolicy: null },
      { kind: "github_workflow_run", run: "https://github.com/a/b/pull/1" } as never,
    )).toThrow(/--run must be/);
    expect(() => buildProbeMonitorPolicy({ status: "in_progress", executionPolicy: null }, { kind: "bogus" } as never))
      .toThrow(/--kind must be/);
  });
});
