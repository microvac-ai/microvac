import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  type Db,
  agents,
  aiAccountQuotaReadings,
  budgetPolicies,
  companies,
  companyMemberships,
  createDb,
  toolConnections,
} from "@paperclipai/db";
import { startEmbeddedPostgresTestDatabase } from "@paperclipai/db/test-embedded-postgres";
import { aiConnectionService } from "../services/ai-connections.js";
import * as usageModule from "../services/ai-connection-usage.js";
import {
  buildQuotaGate,
  collectQuotaReadings,
  linkedQuotaAccounts,
  nextQuotaCollectionAt,
  probeAndPersistAccount,
  quotaCollectorIntervalMs,
  quotaReadingIsStale,
  windowKindForDuration,
} from "../services/ai-connection-quota-collector.js";
import { currentSecondaryRunQuotaGate } from "../services/heartbeat/secondary-run-admission.js";
import {
  recordCessionCoordinatorTick,
  resetCessionCoordinatorTickForTests,
} from "../services/heartbeat/secondary-run-activation-lock.js";
import { resetSecondaryRunQuotaSourcesForTests } from "../services/heartbeat/secondary-run-quota-sources.js";

let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: Db;

/**
 * A fresh company + 2 agents for one test, so its probes and policies never
 * leak into another test sharing the same embedded database.
 */
async function makeFixture() {
  const companyId = randomUUID();
  const concernedAgentId = randomUUID();
  const unconcernedAgentId = randomUUID();
  await db.insert(companies).values({ id: companyId, name: `Quota fixture ${companyId}`, issuePrefix: companyId.slice(0, 4).toUpperCase() });
  await db.insert(companyMemberships).values({ companyId, principalId: "alice", principalType: "user", status: "active", membershipRole: "member" });
  await db.insert(agents).values([
    { id: concernedAgentId, companyId, name: "Concerned", adapterType: "claude_local" },
    { id: unconcernedAgentId, companyId, name: "Unconcerned", adapterType: "claude_local" },
  ]);
  return { companyId, concernedAgentId, unconcernedAgentId };
}

async function makeAnthropicSubscriptionConnection(companyId: string, agentId: string, uidSuffix: string) {
  const service = aiConnectionService(db);
  const account = await service.save(
    companyId,
    "alice",
    {
      provider: "anthropic",
      method: "api_key",
      ownership: "shared",
      name: `Quota fixture ${uidSuffix}`,
      apiKey: "fixture-anthropic-key",
      allAgents: false,
      agentIds: [agentId],
    } as never,
    `fixture-cred-${uidSuffix}`,
  );
  // The fixture's provider credential is a plain API key; flip it to
  // "subscription" afterward so supportsAiConnectionUsage() admits it, the
  // way a real Claude subscription login would have recorded it.
  await db
    .update(toolConnections)
    .set({ config: sql`jsonb_set(${toolConnections.config}, '{ai,method}', '"subscription"')` })
    .where(eq(toolConnections.id, account.connectionId));
  return account;
}

async function makeQuotaPolicy(companyId: string, agentId: string) {
  await db.insert(budgetPolicies).values({
    companyId,
    scopeType: "agent",
    scopeId: agentId,
    metric: "quota_percent",
    windowKind: "quota_5h",
    amount: 70,
  });
}

beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("paperclip-quota-collector-");
  db = createDb(database.connectionString);
}, 90000);

afterAll(async () => {
  await database?.cleanup();
});

beforeEach(() => {
  resetSecondaryRunQuotaSourcesForTests();
  resetCessionCoordinatorTickForTests();
  vi.unstubAllEnvs();
});

// MON-1719: declared first, before any test writes a quota_percent policy to
// the shared embedded database.
describe("nextQuotaCollectionAt (MON-1719)", () => {
  it("is dormant while no active quota_percent policy exists, so an idle instance stays quiet", async () => {
    expect(await nextQuotaCollectionAt(db, 1_000)).toBeNull();
  });

  it("schedules the next pass one interval ahead once an active quota_percent policy exists", async () => {
    const { companyId, concernedAgentId } = await makeFixture();
    await makeQuotaPolicy(companyId, concernedAgentId);
    expect(await nextQuotaCollectionAt(db, 1_000)).toBe(1_000 + quotaCollectorIntervalMs());
  });
});

