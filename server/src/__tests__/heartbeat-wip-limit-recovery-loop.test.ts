import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, authUsers, companies, companyMemberships, createDb, heartbeatRuns, issueRecoveryActions,
  issues } from "@paperclipai/db";
import { registerServerAdapter, unregisterServerAdapter } from "../adapters/index.js";
import { heartbeatService } from "../services/heartbeat.js";
import { queueIssueAssignmentWakeup } from "../services/issue-assignment-wakeup.js";
import { recoveryPostgresSupport, startRecoveryPostgres } from "./helpers/recovery-postgres.js";

const describePostgres = recoveryPostgresSupport.supported ? describe : describe.skip;
if (!recoveryPostgresSupport.supported) console.warn(`Skipping WIP limit recovery loop tests: ${recoveryPostgresSupport.reason}`);

describePostgres("todo task refused at the agent WIP cap", () => {
  let temporary: Awaited<ReturnType<typeof startRecoveryPostgres>>;
  let db: ReturnType<typeof createDb>;
  let heartbeat: ReturnType<typeof heartbeatService>;
  const adapterType = "codex_local";
  const dispatched: string[] = [];
  const oldHome = process.env.PAPERCLIP_HOME;
  let home: string;

  beforeAll(async () => {
    temporary = await startRecoveryPostgres("heartbeat-wip-limit-loop-");
    db = createDb(temporary.connectionString);
    home = await mkdtemp(path.join(tmpdir(), "paperclip-wip-limit-loop-"));
    process.env.PAPERCLIP_HOME = home;
    heartbeat = heartbeatService(db);
    registerServerAdapter({
      type: adapterType, supportsLocalAgentJwt: false,
      execute: async input => {
        dispatched.push(input.runId);
        await db.update(issues).set({ status: "done" }).where(eq(issues.id, String(input.context.issueId)));
        return { exitCode: 0, signal: null, timedOut: false, resultJson: {} };
      },
      testEnvironment: async () => ({ adapterType, status: "pass", checks: [], testedAt: new Date().toISOString() }),
    });
  }, 240_000);

  afterAll(async () => {
    await heartbeat?.drainActiveRunExecutions();
    unregisterServerAdapter(adapterType);
    await db?.$client.end({ timeout: 0 });
    await temporary?.cleanup();
    if (oldHome === undefined) delete process.env.PAPERCLIP_HOME; else process.env.PAPERCLIP_HOME = oldHome;
    if (home) await rm(home, { recursive: true, force: true });
  });

  async function seedAgentAtWipCap() {
    const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID(), heldIssueId = randomUUID();
    const userId = `wip-user-${companyId}`;
    await db.insert(authUsers).values({ id: userId, name: "WIP user", email: `${userId}@example.test`, createdAt: new Date(), updatedAt: new Date() });
    await db.insert(companies).values({ id: companyId, name: "WIP cap fixture", issuePrefix: `W${companyId.slice(0, 6)}` });
    await db.insert(companyMemberships).values({ companyId, principalId: userId, principalType: "user", status: "active", membershipRole: "member" });
    await db.insert(agents).values({ id: agentId, companyId, name: "Capped agent", adapterType, status: "idle", adapterConfig: {},
      runtimeConfig: { heartbeat: { maxInProgressIssues: 1 } } });
    await db.insert(issues).values([
      { id: heldIssueId, companyId, title: "Ticket holding the only WIP slot", status: "in_progress",
        assigneeAgentId: agentId, responsibleUserId: userId, issueNumber: 1 },
      { id: issueId, companyId, title: "New ticket over the WIP cap", status: "todo",
        assigneeAgentId: agentId, responsibleUserId: userId, issueNumber: 2 },
    ]);
    return { companyId, agentId, issueId, heldIssueId, userId };
  }

  async function assign(f: Awaited<ReturnType<typeof seedAgentAtWipCap>>) {
    await queueIssueAssignmentWakeup({ heartbeat, issue: { id: f.issueId, assigneeAgentId: f.agentId, status: "todo" },
      reason: "issue_assigned", mutation: "create", contextSource: "issue.create",
      requestedByActorType: "user", requestedByActorId: f.userId, rethrowOnError: true });
    await heartbeat.drainActiveRunExecutions();
  }

  const taskRuns = (f: { companyId: string; issueId: string }) => db.select().from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, f.companyId), eq(heartbeatRuns.issueId, f.issueId)));

  it("is not re-queued by stranded-work recovery while the cap holds, and starts once a slot frees", async () => {
    const f = await seedAgentAtWipCap();
    await assign(f);
    const [refused] = await taskRuns(f);
    expect(refused).toMatchObject({ status: "cancelled", errorCode: "agent_wip_limit" });

    for (let sweep = 0; sweep < 3; sweep += 1) {
      await heartbeat.reconcileStrandedAssignedIssues({ companyId: f.companyId });
      await heartbeat.drainActiveRunExecutions();
    }
    expect((await taskRuns(f)).map(run => run.id)).toEqual([refused.id]);
    expect(await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.sourceIssueId, f.issueId)))
      .toHaveLength(0);
    const [waiting] = await db.select().from(issues).where(eq(issues.id, f.issueId));
    expect(waiting.status).toBe("todo");

    await db.update(issues).set({ status: "done" }).where(eq(issues.id, f.heldIssueId));
    await heartbeat.reconcileStrandedAssignedIssues({ companyId: f.companyId });
    await heartbeat.drainActiveRunExecutions();
    if ((await taskRuns(f)).some(run => run.status === "scheduled_retry"))
      await heartbeat.retryScheduledRetryNow({ issueId: f.issueId });
    await heartbeat.resumeQueuedRuns();
    await heartbeat.drainActiveRunExecutions();
    const taskRunIds = new Set((await taskRuns(f)).map(run => run.id));
    expect(dispatched.filter(id => taskRunIds.has(id))).toHaveLength(1);
    const [finished] = await db.select().from(issues).where(eq(issues.id, f.issueId));
    expect(finished.status).toBe("done");
  }, 180_000);
});
