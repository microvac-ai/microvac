import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agentRuntimeState,
  agentWakeupRequests,
  agents,
  companies,
  companySkills,
  createDb,
  heartbeatRunEvents,
  heartbeatRuns,
  issueComments,
  issueRecoveryActions,
  issues,
} from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { heartbeatService } from "../../services/heartbeat.js";
import { parseIssueExecutionState } from "../../services/issue-execution-policy.js";
import type { PrCiCredential } from "@microvac/plugin-pr-ci-monitor";
import type { HttpProbeResult } from "./http-probe.js";
import { attachProbeMonitorsDatabase, probeMonitorsPort, __resetProbeMonitorsPortForTests } from "./port.js";

// A fake web server, GitHub and credential behind the real scheduler hook.
const fake = vi.hoisted(() => ({
  credential: { token: "fixture-token", source: "company_secret" } as PrCiCredential | null,
  body: "{\"version\":\"0.2.0-rc.57\"}",
  run: { id: 42, name: "Release", status: "in_progress", conclusion: null as string | null, repository: { private: true } },
  httpCalls: 0,
  githubCalls: 0,
}));

vi.mock("./scheduler-hook.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./scheduler-hook.js")>();
  return {
    ...actual,
    createProbeMonitorHook: (db: Parameters<typeof actual.createProbeMonitorHook>[0]) => actual.createProbeMonitorHook(db, {
      resolveCredential: async () => fake.credential,
      httpProbe: async (url: string): Promise<HttpProbeResult> => {
        fake.httpCalls += 1;
        return { ok: true, status: 200, finalUrl: url, headers: {}, body: fake.body, truncated: false };
      },
      fetch: async () => {
        fake.githubCalls += 1;
        return Response.json(fake.run);
      },
    }),
  };
});

// The process fixture uses no skills; skip the catalog expansion (as issue-monitor-scheduler.test.ts does).
vi.mock("../../services/company-skills.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/company-skills.js")>();
  return { ...actual, companySkillService: (...args: Parameters<typeof actual.companySkillService>) => {
    const service = actual.companySkillService(...args);
    return { ...service, withRuntimeSkillEntries: async <T>(_companyId: string,
      options: Parameters<typeof service.withRuntimeSkillEntries>[1],
      consume: (entries: Awaited<ReturnType<typeof service.listRuntimeSkillEntries>>) => T | Promise<T>) => {
      await options.selectVersions?.([]);
      return consume([]);
    } };
  } };
});

