import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerIssueCommands } from "../commands/client/issue.js";
import { buildWatchPlanMonitorPolicy, parseWatchPlanFile } from "../microvac/issue-monitor-plan.js";

const ISSUE_ID = "55555555-5555-5555-8555-555555555555";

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

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("issue monitor-plan", () => {
  let planDir: string;

  beforeEach(async () => {
    vi.restoreAllMocks();
    delete process.env.PAPERCLIP_API_KEY;
    delete process.env.PAPERCLIP_API_URL;
    vi.spyOn(console, "log").mockImplementation(() => {});
    planDir = await mkdtemp(join(tmpdir(), "watch-plan-cli-"));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await rm(planDir, { recursive: true, force: true });
  });

  async function writePlanFile(checks: unknown[]): Promise<string> {
    const path = join(planDir, "plan.json");
    await writeFile(path, JSON.stringify({ checks }), "utf8");
    return path;
  }

  it("reads the issue, POSTs the plan, then PATCHes a watch_plan monitor and keeps other policy fields", async () => {
    const planFile = await writePlanFile([
      { type: "external_service", params: { serviceName: "npm registry" } },
    ]);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        id: ISSUE_ID, identifier: "MV-9", status: "in_progress",
        executionPolicy: { mode: "normal", commentRequired: false, stages: [{ id: "s1" }], monitor: { kind: "external_service" } },
      }))
      .mockResolvedValueOnce(jsonResponse({ planId: "plan-123" }))
      .mockResolvedValueOnce(jsonResponse({ id: ISSUE_ID }));
    vi.stubGlobal("fetch", fetchMock);
    const before = Date.now();

    await run(["issue", "monitor-plan", "MV-9", "--plan", planFile]);

    expect(fetchMock.mock.calls.map((call) => [call[1]?.method ?? "GET", call[0]])).toEqual([
      ["GET", "http://localhost:3100/api/issues/MV-9"],
      ["POST", `http://localhost:3100/api/issues/${ISSUE_ID}/watch-plan`],
      ["PATCH", `http://localhost:3100/api/issues/${ISSUE_ID}`],
    ]);
    const postBody = JSON.parse(String(fetchMock.mock.calls[1]![1]!.body));
    expect(postBody).toEqual({ checks: [{ type: "external_service", params: { serviceName: "npm registry" } }] });
    const patchBody = JSON.parse(String(fetchMock.mock.calls[2]![1]!.body));
    expect(patchBody.executionPolicy).toMatchObject({
      mode: "normal",
      commentRequired: false,
      stages: [{ id: "s1" }],
      monitor: {
        kind: "watch_plan",
        serviceName: "Watch plan",
        externalRef: "plan-123",
        scheduledBy: "assignee",
        recoveryPolicy: "wake_owner",
        timeoutAt: null,
        maxAttempts: null,
      },
    });
    const nextCheckAt = Date.parse(patchBody.executionPolicy.monitor.nextCheckAt);
    expect(nextCheckAt - before).toBeGreaterThanOrEqual(0);
    expect(nextCheckAt - before).toBeLessThan(5_000);
  });

  it("builds a monitor with a default notes message and the given plan id", () => {
    const now = new Date("2026-12-05T12:00:00.000Z");
    const policy = buildWatchPlanMonitorPolicy({ status: "in_review", executionPolicy: null }, { planId: "plan-1", checkCount: 3, now });
    expect(policy.monitor).toMatchObject({
      nextCheckAt: "2026-12-05T12:00:00.000Z",
      kind: "watch_plan",
      externalRef: "plan-1",
      notes: "Watch plan: 3 check(s)",
    });
    expect(policy).toMatchObject({ mode: "normal", commentRequired: true, stages: [] });
  });

  it("refuses an issue that is not in_progress or in_review", () => {
    expect(() => buildWatchPlanMonitorPolicy({ status: "done", executionPolicy: null }, { planId: "plan-1", checkCount: 1 }))
      .toThrow(/in_progress or in_review/);
  });

  it("parses a valid plan and rejects bad JSON, an unknown check type and a missing param", () => {
    expect(parseWatchPlanFile(JSON.stringify({ checks: [{ type: "pr_merge", params: { prUrl: "https://github.com/a/b/pull/1" } }] } )))
      .toEqual({ checks: [{ type: "pr_merge", params: { prUrl: "https://github.com/a/b/pull/1" } }] });
    expect(() => parseWatchPlanFile("{not json")).toThrow(/valid JSON/);
    expect(() => parseWatchPlanFile(JSON.stringify({ checks: [{ type: "not_a_type", params: {} }] }))).toThrow(/Invalid watch plan/);
    expect(() => parseWatchPlanFile(JSON.stringify({ checks: [{ type: "external_service", params: {} }] }))).toThrow(/Invalid watch plan/);
    expect(() => parseWatchPlanFile(JSON.stringify({ checks: [] }))).toThrow(/Invalid watch plan/);
  });

  it("does not POST or PATCH when the issue is closed", async () => {
    const planFile = await writePlanFile([{ type: "external_service", params: { serviceName: "npm registry" } }]);
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ id: ISSUE_ID, status: "done", executionPolicy: null }));
    vi.stubGlobal("fetch", fetchMock);
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(run(["issue", "monitor-plan", ISSUE_ID, "--plan", planFile])).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("arms a named project template, injecting --pr into the checks that need it", async () => {
    const PROJECT_ID = "66666666-6666-6666-8666-666666666666";
    const PR_URL = "https://github.com/microvac-ai/microvac/pull/355";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        id: ISSUE_ID, identifier: "MV-9", status: "in_progress", projectId: PROJECT_ID,
        executionPolicy: { mode: "normal", commentRequired: false, stages: [], monitor: { kind: "github_pr_checks" } },
      }))
      .mockResolvedValueOnce(jsonResponse({
        templates: [
          {
            id: "t-1", companyId: "c-1", projectId: PROJECT_ID, name: "PR microvac -> rc", isDefault: true,
            checks: [
              { type: "pr_ci", params: {} },
              { type: "pr_merge", params: {} },
              { type: "workflow_on_sha", params: { workflowName: "quality-release", branch: "rc" } },
              { type: "npm_version", params: { package: "@microvac/cli", distTag: "beta", tagPrefix: "microvac-v" } },
            ],
            createdAt: "2026-12-15T00:00:00.000Z", updatedAt: "2026-12-15T00:00:00.000Z",
          },
        ],
      }))
      .mockResolvedValueOnce(jsonResponse({ planId: "plan-456" }))
      .mockResolvedValueOnce(jsonResponse({ id: ISSUE_ID }));
    vi.stubGlobal("fetch", fetchMock);

    await run(["issue", "monitor-plan", "MV-9", "--template", "PR microvac -> rc", "--pr", PR_URL]);

    expect(fetchMock.mock.calls.map((call) => [call[1]?.method ?? "GET", call[0]])).toEqual([
      ["GET", "http://localhost:3100/api/issues/MV-9"],
      ["GET", `http://localhost:3100/api/projects/${PROJECT_ID}/watch-plan-templates`],
      ["POST", `http://localhost:3100/api/issues/${ISSUE_ID}/watch-plan`],
      ["PATCH", `http://localhost:3100/api/issues/${ISSUE_ID}`],
    ]);
    const postBody = JSON.parse(String(fetchMock.mock.calls[2]![1]!.body));
    expect(postBody.checks).toEqual([
      { type: "pr_ci", params: { prUrl: PR_URL } },
      { type: "pr_merge", params: { prUrl: PR_URL } },
      { type: "workflow_on_sha", params: { workflowName: "quality-release", branch: "rc", prUrl: PR_URL } },
      { type: "npm_version", params: { package: "@microvac/cli", distTag: "beta", tagPrefix: "microvac-v", prUrl: PR_URL } },
    ]);
  });

  it("refuses --template without --pr", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({
      id: ISSUE_ID, identifier: "MV-9", status: "in_progress", projectId: "p-1", executionPolicy: null,
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(run(["issue", "monitor-plan", "MV-9", "--template", "Some template"])).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("refuses an unknown template name", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        id: ISSUE_ID, identifier: "MV-9", status: "in_progress", projectId: "p-1", executionPolicy: null,
      }))
      .mockResolvedValueOnce(jsonResponse({ templates: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(run([
      "issue", "monitor-plan", "MV-9", "--template", "Missing", "--pr", "https://github.com/a/b/pull/1",
    ])).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("refuses passing both --plan and --template", async () => {
    const planFile = await writePlanFile([{ type: "external_service", params: { serviceName: "npm registry" } }]);
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(run([
      "issue", "monitor-plan", "MV-9", "--plan", planFile, "--template", "X", "--pr", "https://github.com/a/b/pull/1",
    ])).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
  });
});
