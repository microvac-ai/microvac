import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type Db,
  agents,
  budgetPolicies,
  companies,
  companyMemberships,
  createDb,
  heartbeatRuns,
  toolConnections,
} from "@paperclipai/db";
import { startEmbeddedPostgresTestDatabase } from "@paperclipai/db/test-embedded-postgres";
import { aiConnectionService } from "../ai-connections.js";
import { probeAndPersistAccount } from "../ai-connection-quota-collector.js";
import {
  agentQuotaReadings,
  createQuotaBudgetWait,
  effectiveQuotaThresholds,
  quotaBudgetVerdict,
  type QuotaBudgetReading,
  type QuotaBudgetThresholds,
} from "./quota-budget-admission.js";

let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: Db;

beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("paperclip-quota-budget-admission-");
  db = createDb(database.connectionString);
}, 90_000);
afterAll(async () => {
  await database?.cleanup();
});

async function makeFixture() {
  const companyId = randomUUID();
  const agentId = randomUUID();
  await db.insert(companies).values({ id: companyId, name: `Quota budget fixture ${companyId}`, issuePrefix: companyId.slice(0, 4).toUpperCase() });
  await db.insert(companyMemberships).values({ companyId, principalId: "alice", principalType: "user", status: "active", membershipRole: "member" });
  await db.insert(agents).values({ id: agentId, companyId, name: "Budgeted agent", adapterType: "claude_local", status: "idle", adapterConfig: {} });
  return { companyId, agentId };
}

async function makeAnthropicSubscriptionConnection(companyId: string, agentId: string, uidSuffix: string) {
  const account = await aiConnectionService(db).save(
    companyId, "alice",
    { provider: "anthropic", method: "api_key", ownership: "shared", name: `Quota budget fixture ${uidSuffix}`, apiKey: "fixture-key", allAgents: false, agentIds: [agentId] } as never,
    `fixture-cred-${uidSuffix}`,
  );
  await db.update(toolConnections).set({ config: sql`jsonb_set(${toolConnections.config}, '{ai,method}', '"subscription"')` }).where(eq(toolConnections.id, account.connectionId));
  return account;
}

async function makePolicy(companyId: string, scopeType: "company" | "agent", scopeId: string, windowKind: "quota_5h" | "quota_weekly", amount: number) {
  await db.insert(budgetPolicies).values({ companyId, scopeType, scopeId, metric: "quota_percent", windowKind, amount });
}