describe("windowKindForDuration", () => {
  it("classifies the ~5h and ~weekly account windows (MON-1659 AC1)", () => {
    expect(windowKindForDuration(18_000)).toBe("quota_5h");
    expect(windowKindForDuration(604_800)).toBe("quota_weekly");
    // Within 20% tolerance of the nominal duration.
    expect(windowKindForDuration(17_000)).toBe("quota_5h");
    expect(windowKindForDuration(650_000)).toBe("quota_weekly");
  });
  it("rejects a duration matching neither quota window", () => {
    expect(windowKindForDuration(2_592_000)).toBeNull(); // calendar month
    expect(windowKindForDuration(null)).toBeNull();
  });
});

describe("quotaReadingIsStale", () => {
  it("is fresh just under 10 minutes and stale just over (MON-1659 AC2)", () => {
    const observedAt = new Date("2026-01-01T00:00:00Z");
    expect(quotaReadingIsStale(observedAt, new Date(observedAt.getTime() + 9 * 60_000), 10 * 60_000)).toBe(false);
    expect(quotaReadingIsStale(observedAt, new Date(observedAt.getTime() + 11 * 60_000), 10 * 60_000)).toBe(true);
  });
});

describe("linkedQuotaAccounts (MON-1659 AC4)", () => {
  it("only links accounts belonging to an agent with an effective quota_percent threshold", async () => {
    const { companyId, concernedAgentId } = await makeFixture();
    const { connectionId, grantId } = await makeAnthropicSubscriptionConnection(companyId, concernedAgentId, "ac4");
    // No budget policy yet: the agent is not "concerned".
    expect((await linkedQuotaAccounts(db)).filter((l) => l.companyId === companyId)).toEqual([]);

    await makeQuotaPolicy(companyId, concernedAgentId);

    const links = (await linkedQuotaAccounts(db)).filter((l) => l.companyId === companyId);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ agentId: concernedAgentId, companyId, connectionId, grantId });
  });
});

describe("probeAndPersistAccount (MON-1659 AC1 / AC2)", () => {
  it("persists the 5h and weekly account-scope readings from a successful probe", async () => {
    const { companyId, concernedAgentId } = await makeFixture();
    const { connectionId, grantId } = await makeAnthropicSubscriptionConnection(companyId, concernedAgentId, "probe-ok");
    const probeSpy = vi.spyOn(usageModule, "probeAiConnectionUsage").mockResolvedValue({
      status: "ok",
      checkedAt: new Date().toISOString(),
      source: "fixture",
      planType: null,
      overage: { available: false },
      limits: [
        { id: "5h", scope: null, windowDurationSeconds: 18_000, usedPercent: 42, remainingPercent: 58, limitReached: false, resetsAt: "2026-01-01T05:00:00Z" },
        { id: "weekly", scope: null, windowDurationSeconds: 604_800, usedPercent: 10, remainingPercent: 90, limitReached: false, resetsAt: null },
      ],
    } as never);
    const now = new Date("2026-01-01T00:00:00Z");
    const outcome = await probeAndPersistAccount(db, { companyId, connectionId, grantId }, now);
    expect(outcome).toBe("persisted");
    probeSpy.mockRestore();

    const rows = await db
      .select()
      .from(aiAccountQuotaReadings)
      .where(eq(aiAccountQuotaReadings.connectionId, connectionId));
    const byWindow = Object.fromEntries(rows.map((r) => [r.windowKind, r]));
    expect(byWindow.quota_5h).toMatchObject({ usedPercent: 42, observedAt: now });
    expect(byWindow.quota_weekly).toMatchObject({ usedPercent: 10, observedAt: now });
  });

  it("marks a failed probe without moving observedAt, so the prior reading goes stale after 10 min", async () => {
    const { companyId, concernedAgentId } = await makeFixture();
    const { connectionId, grantId } = await makeAnthropicSubscriptionConnection(companyId, concernedAgentId, "probe-fail");
    const okSpy = vi.spyOn(usageModule, "probeAiConnectionUsage").mockResolvedValueOnce({
      status: "ok", checkedAt: new Date().toISOString(), source: "fixture", planType: null, overage: { available: false },
      limits: [{ id: "5h", scope: null, windowDurationSeconds: 18_000, usedPercent: 20, remainingPercent: 80, limitReached: false, resetsAt: null }],
    } as never);
    const t0 = new Date("2026-01-01T00:00:00Z");
    await probeAndPersistAccount(db, { companyId, connectionId, grantId }, t0);
    okSpy.mockRestore();

    const failSpy = vi.spyOn(usageModule, "probeAiConnectionUsage").mockResolvedValueOnce({
      status: "error", checkedAt: new Date().toISOString(), source: null, planType: null, overage: null, limits: [], errorCode: "provider_unavailable",
    } as never);
    const t1 = new Date(t0.getTime() + 15 * 60_000);
    const outcome = await probeAndPersistAccount(db, { companyId, connectionId, grantId }, t1);
    expect(outcome).toBe("failed");
    failSpy.mockRestore();

    const [row] = await db
      .select()
      .from(aiAccountQuotaReadings)
      .where(eq(aiAccountQuotaReadings.connectionId, connectionId));
    expect(row.observedAt).toEqual(t0); // unchanged by the failed probe
    expect(row.lastErrorCode).toBe("provider_unavailable");
    expect(quotaReadingIsStale(row.observedAt, t1)).toBe(true);
  });
});

