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
import type { PrCiCredential } from "./decide.js";

// A fake GitHub and credential behind the real scheduler hook.
const fake = vi.hoisted(() => ({
  credential: { token: "fixture-token", source: "company_secret" } as PrCiCredential | null,
  checkRuns: [] as Array<{ id: number; name: string; status: string; conclusion?: string | null }>,
  calls: 0,
}));

vi.mock("./scheduler-hook.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./scheduler-hook.js")>();
  return {
    ...actual,
    createPrCiMonitorHook: (db: Parameters<typeof actual.createPrCiMonitorHook>[0]) => actual.createPrCiMonitorHook(db, {
      resolveCredential: async () => fake.credential,
      fetch: async (url: string) => {
        fake.calls += 1;
        if (url.includes("/pulls/")) {
          return Response.json({ state: "open", merged: false, head: { sha: "abcdef0123456789abcdef0123456789abcdef01" }, base: { repo: { private: true } } });
        }
        if (url.includes("/check-runs")) return Response.json({ total_count: fake.checkRuns.length, check_runs: fake.checkRuns });
        return Response.json({ statuses: [] });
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

const PR_URL = "https://github.com/microvac-ai/microvac/pull/120";
const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("PR CI monitor scheduling", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-pr-ci-monitor-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterEach(async () => {
    const heartbeat = heartbeatService(db);
    await heartbeat.drainActiveRunExecutions();
    const pending = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
      .where(sql`${heartbeatRuns.status} in ('queued', 'running', 'scheduled_retry')`);
    for (const run of pending) await heartbeat.cancelRun(run.id, "PR CI fixture teardown", { suppressImmediateRecovery: true });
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
    fake.checkRuns = [];
    fake.calls = 0;
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seed(input: { attemptCount?: number; maxAttempts?: number } = {}) {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const issueId = randomUUID();
    const nextCheckAt = new Date("2026-12-05T12:00:00.000Z");
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const monitor = {
      nextCheckAt: nextCheckAt.toISOString(),
      notes: "Wait for CI",
      scheduledBy: "assignee",
      kind: "github_pr_checks",
      serviceName: "GitHub PR checks",
      externalRef: PR_URL,
      maxAttempts: input.maxAttempts ?? 6,
    };
    await db.insert(companies).values({ id: companyId, name: "Microvac", issuePrefix: prefix, requireBoardApprovalForNewAgents: false,
      defaultResponsibleUserId: "responsible-user" });
    await db.insert(agents).values({
      id: agentId, companyId, name: "CI Bot", role: "engineer", status: "active", adapterType: "process",
      adapterConfig: { command: process.execPath, args: ["-e", ""], cwd: process.cwd() },
      runtimeConfig: { heartbeat: { enabled: false, wakeOnDemand: true } }, permissions: {},
    });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Ship PR", status: "in_review", priority: "medium", assigneeAgentId: agentId,
      issueNumber: 1, identifier: `${prefix}-1`,
      executionPolicy: { mode: "normal", commentRequired: true, stages: [], monitor },
      executionState: {
        status: "idle", currentStageId: null, currentStageIndex: null, currentStageType: null, currentParticipant: null,
        returnAssignee: null, completedStageIds: [], lastDecisionId: null, lastDecisionOutcome: null,
        monitor: {
          status: "scheduled", nextCheckAt: nextCheckAt.toISOString(), lastTriggeredAt: null,
          attemptCount: input.attemptCount ?? 0, notes: "Wait for CI", scheduledBy: "assignee", serviceName: "GitHub PR checks",
          externalRef: PR_URL, timeoutAt: null, maxAttempts: input.maxAttempts ?? 6, recoveryPolicy: null, clearedAt: null, clearReason: null,
        },
      },
      monitorNextCheckAt: nextCheckAt,
      monitorAttemptCount: input.attemptCount ?? 0,
      monitorNotes: "Wait for CI",
      monitorScheduledBy: "assignee",
    });
    return { agentId, issueId, nextCheckAt };
  }

  const wakeups = (agentId: string) => db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agentId));
  const issueRow = (issueId: string) => db.select().from(issues).where(eq(issues.id, issueId)).then((rows) => rows[0]!);

  it("reschedules a pending PR without a wake, then wakes once CI has failed", async () => {
    const { agentId, issueId } = await seed();
    fake.checkRuns = [{ id: 1, name: "test", status: "in_progress" }];
    const heartbeat = heartbeatService(db);

    const first = await heartbeat.tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(first.triggered).toBe(0);
    expect(fake.calls).toBe(3);
    expect(await wakeups(agentId)).toHaveLength(0);
    let issue = await issueRow(issueId);
    expect(issue.monitorNextCheckAt?.toISOString()).toBe("2026-12-05T12:11:00.000Z");
    expect(issue.monitorAttemptCount).toBe(1);
    expect(issue.monitorWakeRequestedAt).toBeNull();
    expect((issue.executionPolicy as { monitor?: { nextCheckAt?: string; externalRef?: string } }).monitor)
      .toMatchObject({ nextCheckAt: "2026-12-05T12:11:00.000Z", externalRef: PR_URL });
    expect(parseIssueExecutionState(issue.executionState)?.monitor).toMatchObject({ status: "scheduled", attemptCount: 1 });
    const actions = (await db.select().from(activityLog).where(eq(activityLog.entityId, issueId))).map((row) => row.action);
    expect(actions).toContain("issue.monitor_rescheduled");

    // Not due yet: no GitHub call.
    expect((await heartbeat.tickIssueMonitors(new Date("2026-12-05T12:05:00.000Z"))).triggered).toBe(0);
    expect(fake.calls).toBe(3);

    fake.checkRuns = [{ id: 1, name: "test", status: "completed", conclusion: "failure" }];
    const second = await heartbeat.tickIssueMonitors(new Date("2026-12-05T12:11:30.000Z"));
    expect(second.triggered).toBe(1);
    const [wake] = await wakeups(agentId);
    expect(wake?.reason).toBe("issue_monitor_due");
    const payload = wake?.payload as { prCi?: Record<string, unknown>; wakeCommentIds?: string[]; monitorAttemptCount?: number };
    expect(payload.prCi).toMatchObject({ status: "failed", failingChecks: ["test"], attempt: 2, credentialSource: "company_secret" });
    expect(payload.monitorAttemptCount).toBe(2);
    expect(JSON.stringify(payload)).not.toContain("fixture-token");
    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, issueId));
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toContain("CI failed for");
    expect(payload.wakeCommentIds).toEqual([comments[0]!.id]);
    issue = await issueRow(issueId);
    expect(issue.monitorNextCheckAt).toBeNull();
    expect(issue.status).toBe("in_review");
  });

  it("wakes on the last attempt while CI is still pending, without monitor recovery", async () => {
    const { agentId, issueId } = await seed({ attemptCount: 5, maxAttempts: 6 });
    fake.checkRuns = [{ id: 1, name: "e2e", status: "queued" }];
    const result = await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(result.triggered).toBe(1);
    const [wake] = await wakeups(agentId);
    expect((wake?.payload as { prCi?: unknown }).prCi).toMatchObject({ status: "pending", reason: "attempts_exhausted", pendingChecks: ["e2e"] });
    expect(await db.select().from(issueRecoveryActions)).toHaveLength(0);
    expect((await issueRow(issueId)).monitorAttemptCount).toBe(6);
  });

  it("degrades to a blind wake that says so when no GitHub credential exists", async () => {
    const { agentId } = await seed();
    fake.credential = null;
    const result = await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(result.triggered).toBe(1);
    expect(fake.calls).toBe(0);
    const [wake] = await wakeups(agentId);
    expect((wake?.payload as { prCi?: unknown }).prCi).toMatchObject({ status: "unchecked", reason: "no_credential" });
  });
});
