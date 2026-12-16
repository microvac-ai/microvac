import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agents, companies, createDb, heartbeatRuns } from "@paperclipai/db";
import { eq } from "drizzle-orm";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { AgentRunSlotsFull, assertAgentRunSlotFree, InstanceRunSlotsFull, SecondaryRunNotAdmitted } from "./run-slot-admission.js";
import {
  evaluateSecondaryRunAdmission,
  nextSecondaryRunWakeAt,
  quotaSnapshotVerdict,
  SECONDARY_RUN_FREE_SLOT_MS,
  SECONDARY_RUN_QUOTA_MAX_AGE_MS,
  type SecondaryRunQuotaGate,
} from "./secondary-run-admission.js";
import { parseHeartbeatPolicy } from "./timer-policy.js";

const support = await getEmbeddedPostgresTestSupport();
const now = new Date("2026-12-12T10:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const quotaOk: SecondaryRunQuotaGate = () => ({ admissible: true });

describe("quotaSnapshotVerdict (MON-1574)", () => {
  const fresh = new Date(now.getTime() - 60_000);
  it("admits only when every window is strictly under 70 % and the reading is fresh", () => {
    expect(quotaSnapshotVerdict({ fetchedAt: fresh, windows: [{ usedPercent: 10 }, { usedPercent: 69.9 }] }, now))
      .toEqual({ admissible: true });
    expect(quotaSnapshotVerdict({ fetchedAt: fresh, windows: [{ usedPercent: 10 }, { usedPercent: 70 }] }, now))
      .toEqual({ admissible: false, reason: "quota_at_or_over_threshold" });
  });
  it("fails closed on a missing, empty, malformed or stale reading", () => {
    expect(quotaSnapshotVerdict(null, now)).toEqual({ admissible: false, reason: "quota_unknown" });
    expect(quotaSnapshotVerdict({ fetchedAt: fresh, windows: [] }, now)).toEqual({ admissible: false, reason: "quota_unknown" });
    expect(quotaSnapshotVerdict({ fetchedAt: fresh, windows: [{ usedPercent: Number.NaN }] }, now))
      .toEqual({ admissible: false, reason: "quota_unknown" });
    expect(quotaSnapshotVerdict({ fetchedAt: new Date(now.getTime() - SECONDARY_RUN_QUOTA_MAX_AGE_MS - 1), windows: [{ usedPercent: 1 }] }, now))
      .toEqual({ admissible: false, reason: "quota_stale" });
    expect(quotaSnapshotVerdict({ fetchedAt: new Date(now.getTime() + 60_000), windows: [{ usedPercent: 1 }] }, now))
      .toEqual({ admissible: false, reason: "quota_stale" });
  });
});

describe("maxSecondaryRuns policy (MON-1574)", () => {
  const policy = (heartbeat: Record<string, unknown>, adapterType = "hermes_local", adapterConfig: Record<string, unknown> = {}) =>
    parseHeartbeatPolicy({ runtimeConfig: { heartbeat }, adapterType, adapterConfig } as unknown as typeof agents.$inferSelect).maxSecondaryRuns;
  it("is opt-in, an integer between 0 and 50", () => {
    expect(policy({})).toBe(0);
    expect(policy({ maxSecondaryRuns: 2.7 })).toBe(2);
    expect(policy({ maxSecondaryRuns: -3 })).toBe(0);
    expect(policy({ maxSecondaryRuns: 500 })).toBe(50);
    expect(policy({ maxSecondaryRuns: 2 }, "paperclip_runner", { provider: "muse" })).toBe(0);
  });
});

(support.supported ? describe : describe.skip)("secondary run admission (MON-1574)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let companyId: string;
  const previousCap = process.env.MICROVAC_MAX_CONCURRENT_RUNS;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("secondary-run-admission-");
    db = createDb(database.connectionString);
  }, 60_000);
  afterAll(async () => { await database?.cleanup(); });
  beforeEach(async () => {
    await db.delete(heartbeatRuns);
    companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Admission", issuePrefix: `A${companyId.slice(0, 6)}` });
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "4";
  });
  afterEach(() => {
    if (previousCap === undefined) delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    else process.env.MICROVAC_MAX_CONCURRENT_RUNS = previousCap;
  });

  async function agent(name: string, heartbeat: Record<string, unknown> = { maxConcurrentRuns: 1, maxSecondaryRuns: 1 }, status = "idle") {
    const id = randomUUID();
    await db.insert(agents).values({ id, companyId, name, adapterType: "hermes_local", adapterConfig: {}, status,
      runtimeConfig: { heartbeat } });
    return id;
  }
  async function running(agentId: string, startedMinutesAgo: number, slotClass: "primary" | "secondary" = "primary") {
    const id = randomUUID();
    await db.insert(heartbeatRuns).values({ id, companyId, agentId, status: "running", contextSnapshot: {}, slotClass,
      startedAt: minutesAgo(startedMinutesAgo), createdAt: minutesAgo(startedMinutesAgo) });
    return id;
  }
  async function finished(agentId: string, startedMinutesAgo: number, finishedMinutesAgo: number) {
    await db.insert(heartbeatRuns).values({ id: randomUUID(), companyId, agentId, status: "succeeded", contextSnapshot: {},
      startedAt: minutesAgo(startedMinutesAgo), finishedAt: minutesAgo(finishedMinutesAgo),
      createdAt: minutesAgo(startedMinutesAgo), updatedAt: minutesAgo(finishedMinutesAgo) });
  }
  async function queued(agentId: string) {
    const [run] = await db.insert(heartbeatRuns).values({ id: randomUUID(), companyId, agentId, status: "queued",
      createdAt: now, contextSnapshot: {} }).returning();
    return run!;
  }
  const claim = (run: typeof heartbeatRuns.$inferSelect, quota: SecondaryRunQuotaGate = quotaOk) =>
    db.transaction(tx => assertAgentRunSlotFree(tx, run, { now, quota }));
  async function refusal(promise: Promise<unknown>) {
    const error = await promise.then(() => null, (err: unknown) => err);
    expect(error).toBeInstanceOf(SecondaryRunNotAdmitted);
    expect(error).not.toBeInstanceOf(InstanceRunSlotsFull);
    return error as SecondaryRunNotAdmitted;
  }

  it("admits a primary run while the agent has a free primary slot", async () => {
    const a = await agent("A");
    await expect(claim(await queued(a))).resolves.toBe("primary");
  });

  it("admits a secondary run when the primaries are full and every condition holds", async () => {
    const a = await agent("A");
    await running(a, 30);
    await expect(claim(await queued(a))).resolves.toBe("secondary");
  });

  it("keeps the old refusal when the agent configures no secondary run", async () => {
    const a = await agent("A", { maxConcurrentRuns: 1 });
    await running(a, 30);
    const error = await claim(await queued(a)).then(() => null, (err: unknown) => err);
    expect(error).toBeInstanceOf(AgentRunSlotsFull);
    expect(error).not.toBeInstanceOf(SecondaryRunNotAdmitted);
  });

  it("requires a configured instance cap", async () => {
    delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    const a = await agent("A");
    await running(a, 30);
    expect((await refusal(claim(await queued(a)))).reason).toBe("instance_cap_unset");
  });

  it("refuses beyond the agent's secondary cap", async () => {
    const a = await agent("A");
    await running(a, 30);
    await running(a, 20, "secondary");
    expect((await refusal(claim(await queued(a)))).reason).toBe("secondary_cap_reached");
  });

  it("refuses on a full instance without asking any run to yield", async () => {
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "2";
    const a = await agent("A");
    const b = await agent("B");
    await running(a, 30);
    await running(b, 30);
    expect((await refusal(claim(await queued(a)))).reason).toBe("instance_full");
  });

  it("refuses a slot freed less than 5 minutes ago and names when it becomes eligible", async () => {
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "2";
    const a = await agent("A");
    const b = await agent("B");
    await running(a, 30);
    await finished(b, 40, 2);
    const error = await refusal(claim(await queued(a)));
    expect(error.reason).toBe("slot_not_free_long_enough");
    expect(error.eligibleAt?.toISOString()).toBe(new Date(minutesAgo(2).getTime() + SECONDARY_RUN_FREE_SLOT_MS).toISOString());
  });

  it("admits once the slot has stayed free for 5 minutes", async () => {
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "2";
    const a = await agent("A");
    const b = await agent("B");
    await running(a, 30);
    await finished(b, 40, 6);
    await expect(claim(await queued(a))).resolves.toBe("secondary");
  });

  it("ignores a recent run end that never left the instance at its cap", async () => {
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "3";
    const a = await agent("A");
    const b = await agent("B");
    await running(a, 30);
    await finished(b, 40, 1);
    await expect(claim(await queued(a))).resolves.toBe("secondary");
  });

  it("lets a primary run of another agent go first", async () => {
    const a = await agent("A");
    const b = await agent("B");
    await running(a, 30);
    await queued(b);
    expect((await refusal(claim(await queued(a)))).reason).toBe("primary_waiting");
  });

  it("does not wait on a paused agent's queued run", async () => {
    const a = await agent("A");
    const paused = await agent("P", { maxConcurrentRuns: 1 }, "paused");
    await running(a, 30);
    await queued(paused);
    await expect(claim(await queued(a))).resolves.toBe("secondary");
  });

  it("does not let a running secondary hold its agent's primary slot", async () => {
    const a = await agent("A");
    await running(a, 20, "secondary");
    await expect(claim(await queued(a))).resolves.toBe("primary");
  });

  it("fails closed without a quota source, and on a refused quota", async () => {
    const a = await agent("A");
    await running(a, 30);
    const run = await queued(a);
    expect((await refusal(db.transaction(tx => assertAgentRunSlotFree(tx, run, { now })))).reason).toBe("quota_unknown");
    expect((await refusal(claim(run, () => ({ admissible: false, reason: "quota_at_or_over_threshold" })))).reason)
      .toBe("quota_at_or_over_threshold");
  });

  it("evaluates a queued line with no run to exclude, as the waiting-reason projection does", async () => {
    const a = await agent("A");
    await running(a, 30);
    await running(a, 20, "secondary");
    const run = await queued(a);
    const [row] = await db.select().from(agents).where(eq(agents.id, a));
    await expect(evaluateSecondaryRunAdmission(db, {
      runId: run.id, agent: row!, secondaryLimit: 1, instanceLimit: 4, excluding: [], now, quota: quotaOk,
    })).resolves.toEqual({ admitted: false, reason: "secondary_cap_reached" });
  });

  it("admits one secondary run when two claims race for the last free slot", async () => {
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "2";
    const a = await agent("A", { maxConcurrentRuns: 1, maxSecondaryRuns: 2 });
    await running(a, 30);
    const runs = [await queued(a), await queued(a)];
    const outcomes = await Promise.allSettled(runs.map(run => db.transaction(async tx => {
      const slotClass = await assertAgentRunSlotFree(tx, run, { now, quota: quotaOk });
      await tx.update(heartbeatRuns).set({ status: "running", slotClass, startedAt: now }).where(eq(heartbeatRuns.id, run.id));
      return slotClass;
    })));
    expect(outcomes.filter(o => o.status === "fulfilled").map(o => (o as PromiseFulfilledResult<string>).value)).toEqual(["secondary"]);
    const rejected = outcomes.find(o => o.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(SecondaryRunNotAdmitted);
    expect((rejected.reason as SecondaryRunNotAdmitted).reason).toBe("instance_full");
  });
});