describe("quotaBudgetVerdict (MON-1660 AC1/2/3/6)", () => {
  const now = new Date("2026-12-13T10:00:00Z");
  const fresh: QuotaBudgetReading = { windowKind: "quota_5h", usedPercent: 10, observedAt: new Date(now.getTime() - 60_000), resetsAt: new Date(now.getTime() + 3_600_000) };

  it("admits when no quota budget is configured at all (AC6: nothing to check here)", () => {
    expect(quotaBudgetVerdict({ thresholds: new Map(), readings: [], now })).toEqual({ admissible: true });
  });

  it("admits strictly under the threshold (AC1)", () => {
    const thresholds: QuotaBudgetThresholds = new Map([["quota_5h", 80]]);
    expect(quotaBudgetVerdict({ thresholds, readings: [fresh], now })).toEqual({ admissible: true });
  });

  it("holds at or over the threshold, reporting the window's reset (AC2)", () => {
    const thresholds: QuotaBudgetThresholds = new Map([["quota_5h", 80]]);
    const atThreshold: QuotaBudgetReading = { ...fresh, usedPercent: 80 };
    expect(quotaBudgetVerdict({ thresholds, readings: [atThreshold], now }))
      .toEqual({ admissible: false, reason: "quota_budget_at_threshold", windowKind: "quota_5h", resetsAt: atThreshold.resetsAt });
  });

  it("fails closed on a missing reading, even when another thresholded window would pass (AC3)", () => {
    const thresholds: QuotaBudgetThresholds = new Map([["quota_5h", 80], ["quota_weekly", 60]]);
    expect(quotaBudgetVerdict({ thresholds, readings: [fresh], now })) // no quota_weekly reading
      .toEqual({ admissible: false, reason: "quota_budget_unknown" });
  });

  it("fails closed on a stale reading (AC3)", () => {
    const thresholds: QuotaBudgetThresholds = new Map([["quota_5h", 80]]);
    const stale: QuotaBudgetReading = { ...fresh, observedAt: new Date(now.getTime() - 20 * 60_000) };
    expect(quotaBudgetVerdict({ thresholds, readings: [stale], now, staleMs: 10 * 60_000 }))
      .toEqual({ admissible: false, reason: "quota_budget_stale" });
  });

  it("treats an over-threshold reading with no reported reset as unknown rather than waiting forever", () => {
    const thresholds: QuotaBudgetThresholds = new Map([["quota_5h", 80]]);
    const noReset: QuotaBudgetReading = { ...fresh, usedPercent: 90, resetsAt: null };
    expect(quotaBudgetVerdict({ thresholds, readings: [noReset], now }))
      .toEqual({ admissible: false, reason: "quota_budget_unknown" });
  });

  it("reports the soonest reset among several over-threshold windows", () => {
    const thresholds: QuotaBudgetThresholds = new Map([["quota_5h", 80], ["quota_weekly", 60]]);
    const soon: QuotaBudgetReading = { windowKind: "quota_5h", usedPercent: 85, observedAt: fresh.observedAt, resetsAt: new Date(now.getTime() + 60_000) };
    const later: QuotaBudgetReading = { windowKind: "quota_weekly", usedPercent: 90, observedAt: fresh.observedAt, resetsAt: new Date(now.getTime() + 600_000) };
    expect(quotaBudgetVerdict({ thresholds, readings: [soon, later], now }))
      .toEqual({ admissible: false, reason: "quota_budget_at_threshold", windowKind: "quota_5h", resetsAt: soon.resetsAt });
  });
});

describe("effectiveQuotaThresholds (MON-1660)", () => {
  it("falls back to the company default and lets an agent override replace it per window", async () => {
    const { companyId, agentId } = await makeFixture();
    expect(await effectiveQuotaThresholds(db, companyId, agentId)).toEqual(new Map());

    await makePolicy(companyId, "company", companyId, "quota_5h", 80);
    expect(await effectiveQuotaThresholds(db, companyId, agentId)).toEqual(new Map([["quota_5h", 80]]));

    await makePolicy(companyId, "agent", agentId, "quota_5h", 60);
    await makePolicy(companyId, "company", companyId, "quota_weekly", 50);
    expect(await effectiveQuotaThresholds(db, companyId, agentId)).toEqual(new Map([["quota_5h", 60], ["quota_weekly", 50]]));
  });

  it("ignores a billed_cents budget policy (AC6: dollar and quota budgets are independent configuration)", async () => {
    const { companyId, agentId } = await makeFixture();
    await db.insert(budgetPolicies).values({ companyId, scopeType: "company", scopeId: companyId, metric: "billed_cents", windowKind: "calendar_month_utc", amount: 1000 });
    expect(await effectiveQuotaThresholds(db, companyId, agentId)).toEqual(new Map());
  });
});

