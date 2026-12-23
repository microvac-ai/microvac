import { agents, companies, costEvents, createDb, EMBEDDED_POSTGRES_TEST_TIMEOUT_MS, heartbeatRuns, issues } from "@paperclipai/db";
import type { Db } from "@paperclipai/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import {
  createHeartbeatTimerPolicy,
  heartbeatDailyCapFromTotals,
  instanceDailyTokenLimit,
  listAgentsAtDailyCapWithPendingWork,
  parseHeartbeatPolicy,
} from "./timer-policy.js";

// Daily token caps: subscription adapters record a 0 cost but still report
// tokens, so a token cap is the only daily ceiling that bounds them.
describe("daily token caps (pure)", () => {
  const policyWith = (heartbeat: Record<string, unknown>) =>
    parseHeartbeatPolicy({ runtimeConfig: { heartbeat }, adapterType: "process", adapterConfig: {} } as never);

  it("reads maxDailyTokens, null when absent", () => {
    expect(policyWith({ maxDailyTokens: 50_000 }).maxDailyTokens).toBe(50_000);
    expect(policyWith({}).maxDailyTokens).toBeNull();
  });

  it("blocks once the agent's tokens reach its cap", () => {
    const policy = policyWith({ maxDailyTokens: 1000 });
    expect(heartbeatDailyCapFromTotals(policy, { tokens: 999 })).toBeNull();
    expect(heartbeatDailyCapFromTotals(policy, { tokens: 1000 }))
      .toEqual({ reason: "heartbeat.daily_token_limit", observed: 1000, limit: 1000 });
  });

  it("blocks every agent once the instance total reaches the instance cap", () => {
    const policy = policyWith({});
    expect(heartbeatDailyCapFromTotals(policy, { instanceTokens: 7000 }, { instanceTokenLimit: 5000 }))
      .toEqual({ reason: "heartbeat.instance_daily_token_limit", observed: 5000, limit: 5000 });
    expect(heartbeatDailyCapFromTotals(policy, { instanceTokens: 5000 }, { instanceTokenLimit: null })).toBeNull();
  });

  it("parses MICROVAC_MAX_DAILY_TOKENS, unset/0/invalid meaning no cap", () => {
    expect(instanceDailyTokenLimit({ MICROVAC_MAX_DAILY_TOKENS: "2000000" })).toBe(2_000_000);
    expect(instanceDailyTokenLimit({})).toBeNull();
    expect(instanceDailyTokenLimit({ MICROVAC_MAX_DAILY_TOKENS: "0" })).toBeNull();
    expect(instanceDailyTokenLimit({ MICROVAC_MAX_DAILY_TOKENS: "lots" })).toBeNull();
  });
});

// MON-1670: an agent that hit its own daily run/cost cap while it still has
// assigned todo/in_progress work must surface exactly once per agent per UTC
// day, and must clear itself on reset or on a raised limit.
const external = resolveExternalTestDatabaseUrl("PAPERCLIP_TIMER_POLICY_TEST_DATABASE_URL");
const support = external ? { supported: true, reason: undefined } : await getEmbeddedPostgresTestSupport();
if (!support.supported) console.warn(`Skipping timer-policy database tests: ${support.reason}`);