(support.supported ? describe : describe.skip)("nextSecondaryRunWakeAt (MON-1599)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let companyId: string;
  const previousCap = process.env.MICROVAC_MAX_CONCURRENT_RUNS;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("secondary-run-wake-");
    db = createDb(database.connectionString);
  }, 60_000);
  afterAll(async () => { await database?.cleanup(); });
  beforeEach(async () => {
    await db.delete(heartbeatRuns);
    companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Wake", issuePrefix: `W${companyId.slice(0, 6)}` });
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "2";
  });
  afterEach(() => {
    if (previousCap === undefined) delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    else process.env.MICROVAC_MAX_CONCURRENT_RUNS = previousCap;
  });

  async function agent(name: string, heartbeat: Record<string, unknown>) {
    const id = randomUUID();
    await db.insert(agents).values({ id, companyId, name, adapterType: "hermes_local", adapterConfig: {}, status: "idle",
      runtimeConfig: { heartbeat } });
    return id;
  }
  async function running(agentId: string, startedMinutesAgo: number) {
    await db.insert(heartbeatRuns).values({ id: randomUUID(), companyId, agentId, status: "running", contextSnapshot: {},
      slotClass: "primary", startedAt: minutesAgo(startedMinutesAgo), createdAt: minutesAgo(startedMinutesAgo) });
  }
  async function finished(agentId: string, startedMinutesAgo: number, finishedMinutesAgo: number) {
    await db.insert(heartbeatRuns).values({ id: randomUUID(), companyId, agentId, status: "succeeded", contextSnapshot: {},
      startedAt: minutesAgo(startedMinutesAgo), finishedAt: minutesAgo(finishedMinutesAgo),
      createdAt: minutesAgo(startedMinutesAgo), updatedAt: minutesAgo(finishedMinutesAgo) });
  }
  async function queued(agentId: string) {
    await db.insert(heartbeatRuns).values({ id: randomUUID(), companyId, agentId, status: "queued", createdAt: now, contextSnapshot: {} });
  }

  it("is null without a configured instance cap", async () => {
    delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    const a = await agent("A", { maxConcurrentRuns: 1, maxSecondaryRuns: 1 });
    await running(a, 30);
    await finished(await agent("B", { maxConcurrentRuns: 1 }), 40, 2);
    await queued(a);
    expect(await nextSecondaryRunWakeAt(db, now)).toBeNull();
  });

  it("is null when no queued run's agent has a secondary slot to use", async () => {
    const a = await agent("A", { maxConcurrentRuns: 1 });
    await running(a, 30);
    await finished(await agent("B", { maxConcurrentRuns: 1 }), 40, 2);
    await queued(a);
    expect(await nextSecondaryRunWakeAt(db, now)).toBeNull();
  });

  it("is null once the free-slot window has fully elapsed", async () => {
    const a = await agent("A", { maxConcurrentRuns: 1, maxSecondaryRuns: 1 });
    await running(a, 30);
    await finished(await agent("B", { maxConcurrentRuns: 1 }), 40, 6);
    await queued(a);
    expect(await nextSecondaryRunWakeAt(db, now)).toBeNull();
  });

  it("names the eligibleAt of the last slot to free, for a waiting secondary candidate", async () => {
    const a = await agent("A", { maxConcurrentRuns: 1, maxSecondaryRuns: 1 });
    await running(a, 30);
    await finished(await agent("B", { maxConcurrentRuns: 1 }), 40, 2);
    await queued(a);
    expect((await nextSecondaryRunWakeAt(db, now))?.toISOString())
      .toBe(new Date(minutesAgo(2).getTime() + SECONDARY_RUN_FREE_SLOT_MS).toISOString());
  });
});