describe("agentQuotaReadings (MON-1660)", () => {
  it("reads the agent's linked account's last persisted window readings", async () => {
    const { companyId, agentId } = await makeFixture();
    await makePolicy(companyId, "agent", agentId, "quota_5h", 70);
    const { connectionId, grantId } = await makeAnthropicSubscriptionConnection(companyId, agentId, "readings");
    const now = new Date("2026-01-01T00:00:00Z");
    const probeSpy = vi.spyOn(await import("../ai-connection-usage.js"), "probeAiConnectionUsage").mockResolvedValue({
      status: "ok", checkedAt: now.toISOString(), source: "fixture", planType: null, overage: { available: false },
      limits: [{ id: "5h", scope: null, windowDurationSeconds: 18_000, usedPercent: 42, remainingPercent: 58, limitReached: false, resetsAt: "2026-01-01T05:00:00Z" }],
    } as never);
    await probeAndPersistAccount(db, { companyId, connectionId, grantId }, now);
    probeSpy.mockRestore();

    const readings = await agentQuotaReadings(db, agentId);
    expect(readings).toEqual([{ windowKind: "quota_5h", usedPercent: 42, observedAt: now, resetsAt: new Date("2026-01-01T05:00:00Z") }]);
  });

  it("returns no readings for an agent with no quota-thresholded linked account", async () => {
    const { agentId } = await makeFixture();
    expect(await agentQuotaReadings(db, agentId)).toEqual([]);
  });
});

