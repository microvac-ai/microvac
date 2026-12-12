import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agents, companies, createDb, heartbeatRuns } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { assertAgentRunSlotFree, InstanceRunSlotsFull } from "./run-slot-admission.js";
import { requestSecondaryRunYield, SECONDARY_RUN_YIELD_GRACE_MS } from "./secondary-run-yield.js";

const support = await getEmbeddedPostgresTestSupport();
const now = new Date("2026-12-12T10:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

(support.supported ? describe : describe.skip)("a secondary run yields its slot to a waiting primary run (MON-1573)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let companyId: string;
  const previousCap = process.env.MICROVAC_MAX_CONCURRENT_RUNS;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("secondary-run-yield-");
    db = createDb(database.connectionString);
  }, 60_000);
  afterAll(async () => { await database?.cleanup(); });
  beforeEach(async () => {
    await db.delete(heartbeatRuns);
    companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Yield", issuePrefix: `Y${companyId.slice(0, 6)}` });
  });
  afterEach(() => {
    if (previousCap === undefined) delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    else process.env.MICROVAC_MAX_CONCURRENT_RUNS = previousCap;
  });

  async function agent(name: string) {
    const id = randomUUID();
    await db.insert(agents).values({ id, companyId, name, adapterType: "hermes_local", adapterConfig: {},
      runtimeConfig: { heartbeat: { maxConcurrentRuns: 2 } } });
    return id;
  }
  async function running(agentId: string, startedMinutesAgo: number, slotClass?: "primary" | "secondary") {
    const id = randomUUID();
    await db.insert(heartbeatRuns).values({ id, companyId, agentId, status: "running", contextSnapshot: {},
      startedAt: minutesAgo(startedMinutesAgo), createdAt: minutesAgo(startedMinutesAgo), ...(slotClass ? { slotClass } : {}) });
    return id;
  }
  async function queued(agentId: string, slotClass: "primary" | "secondary" = "primary") {
    const [run] = await db.insert(heartbeatRuns).values({ id: randomUUID(), companyId, agentId, status: "queued",
      slotClass, createdAt: now, contextSnapshot: {} }).returning();
    return run!;
  }
  async function yieldState(id: string) {
    const [row] = await db.select({ requestedAt: heartbeatRuns.yieldRequestedAt, deadlineAt: heartbeatRuns.yieldDeadlineAt,
      slotClass: heartbeatRuns.slotClass }).from(heartbeatRuns).where(eq(heartbeatRuns.id, id));
    return row!;
  }

  it("stays inactive while no secondary run exists: primary and historical runs are never asked to yield", async () => {
    const a = await agent("A");
    const historical = await running(a, 30);
    const primary = await running(a, 5, "primary");
    const waiting = await queued(await agent("B"));

    expect(await requestSecondaryRunYield(db, waiting, now)).toBeNull();
    expect(await yieldState(historical)).toEqual({ requestedAt: null, deadlineAt: null, slotClass: "primary" });
    expect(await yieldState(primary)).toEqual({ requestedAt: null, deadlineAt: null, slotClass: "primary" });
  });

  it("persists the request and a ten-minute deadline on the running secondary run", async () => {
    const a = await agent("A");
    await running(a, 30, "primary");
    const secondary = await running(a, 8, "secondary");

    const request = await requestSecondaryRunYield(db, await queued(await agent("B")), now);

    const deadlineAt = new Date(now.getTime() + SECONDARY_RUN_YIELD_GRACE_MS);
    expect(request).toEqual({ runId: secondary, deadlineAt });
    // Read back through a fresh client: the deadline lives in the database, not in this process.
    const restarted = createDb(database.connectionString);
    const [row] = await restarted.select({ requestedAt: heartbeatRuns.yieldRequestedAt, deadlineAt: heartbeatRuns.yieldDeadlineAt })
      .from(heartbeatRuns).where(eq(heartbeatRuns.id, secondary));
    expect(row).toEqual({ requestedAt: now, deadlineAt });
    expect(deadlineAt.getTime() - now.getTime()).toBe(10 * 60_000);
  });

  it("never lets a waiting secondary run preempt another secondary", async () => {
    const a = await agent("A");
    const secondary = await running(a, 8, "secondary");
    expect(await requestSecondaryRunYield(db, await queued(a, "secondary"), now)).toBeNull();
    expect((await yieldState(secondary)).requestedAt).toBeNull();
  });

  it("keeps one cession pending at a time and asks the most recently started secondary first", async () => {
    const a = await agent("A"), b = await agent("B");
    const older = await running(a, 40, "secondary");
    const newer = await running(b, 3, "secondary");
    const waiting = await queued(await agent("C"));

    expect((await requestSecondaryRunYield(db, waiting, now))?.runId).toBe(newer);
    // The waiting primary retries its claim on every dispatch pass: no second secondary is emptied for it.
    expect(await requestSecondaryRunYield(db, waiting, new Date(now.getTime() + 60_000))).toBeNull();
    expect((await yieldState(older)).requestedAt).toBeNull();
    // The original deadline is kept, not pushed back by later passes.
    expect((await yieldState(newer)).deadlineAt).toEqual(new Date(now.getTime() + SECONDARY_RUN_YIELD_GRACE_MS));

    await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: now }).where(eq(heartbeatRuns.id, newer));
    expect((await requestSecondaryRunYield(db, waiting, now))?.runId).toBe(older);
  });

  it("asks exactly one secondary when several primaries are refused at once", async () => {
    const a = await agent("A"), b = await agent("B"), c = await agent("C");
    const secondaries = [await running(a, 9, "secondary"), await running(b, 7, "secondary"), await running(c, 5, "secondary")];
    const waiting = await agent("W");
    const primaries = await Promise.all(Array.from({ length: 6 }, () => queued(waiting)));

    const results = await Promise.all(primaries.map(run => requestSecondaryRunYield(db, run, now)));

    expect(results.filter(Boolean)).toHaveLength(1);
    const states = await Promise.all(secondaries.map(yieldState));
    expect(states.filter(s => s.requestedAt !== null)).toHaveLength(1);
  });

  it("survives the rollback of the refused claim, unlike a request written inside it", async () => {
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "2";
    const a = await agent("A");
    await running(a, 30, "primary");
    const secondary = await running(a, 6, "secondary");
    const waiting = await queued(await agent("B"));

    // Written inside the claim transaction, the request is undone by the refusal.
    await expect(db.transaction(async tx => {
      await requestSecondaryRunYield(tx, waiting, now);
      await assertAgentRunSlotFree(tx, waiting);
    })).rejects.toBeInstanceOf(InstanceRunSlotsFull);
    expect((await yieldState(secondary)).requestedAt).toBeNull();

    // The claim path asks after the rollback, in its own transaction.
    const refused = await db.transaction(tx => assertAgentRunSlotFree(tx, waiting)).catch(async (error: unknown) => {
      if (error instanceof InstanceRunSlotsFull) return requestSecondaryRunYield(db, waiting, now);
      throw error;
    });
    expect(refused).toEqual({ runId: secondary, deadlineAt: new Date(now.getTime() + SECONDARY_RUN_YIELD_GRACE_MS) });
    expect((await yieldState(secondary)).requestedAt).toEqual(now);
  });
});
