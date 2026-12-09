import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agents, companies, createDb, issues, projects } from "@paperclipai/db";
import { recoveryService } from "../services/recovery/service.js";
import { createHeartbeatTimerPolicy } from "../services/heartbeat/timer-policy.js";
import { projectHermesSummaryService } from "../services/project-hermes-summaries.js";
import { recoveryPostgresSupport, startRecoveryPostgres } from "./helpers/recovery-postgres.js";

const describePostgres = recoveryPostgresSupport.supported ? describe : describe.skip;
if (!recoveryPostgresSupport.supported) console.warn(`Skipping MON-1343 dispatch-while-hidden tests: ${recoveryPostgresSupport.reason}`);

/**
 * MON-1343: a hidden issue is excluded from every wake-eligibility query
 * (sweeps, timer heartbeats) — hidden means "off the board", not "never
 * dispatched". System-generated issues (e.g. Hermes project summary
 * generation) are created hidden on purpose but still need to run; they set
 * `dispatchWhileHidden: true` so the wake queries treat them like a visible
 * issue while the board still hides them.
 */
describePostgres("hidden issues that opt into dispatch (MON-1343)", () => {
  let temporary: Awaited<ReturnType<typeof startRecoveryPostgres>>;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    temporary = await startRecoveryPostgres("mon-1343-dispatch-while-hidden-");
    db = createDb(temporary.connectionString);
  }, 240_000);

  afterAll(async () => {
    await db?.$client.end({ timeout: 0 });
    await temporary?.cleanup();
  });

  async function seedCompany() {
    const companyId = randomUUID(), agentId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "MON-1343 fixture", issuePrefix: `I${companyId.slice(0, 7)}` });
    await db.insert(agents).values({ id: agentId, companyId, name: "Lead", adapterType: "codex_local", status: "idle", adapterConfig: {} });
    let number = 0;
    async function issue(values: Partial<typeof issues.$inferInsert> = {}) {
      const id = randomUUID();
      number += 1;
      await db.insert(issues).values({ id, companyId, title: `Task ${number}`, status: "todo", assigneeAgentId: agentId,
        issueNumber: number, identifier: `I${companyId.slice(0, 7)}-${number}`, ...values });
      return id;
    }
    return { companyId, agentId, issue };
  }

  it("listSuspects (assigned-work sweep) picks up a dispatchWhileHidden issue but still ignores an ordinary hidden one", async () => {
    const f = await seedCompany();
    const hiddenDispatchable = await f.issue({ hiddenAt: new Date(), dispatchWhileHidden: true });
    const hiddenOrdinary = await f.issue({ hiddenAt: new Date(), dispatchWhileHidden: false });
    const visible = await f.issue();
    const recovery = recoveryService(db, { enqueueWakeup: async () => ({ id: randomUUID() }) as never, scheduleRecoveryRetry: async () => null });
    const ids = (await recovery.assignedWork.listSuspects({ companyId: f.companyId }, null, 50)).map(row => row.id);
    expect(ids).toContain(hiddenDispatchable);
    expect(ids).toContain(visible);
    expect(ids).not.toContain(hiddenOrdinary);
  }, 60_000);

  it("the timer heartbeat sees a dispatchWhileHidden issue as actionable but not an ordinary hidden one", async () => {
    const f = await seedCompany();
    const [agent] = await db.select().from(agents).where(eq(agents.id, f.agentId));
    const timerPolicy = createHeartbeatTimerPolicy(db);
    expect(await timerPolicy.hasActionableTimerWork(agent)).toBe(false);

    await f.issue({ hiddenAt: new Date(), dispatchWhileHidden: false });
    expect(await timerPolicy.hasActionableTimerWork(agent)).toBe(false);

    await f.issue({ hiddenAt: new Date(), dispatchWhileHidden: true });
    expect(await timerPolicy.hasActionableTimerWork(agent)).toBe(true);
  }, 60_000);

  it("project-hermes-summary generation creates a hidden issue that still opts into dispatch (reproduction, new project)", async () => {
    const f = await seedCompany();
    const summaries = projectHermesSummaryService(db);
    const projectId = randomUUID();
    await db.insert(projects).values({ id: projectId, companyId: f.companyId, name: "MON-1343 fixture project" });
    const project = { id: projectId, companyId: f.companyId, leadAgentId: f.agentId };
    const result = await summaries.generate(project, { agentId: f.agentId });
    const [generationIssue] = await db.select().from(issues).where(eq(issues.id, result.generatingIssue!.id));

    expect(generationIssue.hiddenAt).not.toBeNull();
    expect(generationIssue.dispatchWhileHidden).toBe(true);

    const recovery = recoveryService(db, { enqueueWakeup: async () => ({ id: randomUUID() }) as never, scheduleRecoveryRetry: async () => null });
    const suspectIds = (await recovery.assignedWork.listSuspects({ companyId: f.companyId }, null, 50)).map(row => row.id);
    expect(suspectIds).toContain(generationIssue.id);
  }, 60_000);
});