const PAGE_URL = "https://staging.example.com/api/version";
const RUN_URL = "https://github.com/microvac-ai/microvac/actions/runs/42";
const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("probe monitor scheduling", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let unregisterProbeMonitors: (() => void) | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-probe-monitor-");
    db = createDb(tempDb.connectionString);
    // The three probe monitor kinds only dispatch while the probe-monitors
    // plugin runs (MON-1846); arm its port the way kernel/start.ts does. The
    // `./scheduler-hook.js` mock above is module-scoped, so the port's own
    // `createProbeMonitorHook` import picks up the same fakes.
    attachProbeMonitorsDatabase(db);
    unregisterProbeMonitors = probeMonitorsPort()({} as never).register();
  }, 30_000);

  afterEach(async () => {
    const heartbeat = heartbeatService(db);
    await heartbeat.drainActiveRunExecutions();
    const pending = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
      .where(sql`${heartbeatRuns.status} in ('queued', 'running', 'scheduled_retry')`);
    for (const run of pending) await heartbeat.cancelRun(run.id, "Probe fixture teardown", { suppressImmediateRecovery: true });
    await heartbeat.drainActiveRunExecutions();
    await db.delete(heartbeatRunEvents);
    await db.delete(issueRecoveryActions);
    await db.delete(issueComments);
    await db.delete(activityLog);
    await db.delete(issues);
    await db.delete(heartbeatRuns);
    await db.delete(agentWakeupRequests);
    await db.delete(agentRuntimeState);
    await db.delete(agents);
    await db.delete(companySkills);
    await db.delete(companies);
    fake.credential = { token: "fixture-token", source: "company_secret" };
    fake.body = "{\"version\":\"0.2.0-rc.57\"}";
    fake.run = { id: 42, name: "Release", status: "in_progress", conclusion: null, repository: { private: true } };
    fake.httpCalls = 0;
    fake.githubCalls = 0;
  });

  afterAll(async () => {
    unregisterProbeMonitors?.();
    __resetProbeMonitorsPortForTests();
    await tempDb?.cleanup();
  });

  async function seed(input: { kind: "http_content_match" | "github_workflow_run"; attemptCount?: number; maxAttempts?: number }) {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const issueId = randomUUID();
    const nextCheckAt = new Date("2026-12-05T12:00:00.000Z");
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const http = input.kind === "http_content_match";
    const externalRef = http ? PAGE_URL : RUN_URL;
    const serviceName = http ? "HTTP content match" : "GitHub workflow run";
    const monitor = {
      nextCheckAt: nextCheckAt.toISOString(),
      notes: "Wait for staging",
      scheduledBy: "assignee",
      kind: input.kind,
      serviceName,
      externalRef,
      maxAttempts: input.maxAttempts ?? 24,
      ...(http ? { match: { type: "literal", pattern: "rc.58" } } : {}),
    };
    await db.insert(companies).values({ id: companyId, name: "Microvac", issuePrefix: prefix, requireBoardApprovalForNewAgents: false,
      defaultResponsibleUserId: "responsible-user" });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Deploy Bot", role: "engineer", status: "active", adapterType: "process",
      adapterConfig: { command: process.execPath, args: ["-e", ""], cwd: process.cwd() },
      runtimeConfig: { heartbeat: { enabled: false, wakeOnDemand: true } }, permissions: {},
    });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Verify staging", status: "in_review", priority: "medium", assigneeAgentId: agentId,
      issueNumber: 1, identifier: `${prefix}-1`,
      executionPolicy: { mode: "normal", commentRequired: true, stages: [], monitor },
      executionState: {
        status: "idle", currentStageId: null, currentStageIndex: null, currentStageType: null, currentParticipant: null,
        returnAssignee: null, completedStageIds: [], lastDecisionId: null, lastDecisionOutcome: null,
        monitor: {
          status: "scheduled", nextCheckAt: nextCheckAt.toISOString(), lastTriggeredAt: null,
          attemptCount: input.attemptCount ?? 0, notes: "Wait for staging", scheduledBy: "assignee", serviceName,
          externalRef, timeoutAt: null, maxAttempts: input.maxAttempts ?? 24, recoveryPolicy: null, clearedAt: null, clearReason: null,
        },
      },
      monitorNextCheckAt: nextCheckAt,
      monitorAttemptCount: input.attemptCount ?? 0,
      monitorNotes: "Wait for staging",
      monitorScheduledBy: "assignee",
    });
    return { agentId, issueId, nextCheckAt };
  }

  const wakeups = (agentId: string) => db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agentId));
  const issueRow = (issueId: string) => db.select().from(issues).where(eq(issues.id, issueId)).then((rows) => rows[0]!);

  it("reschedules an unmatched URL without a wake, then wakes once it matches", async () => {
    const { agentId, issueId } = await seed({ kind: "http_content_match" });
    const heartbeat = heartbeatService(db);

    const first = await heartbeat.tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(first.triggered).toBe(0);
    expect(fake.httpCalls).toBe(1);
    expect(await wakeups(agentId)).toHaveLength(0);
    let issue = await issueRow(issueId);
    expect(issue.monitorNextCheckAt?.toISOString()).toBe("2026-12-05T12:06:00.000Z");
    expect(issue.monitorAttemptCount).toBe(1);
    expect((issue.executionPolicy as { monitor?: Record<string, unknown> }).monitor)
      .toMatchObject({ nextCheckAt: "2026-12-05T12:06:00.000Z", externalRef: PAGE_URL, match: { type: "literal", pattern: "rc.58" } });
    expect(parseIssueExecutionState(issue.executionState)?.monitor).toMatchObject({ status: "scheduled", attemptCount: 1 });
    const actions = (await db.select().from(activityLog).where(eq(activityLog.entityId, issueId))).map((row) => row.action);
    expect(actions).toContain("issue.monitor_rescheduled");

    // Not due yet: no fetch.
    expect((await heartbeat.tickIssueMonitors(new Date("2026-12-05T12:03:00.000Z"))).triggered).toBe(0);
    expect(fake.httpCalls).toBe(1);

    fake.body = "{\"version\":\"0.2.0-rc.58\"}";
    const second = await heartbeat.tickIssueMonitors(new Date("2026-12-05T12:06:30.000Z"));
    expect(second.triggered).toBe(1);
    const [wake] = await wakeups(agentId);
    expect(wake?.reason).toBe("issue_monitor_due");
    const payload = wake?.payload as { probe?: Record<string, unknown>; wakeCommentIds?: string[]; monitorAttemptCount?: number };
    expect(payload.probe).toMatchObject({ kind: "http_content_match", status: "matched", httpStatus: 200, attempt: 2, target: PAGE_URL });
    expect(payload.monitorAttemptCount).toBe(2);
    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, issueId));
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toContain("now matches");
    expect(payload.wakeCommentIds).toEqual([comments[0]!.id]);
    issue = await issueRow(issueId);
    expect(issue.monitorNextCheckAt).toBeNull();
    expect(issue.status).toBe("in_review");
  });

  it("wakes on the last attempt while the URL still does not match, without monitor recovery", async () => {
    const { agentId, issueId } = await seed({ kind: "http_content_match", attemptCount: 2, maxAttempts: 3 });
    const result = await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(result.triggered).toBe(1);
    const [wake] = await wakeups(agentId);
    expect((wake?.payload as { probe?: unknown }).probe).toMatchObject({ status: "pending", reason: "attempts_exhausted" });
    expect(await db.select().from(issueRecoveryActions)).toHaveLength(0);
    expect((await issueRow(issueId)).monitorAttemptCount).toBe(3);
  });

  it("waits for a workflow run, then wakes with its conclusion", async () => {
    const { agentId } = await seed({ kind: "github_workflow_run" });
    const heartbeat = heartbeatService(db);
    expect((await heartbeat.tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"))).triggered).toBe(0);
    expect(fake.githubCalls).toBe(1);
    fake.run = { ...fake.run, status: "completed", conclusion: "failure" };
    expect((await heartbeat.tickIssueMonitors(new Date("2026-12-05T12:06:30.000Z"))).triggered).toBe(1);
    const [wake] = await wakeups(agentId);
    const payload = wake?.payload as { probe?: Record<string, unknown> };
    expect(payload.probe).toMatchObject({ kind: "github_workflow_run", status: "completed", conclusion: "failure", credentialSource: "company_secret" });
    expect(JSON.stringify(payload)).not.toContain("fixture-token");
  });
});