describe.skipIf(!support.supported)("listAgentsAtDailyCapWithPendingWork", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | undefined;
  let db: Db;

  beforeAll(async () => {
    if (!external) database = await startEmbeddedPostgresTestDatabase("paperclip-timer-policy-daily-cap-alert");
    db = createDb(external ?? database!.connectionString, { maxConnections: 4 });
  }, EMBEDDED_POSTGRES_TEST_TIMEOUT_MS);

  afterAll(async () => {
    await db?.$client.end();
    await database?.cleanup();
  });

  beforeEach(async () => {
    await db.execute(sql`truncate table companies restart identity cascade`);
  });

  async function cappedAgentFixture(options: { maxDailyRuns?: number | null; maxDailyCostCents?: number | null } = {}) {
    const [company] = await db.insert(companies).values({ name: "Daily cap alert", issuePrefix: "DC" }).returning();
    const [agent] = await db.insert(agents).values({
      companyId: company.id, name: "Capped agent", status: "idle", adapterType: "process",
      runtimeConfig: { heartbeat: { enabled: true, intervalSec: 60,
        ...(options.maxDailyRuns !== undefined ? { maxDailyRuns: options.maxDailyRuns } : {}),
        ...(options.maxDailyCostCents !== undefined ? { maxDailyCostCents: options.maxDailyCostCents } : {}) } },
    }).returning();
    return { company, agent };
  }

  it("raises no alert when the agent has not reached its daily run limit", async () => {
    const { company, agent } = await cappedAgentFixture({ maxDailyRuns: 5 });
    await db.insert(issues).values({ companyId: company.id, title: "Still queued", status: "todo", assigneeAgentId: agent.id });
    await db.insert(heartbeatRuns).values({ companyId: company.id, agentId: agent.id, status: "succeeded", startedAt: new Date(), finishedAt: new Date() });
    expect(await listAgentsAtDailyCapWithPendingWork(db, company.id)).toEqual([]);
  });

  it("raises no alert when the agent is capped but has no pending todo/in_progress work", async () => {
    const { company, agent } = await cappedAgentFixture({ maxDailyRuns: 1 });
    await db.insert(heartbeatRuns).values({ companyId: company.id, agentId: agent.id, status: "succeeded", startedAt: new Date(), finishedAt: new Date() });
    // Only done/cancelled work: nothing is waiting on the human.
    await db.insert(issues).values({ companyId: company.id, title: "Already shipped", status: "done", assigneeAgentId: agent.id });
    expect(await listAgentsAtDailyCapWithPendingWork(db, company.id)).toEqual([]);
  });

  it("raises the alert once when the agent is capped with pending assigned work", async () => {
    const { company, agent } = await cappedAgentFixture({ maxDailyRuns: 1 });
    await db.insert(heartbeatRuns).values({ companyId: company.id, agentId: agent.id, status: "succeeded", startedAt: new Date(), finishedAt: new Date() });
    await db.insert(issues).values([
      { companyId: company.id, title: "Waiting ticket one", status: "todo", assigneeAgentId: agent.id },
      { companyId: company.id, title: "Waiting ticket two", status: "in_progress", assigneeAgentId: agent.id },
    ]);
    const now = new Date();
    const alerts = await listAgentsAtDailyCapWithPendingWork(db, company.id, now);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      agentId: agent.id, companyId: company.id, agentName: "Capped agent",
      reason: "heartbeat.daily_run_limit", observed: 1, limit: 1, pendingIssueCount: 2,
    });
    expect(alerts[0].resumesAt.toISOString()).toBe(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString(),
    );
    // Recomputing within the same day returns the exact same entry: the card
    // this backs is identified by (agentId, UTC day), never duplicated.
    const again = await listAgentsAtDailyCapWithPendingWork(db, company.id, now);
    expect(again).toEqual(alerts);
  });

  it("raises the cost-limit alert with its own reason", async () => {
    const { company, agent } = await cappedAgentFixture({ maxDailyCostCents: 100 });
    await db.insert(costEvents).values({ companyId: company.id, agentId: agent.id, provider: "test", model: "test", costCents: 150, occurredAt: new Date() });
    await db.insert(issues).values({ companyId: company.id, title: "Waiting ticket", status: "todo", assigneeAgentId: agent.id });
    const alerts = await listAgentsAtDailyCapWithPendingWork(db, company.id);
    expect(alerts).toMatchObject([{ agentId: agent.id, reason: "heartbeat.daily_cost_limit", observed: 150, limit: 100, pendingIssueCount: 1 }]);
  });

  it("clears the alert once the UTC day rolls over and the counter resets", async () => {
    const { company, agent } = await cappedAgentFixture({ maxDailyRuns: 1 });
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await db.insert(heartbeatRuns).values({ companyId: company.id, agentId: agent.id, status: "succeeded", startedAt: yesterday, finishedAt: yesterday });
    await db.insert(issues).values({ companyId: company.id, title: "Waiting ticket", status: "todo", assigneeAgentId: agent.id });
    expect(await listAgentsAtDailyCapWithPendingWork(db, company.id, yesterday)).toHaveLength(1);
    expect(await listAgentsAtDailyCapWithPendingWork(db, company.id, new Date())).toEqual([]);
  });

  it("clears the alert once the daily limit is raised past the observed total", async () => {
    const { company, agent } = await cappedAgentFixture({ maxDailyRuns: 1 });
    await db.insert(heartbeatRuns).values({ companyId: company.id, agentId: agent.id, status: "succeeded", startedAt: new Date(), finishedAt: new Date() });
    await db.insert(issues).values({ companyId: company.id, title: "Waiting ticket", status: "todo", assigneeAgentId: agent.id });
    expect(await listAgentsAtDailyCapWithPendingWork(db, company.id)).toHaveLength(1);
    await db.update(agents).set({ runtimeConfig: { heartbeat: { enabled: true, intervalSec: 60, maxDailyRuns: 5 } } }).where(sql`${agents.id} = ${agent.id}`);
    expect(await listAgentsAtDailyCapWithPendingWork(db, company.id)).toEqual([]);
  });

  describe("daily token caps at admission", () => {
    async function tokenAgent(heartbeat: Record<string, unknown>) {
      const [company] = await db.insert(companies).values({ name: "Token cap", issuePrefix: "TC" }).returning();
      const [agent] = await db.insert(agents).values({
        companyId: company.id, name: "Token agent", status: "idle", adapterType: "process", runtimeConfig: { heartbeat },
      }).returning();
      return { company, agent };
    }
    const spend = (companyId: string, agentId: string, tokens: { input: number; cached?: number; output: number }, occurredAt = new Date()) =>
      db.insert(costEvents).values({
        companyId, agentId, provider: "test", model: "test", costCents: 0, billingType: "subscription_included",
        inputTokens: tokens.input, cachedInputTokens: tokens.cached ?? 0, outputTokens: tokens.output, occurredAt,
      });

    it("blocks a subscription agent (0 cost) once uncached input + output reach maxDailyTokens", async () => {
      const { company, agent } = await tokenAgent({ maxDailyTokens: 1000 });
      const policy = createHeartbeatTimerPolicy(db);
      // Cache reads are excluded: 900 cached tokens do not count.
      await spend(company.id, agent.id, { input: 300, cached: 900, output: 200 });
      expect(await policy.getHeartbeatDailyCapBlock(agent, parseHeartbeatPolicy(agent))).toBeNull();
      await spend(company.id, agent.id, { input: 400, output: 100 });
      expect(await policy.getHeartbeatDailyCapBlock(agent, parseHeartbeatPolicy(agent)))
        .toEqual({ reason: "heartbeat.daily_token_limit", observed: 1000, limit: 1000 });
    });

    it("ignores yesterday's tokens", async () => {
      const { company, agent } = await tokenAgent({ maxDailyTokens: 1000 });
      await spend(company.id, agent.id, { input: 5000, output: 5000 }, new Date(Date.now() - 24 * 60 * 60 * 1000));
      expect(await createHeartbeatTimerPolicy(db).getHeartbeatDailyCapBlock(agent, parseHeartbeatPolicy(agent))).toBeNull();
    });

    it("blocks an uncapped agent once the whole instance reaches MICROVAC_MAX_DAILY_TOKENS", async () => {
      const { company, agent } = await tokenAgent({});
      const [other] = await db.insert(agents).values({
        companyId: company.id, name: "Big spender", status: "idle", adapterType: "process", runtimeConfig: {},
      }).returning();
      await spend(company.id, other.id, { input: 1500, output: 600 });
      const previous = process.env.MICROVAC_MAX_DAILY_TOKENS;
      try {
        delete process.env.MICROVAC_MAX_DAILY_TOKENS;
        expect(await createHeartbeatTimerPolicy(db).getHeartbeatDailyCapBlock(agent, parseHeartbeatPolicy(agent))).toBeNull();
        process.env.MICROVAC_MAX_DAILY_TOKENS = "2000";
        expect(await createHeartbeatTimerPolicy(db).getHeartbeatDailyCapBlock(agent, parseHeartbeatPolicy(agent)))
          // The instance total (2100) sums other companies' usage: only the limit is reported.
          .toEqual({ reason: "heartbeat.instance_daily_token_limit", observed: 2000, limit: 2000 });
      } finally {
        if (previous === undefined) delete process.env.MICROVAC_MAX_DAILY_TOKENS;
        else process.env.MICROVAC_MAX_DAILY_TOKENS = previous;
      }
    });

    it("raises the daily cap alert with the token reason", async () => {
      const { company, agent } = await tokenAgent({ enabled: true, intervalSec: 60, maxDailyTokens: 100 });
      await spend(company.id, agent.id, { input: 80, output: 40 });
      await db.insert(issues).values({ companyId: company.id, title: "Waiting ticket", status: "todo", assigneeAgentId: agent.id });
      expect(await listAgentsAtDailyCapWithPendingWork(db, company.id))
        .toMatchObject([{ agentId: agent.id, reason: "heartbeat.daily_token_limit", observed: 120, limit: 100, pendingIssueCount: 1 }]);
    });
  });
});
