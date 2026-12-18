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
import { prCiMonitorPort, __resetPrCiMonitorPortForTests } from "./registration-port.js";

// A fake GitHub and credential behind the real scheduler hook.
const fake = vi.hoisted(() => ({
  credential: { token: "fixture-token", source: "company_secret" } as PrCiCredential | null,
  checkRuns: [] as Array<{ id: number; name: string; status: string; conclusion?: string | null }>,
  pr: {} as Record<string, unknown>,
  merge: { status: 200, body: { sha: "fedcba9876543210fedcba9876543210fedcba98", merged: true } as unknown },
  merges: [] as Array<{ url: string; body: unknown }>,
  calls: 0,
}));

vi.mock("./scheduler-hook.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./scheduler-hook.js")>();
  return {
    ...actual,
    createPrCiMonitorHook: (db: Parameters<typeof actual.createPrCiMonitorHook>[0]) => actual.createPrCiMonitorHook(db, {
      resolveCredential: async () => fake.credential,
      fetch: async (url: string, init?: RequestInit) => {
        fake.calls += 1;
        if (init?.method === "PUT") {
          fake.merges.push({ url, body: JSON.parse(String(init.body)) });
          return Response.json(fake.merge.body, { status: fake.merge.status });
        }
        if (url.includes("/pulls/")) {
          return Response.json({
            state: "open", merged: false, head: { sha: "abcdef0123456789abcdef0123456789abcdef01" }, base: { repo: { private: true } }, ...fake.pr,
          });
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
const MERGE_SHA = "fedcba9876543210fedcba9876543210fedcba98";
const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("PR CI monitor scheduling", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let unregisterPrCiMonitor: (() => void) | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-pr-ci-monitor-");
    db = createDb(tempDb.connectionString);
    // github_pr_checks only dispatches while the pr-ci-monitor plugin runs
    // (MON-1852); arm its port the way kernel/start.ts does. Production
    // code (`services/heartbeat/scheduling.ts`) attaches the built
    // definition on every `heartbeatService(db)` call, this just arms it.
    unregisterPrCiMonitor = prCiMonitorPort()().register();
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
    fake.pr = {};
    fake.merge = { status: 200, body: { sha: MERGE_SHA, merged: true } };
    fake.merges = [];
    fake.calls = 0;
  });

  afterAll(async () => {
    unregisterPrCiMonitor?.();
    __resetPrCiMonitorPortForTests();
    await tempDb?.cleanup();
  });

  async function seed(input: { attemptCount?: number; maxAttempts?: number; mergeOnGreen?: boolean; timeoutAt?: string } = {}) {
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
      ...(input.timeoutAt ? { timeoutAt: input.timeoutAt } : {}),
      ...(input.mergeOnGreen ? { mergeOnGreen: true } : {}),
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
          externalRef: PR_URL, timeoutAt: input.timeoutAt ?? null, maxAttempts: input.maxAttempts ?? 6, recoveryPolicy: null, clearedAt: null, clearReason: null,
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

  it("extends the limits without a wake when the budget is spent while checks run (MON-1867)", async () => {
    const { agentId, issueId } = await seed({ attemptCount: 5, maxAttempts: 6 });
    fake.checkRuns = [{ id: 1, name: "e2e", status: "queued" }];
    const result = await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(result.triggered).toBe(0);
    expect(await wakeups(agentId)).toHaveLength(0);
    expect(await db.select().from(issueRecoveryActions)).toHaveLength(0);
    const issue = await issueRow(issueId);
    expect(issue.monitorAttemptCount).toBe(6);
    expect(issue.monitorNextCheckAt?.toISOString()).toBe("2026-12-05T12:11:00.000Z");
    const monitor = (issue.executionPolicy as { monitor: Record<string, unknown> }).monitor;
    expect(monitor).toMatchObject({ maxAttempts: 24, timeoutAt: "2026-12-05T15:01:00.000Z", nextCheckAt: "2026-12-05T12:11:00.000Z", kind: "github_pr_checks" });
  });

  it("wakes on the last attempt while CI is still pending once a timeout bounds the wait, without monitor recovery", async () => {
    const { agentId, issueId } = await seed({ attemptCount: 5, maxAttempts: 6, timeoutAt: "2026-12-05T18:00:00.000Z" });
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

  it("mergeOnGreen: merges the PR with a merge commit, closes the task and wakes nobody", async () => {
    const { agentId, issueId } = await seed({ mergeOnGreen: true });
    fake.checkRuns = [{ id: 1, name: "test", status: "completed", conclusion: "success" }];
    await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));

    expect(fake.merges).toEqual([{
      url: "https://api.github.com/repos/microvac-ai/microvac/pulls/120/merge",
      body: { merge_method: "merge", sha: "abcdef0123456789abcdef0123456789abcdef01" },
    }]);
    expect(await wakeups(agentId)).toHaveLength(0);
    const issue = await issueRow(issueId);
    expect(issue.status).toBe("done");
    expect(issue.monitorNextCheckAt).toBeNull();
    expect(issue.monitorWakeRequestedAt).toBeNull();
    expect((issue.executionPolicy as { monitor?: unknown } | null)?.monitor).toBeUndefined();
    expect(parseIssueExecutionState(issue.executionState)?.monitor).toMatchObject({ status: "cleared", clearReason: "done" });
    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, issueId));
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toContain(PR_URL);
    expect(comments[0]!.body).toContain(MERGE_SHA);
    expect(comments[0]!.body).toContain("The task is done; nobody was woken.");
    expect(comments[0]!.presentation).toMatchObject({ kind: "system_notice", title: "PR merged by Microvac", tone: "success" });
    const activity = await db.select().from(activityLog).where(eq(activityLog.entityId, issueId));
    expect(activity.find((row) => row.action === "issue.updated")?.details).toMatchObject({
      status: "done", source: "pr_ci_monitor_merge_on_green", prUrl: PR_URL, mergeSha: MERGE_SHA, _previous: { status: "in_review" },
    });
  });

  it("mergeOnGreen: wakes the assignee with the reason when the PR has a conflict", async () => {
    const { agentId, issueId } = await seed({ mergeOnGreen: true });
    fake.checkRuns = [{ id: 1, name: "test", status: "completed", conclusion: "success" }];
    fake.pr = { mergeable: false, mergeable_state: "dirty" };
    const result = await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(result.triggered).toBe(1);
    expect(fake.merges).toEqual([]);
    const [wake] = await wakeups(agentId);
    expect(wake?.reason).toBe("issue_monitor_due");
    expect((wake?.payload as { prCi?: unknown }).prCi).toMatchObject({
      status: "passed", merge: { outcome: "failed", reason: "merge_conflict", mergeSha: null },
    });
    const issue = await issueRow(issueId);
    expect(issue.status).toBe("in_review");
    expect(issue.monitorNextCheckAt).toBeNull();
    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, issueId));
    expect(comments[0]!.presentation).toMatchObject({ title: "PR CI passed, merge failed" });
  });

  it("mergeOnGreen: wakes the assignee when GitHub refuses the merge", async () => {
    const { agentId, issueId } = await seed({ mergeOnGreen: true });
    fake.checkRuns = [{ id: 1, name: "test", status: "completed", conclusion: "success" }];
    fake.merge = { status: 405, body: { message: "At least 1 approving review is required." } };
    await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(fake.merges).toHaveLength(1);
    const [wake] = await wakeups(agentId);
    expect((wake?.payload as { prCi?: unknown }).prCi).toMatchObject({
      status: "passed", merge: { outcome: "failed", reason: "not_mergeable", message: "At least 1 approving review is required." },
    });
    expect((await issueRow(issueId)).status).toBe("in_review");
  });

  it("mergeOnGreen: wakes on failed CI exactly as before, without a merge", async () => {
    const { agentId } = await seed({ mergeOnGreen: true });
    fake.checkRuns = [{ id: 1, name: "test", status: "completed", conclusion: "failure" }];
    await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(fake.merges).toEqual([]);
    const [wake] = await wakeups(agentId);
    expect((wake?.payload as { prCi?: Record<string, unknown> }).prCi).toMatchObject({ status: "failed", failingChecks: ["test"] });
    expect((wake?.payload as { prCi?: Record<string, unknown> }).prCi?.merge).toBeUndefined();
  });

  it("without mergeOnGreen a green PR is never merged by the server", async () => {
    const { agentId, issueId } = await seed();
    fake.checkRuns = [{ id: 1, name: "test", status: "completed", conclusion: "success" }];
    await heartbeatService(db).tickIssueMonitors(new Date("2026-12-05T12:01:00.000Z"));
    expect(fake.merges).toEqual([]);
    const [wake] = await wakeups(agentId);
    expect((wake?.payload as { prCi?: unknown }).prCi).toMatchObject({ status: "passed" });
    expect((await issueRow(issueId)).status).toBe("in_review");
  });
});