describe("secondary-run admission gate wiring (MON-1659 AC3)", () => {
  /** Proves both MON-1601 prerequisites, so the gate reaches the collector's readings. */
  function openActivationLock(now: Date) {
    vi.stubEnv("PAPERCLIP_RUN_SLOTS", "4");
    vi.stubEnv("MICROVAC_MAX_CONCURRENT_RUNS", "4");
    recordCessionCoordinatorTick(now);
  }

  it("feeds the collector's persisted readings into the secondary-run quota gate", async () => {
    const { companyId, concernedAgentId, unconcernedAgentId } = await makeFixture();
    await makeAnthropicSubscriptionConnection(companyId, concernedAgentId, "gate");
    await makeQuotaPolicy(companyId, concernedAgentId);
    const probeSpy = vi.spyOn(usageModule, "probeAiConnectionUsage").mockResolvedValue({
      status: "ok", checkedAt: new Date().toISOString(), source: "fixture", planType: null, overage: { available: false },
      limits: [{ id: "5h", scope: null, windowDurationSeconds: 18_000, usedPercent: 90, remainingPercent: 10, limitReached: false, resetsAt: null }],
    } as never);
    const now = new Date("2026-01-01T00:00:00Z");
    const result = await collectQuotaReadings(db, now);
    probeSpy.mockRestore();

    expect(result.persisted).toBeGreaterThanOrEqual(1);
    openActivationLock(now);
    const gate = currentSecondaryRunQuotaGate();
    const verdict = gate({ id: concernedAgentId, companyId } as never, now);
    expect(verdict).toMatchObject({ admissible: false, reason: "quota_at_or_over_threshold" });
    // An agent the collector never probed stays fail-closed (unknown).
    expect(gate({ id: unconcernedAgentId, companyId } as never, now)).toMatchObject({ admissible: false, reason: "quota_unknown" });
  });

  it("keeps the MON-1601 activation lock closed after a collector pass (MON-1724)", async () => {
    const { companyId, concernedAgentId } = await makeFixture();
    await makeAnthropicSubscriptionConnection(companyId, concernedAgentId, "lock");
    await makeQuotaPolicy(companyId, concernedAgentId);
    const probeSpy = vi.spyOn(usageModule, "probeAiConnectionUsage").mockResolvedValue({
      status: "ok", checkedAt: new Date().toISOString(), source: "fixture", planType: null, overage: { available: false },
      limits: [{ id: "5h", scope: null, windowDurationSeconds: 18_000, usedPercent: 10, remainingPercent: 90, limitReached: false, resetsAt: null }],
    } as never);
    const now = new Date("2026-01-01T00:00:00Z");
    await collectQuotaReadings(db, now);
    probeSpy.mockRestore();
    vi.stubEnv("PAPERCLIP_RUN_SLOTS", "4");
    vi.stubEnv("MICROVAC_MAX_CONCURRENT_RUNS", "4");

    const agent = { id: concernedAgentId, companyId } as never;
    // The cession coordinator never ticked: a healthy quota alone must not admit a secondary run.
    expect(currentSecondaryRunQuotaGate()(agent, now)).toEqual({ admissible: false, reason: "quota_activation_locked" });
    recordCessionCoordinatorTick(now);
    expect(currentSecondaryRunQuotaGate()(agent, now)).toEqual({ admissible: true });
  });

  it("marks a gate reading stale once it ages past the staleness window", async () => {
    const agentId = randomUUID();
    const cache = new Map([[agentId, new Map([["quota_5h" as const, { usedPercent: 20, observedAt: new Date("2026-01-01T00:00:00Z") }]])]]);
    const gate = buildQuotaGate(cache);
    const verdict = gate({ id: agentId, companyId: randomUUID() } as never, new Date("2026-01-01T00:11:00Z"));
    expect(verdict).toMatchObject({ admissible: false, reason: "quota_stale" });
  });
});