describe("deferRunForQuotaBudget (MON-1660 AC1/2/3)", () => {
  async function seedRun(companyId: string, agentId: string, overrides: Partial<typeof heartbeatRuns.$inferInsert> = {}) {
    const [run] = await db.insert(heartbeatRuns).values({
      companyId, agentId, status: "running", invocationSource: "automation", triggerDetail: "system", ...overrides,
    }).returning();
    return run;
  }

  function makeDeps() {
    return {
      setRunStatusIfRunning: vi.fn(async (_id: string, _status: "cancelled", _patch: unknown) => ({ updated: true, run: undefined })),
      setWakeupStatus: vi.fn(async () => undefined),
      appendRunEvent: vi.fn(async () => undefined),
      scheduleBoundedRetryForRun: vi.fn(async () => ({ outcome: "scheduled" })),
      releaseIssueExecutionAndPromote: vi.fn(async () => undefined),
      finalizeAgentStatus: vi.fn(async () => undefined),
    };
  }

  it("does not defer a run whose agent has no quota budget configured (AC6)", async () => {
    const { companyId, agentId } = await makeFixture();
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
    const run = await seedRun(companyId, agentId);
    const deps = makeDeps();
    const deferred = await createQuotaBudgetWait(db, deps).deferRunForQuotaBudget(run, agent, { resumingAdmittedRun: false, conversation: false });
    expect(deferred).toBe(false);
    expect(deps.setRunStatusIfRunning).not.toHaveBeenCalled();
  });

  it("defers with a fail-closed reason when the agent has a threshold but no reading at all (AC3)", async () => {
    const { companyId, agentId } = await makeFixture();
    await makePolicy(companyId, "agent", agentId, "quota_5h", 70);
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
    const run = await seedRun(companyId, agentId);
    const deps = makeDeps();
    const deferred = await createQuotaBudgetWait(db, deps).deferRunForQuotaBudget(run, agent, { resumingAdmittedRun: false, conversation: false });
    expect(deferred).toBe(true);
    const [, , patch] = deps.setRunStatusIfRunning.mock.calls[0] as unknown as [string, string, { errorCode: string; error: string; resultJson: Record<string, unknown> }];
    expect(patch.errorCode).toBe("quota_budget_wait");
    expect((patch.resultJson.quotaBudgetWait as Record<string, unknown>).reason).toBe("quota_budget_unknown");
    expect(patch.error).toMatch(/fail-closed/);
  });

  it("defers until the window's reset once usage reaches the threshold (AC2), and does not defer under it (AC1)", async () => {
    const { companyId, agentId } = await makeFixture();
    await makePolicy(companyId, "agent", agentId, "quota_5h", 70);
    const { connectionId, grantId } = await makeAnthropicSubscriptionConnection(companyId, agentId, "verdict");
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
    // Real wall-clock time: deferRunForQuotaBudget reads Date.now() internally
    // (not an injectable clock), so the persisted reading must stay fresh
    // against it rather than a fixed, possibly stale, date.
    const now = new Date();
    const resetsAt = new Date(now.getTime() + 5 * 3_600_000);

    const probeModule = await import("../ai-connection-usage.js");
    const underSpy = vi.spyOn(probeModule, "probeAiConnectionUsage").mockResolvedValueOnce({
      status: "ok", checkedAt: now.toISOString(), source: "fixture", planType: null, overage: { available: false },
      limits: [{ id: "5h", scope: null, windowDurationSeconds: 18_000, usedPercent: 50, remainingPercent: 50, limitReached: false, resetsAt: resetsAt.toISOString() }],
    } as never);
    await probeAndPersistAccount(db, { companyId, connectionId, grantId }, now);
    underSpy.mockRestore();

    const runUnder = await seedRun(companyId, agentId);
    const depsUnder = makeDeps();
    expect(await createQuotaBudgetWait(db, depsUnder).deferRunForQuotaBudget(runUnder, agent, { resumingAdmittedRun: false, conversation: false })).toBe(false);

    const over = new Date();
    const overSpy = vi.spyOn(probeModule, "probeAiConnectionUsage").mockResolvedValueOnce({
      status: "ok", checkedAt: over.toISOString(), source: "fixture", planType: null, overage: { available: false },
      limits: [{ id: "5h", scope: null, windowDurationSeconds: 18_000, usedPercent: 70, remainingPercent: 30, limitReached: false, resetsAt: resetsAt.toISOString() }],
    } as never);
    await probeAndPersistAccount(db, { companyId, connectionId, grantId }, over);
    overSpy.mockRestore();

    const runOver = await seedRun(companyId, agentId);
    const depsOver = makeDeps();
    const deferred = await createQuotaBudgetWait(db, depsOver).deferRunForQuotaBudget(runOver, agent, { resumingAdmittedRun: false, conversation: false });
    expect(deferred).toBe(true);
    const [, , patch] = depsOver.setRunStatusIfRunning.mock.calls[0] as unknown as [string, string, { resultJson: Record<string, unknown> }];
    expect((patch.resultJson.quotaBudgetWait as Record<string, unknown>).reason).toBe("quota_budget_at_threshold");
    expect((patch.resultJson.quotaBudgetWait as Record<string, unknown>).resetsAt).toBe(resetsAt.toISOString());
    expect(depsOver.scheduleBoundedRetryForRun).toHaveBeenCalledWith(
      expect.anything(), agent,
      expect.objectContaining({ retryReason: "ai_connection_pool_wait" }),
    );
  });

  it("never defers a router-mode agent (left to router-time quota filtering)", async () => {
    const { companyId, agentId } = await makeFixture();
    await makePolicy(companyId, "agent", agentId, "quota_5h", 70);
    await db.update(agents).set({ runtimeConfig: { aiConnection: { mode: "router", poolId: randomUUID() } } }).where(eq(agents.id, agentId));
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
    const run = await seedRun(companyId, agentId);
    const deps = makeDeps();
    expect(await createQuotaBudgetWait(db, deps).deferRunForQuotaBudget(run, agent, { resumingAdmittedRun: false, conversation: false })).toBe(false);
    expect(deps.setRunStatusIfRunning).not.toHaveBeenCalled();
  });

  it("never defers a resuming or conversational run (the run in progress is not interrupted)", async () => {
    const { companyId, agentId } = await makeFixture();
    await makePolicy(companyId, "agent", agentId, "quota_5h", 70);
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
    const run = await seedRun(companyId, agentId);
    const deps = makeDeps();
    expect(await createQuotaBudgetWait(db, deps).deferRunForQuotaBudget(run, agent, { resumingAdmittedRun: true, conversation: false })).toBe(false);
    expect(await createQuotaBudgetWait(db, deps).deferRunForQuotaBudget(run, agent, { resumingAdmittedRun: false, conversation: true })).toBe(false);
    expect(deps.setRunStatusIfRunning).not.toHaveBeenCalled();
  });
});
