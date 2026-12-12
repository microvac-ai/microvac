import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agents, companies, createDb, heartbeatRuns, issues } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { executionProjectionsForRuns } from "../execution-projection.js";
import { clearAgentQueueLineCache } from "./queued-run-line.js";
import { agentsSharingHermesProfile, instanceMaxConcurrentRuns } from "./instance-run-slots.js";
import { assertAgentRunSlotFree, InstanceRunSlotsFull, SharedProfileBusy } from "./run-slot-admission.js";

const support = await getEmbeddedPostgresTestSupport();
const now = new Date("2026-12-04T00:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

describe("instanceMaxConcurrentRuns", () => {
  it("is off unless a positive number is configured", () => {
    expect(instanceMaxConcurrentRuns({})).toBeNull();
    expect(instanceMaxConcurrentRuns({ MICROVAC_MAX_CONCURRENT_RUNS: "" })).toBeNull();
    expect(instanceMaxConcurrentRuns({ MICROVAC_MAX_CONCURRENT_RUNS: "0" })).toBeNull();
    expect(instanceMaxConcurrentRuns({ MICROVAC_MAX_CONCURRENT_RUNS: "abc" })).toBeNull();
    expect(instanceMaxConcurrentRuns({ MICROVAC_MAX_CONCURRENT_RUNS: "2" })).toBe(2);
  });
});

(support.supported ? describe : describe.skip)("runs wait in Microvac, not in a started process (MON-1176)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let companyId: string;
  const previousCap = process.env.MICROVAC_MAX_CONCURRENT_RUNS;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("instance-run-slots-");
    db = createDb(database.connectionString);
  }, 60_000);
  afterAll(async () => { await database?.cleanup(); });
  beforeEach(async () => {
    clearAgentQueueLineCache();
    await db.delete(heartbeatRuns);
    companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Slots", issuePrefix: `S${companyId.slice(0, 6)}` });
  });
  afterEach(() => {
    if (previousCap === undefined) delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    else process.env.MICROVAC_MAX_CONCURRENT_RUNS = previousCap;
  });

  async function agent(name: string, hermesHome?: string) {
    const id = randomUUID();
    await db.insert(agents).values({
      id, companyId, name, adapterType: "hermes_local",
      adapterConfig: hermesHome ? { env: { HERMES_HOME: { type: "plain", value: hermesHome } } } : {},
      runtimeConfig: { heartbeat: { maxConcurrentRuns: 1 } },
    });
    return id;
  }
  async function task(identifier: string) {
    const id = randomUUID();
    await db.insert(issues).values({ id, companyId, title: identifier, identifier, status: "in_progress" });
    return id;
  }
  async function running(agentId: string, issueId: string | null, startedMinutesAgo: number) {
    const id = randomUUID();
    await db.insert(heartbeatRuns).values({ id, companyId, agentId, status: "running", issueId,
      startedAt: minutesAgo(startedMinutesAgo), createdAt: minutesAgo(startedMinutesAgo),
      contextSnapshot: issueId ? { issueId } : {} });
    return id;
  }
  async function queued(agentId: string, createdMinutesAgo: number) {
    const id = randomUUID();
    const [run] = await db.insert(heartbeatRuns).values({ id, companyId, agentId, status: "queued",
      createdAt: minutesAgo(createdMinutesAgo), contextSnapshot: {} }).returning();
    return run!;
  }
  const claim = (run: typeof heartbeatRuns.$inferSelect) => db.transaction(tx => assertAgentRunSlotFree(tx, run));

  it.each(["retryOfRunId", "previousRunId"] as const)("counts a running predecessor referenced by %s", async (reference) => {
    delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    const owner = await agent("Owner");
    const predecessor = await running(owner, null, 2);
    const waiting = await queued(owner, 1);
    const continuation = reference === "retryOfRunId"
      ? { ...waiting, retryOfRunId: predecessor }
      : { ...waiting, contextSnapshot: { previousRunId: predecessor } };

    await expect(claim(continuation)).rejects.toMatchObject({ name: "AgentRunSlotsFull" });
    await db.update(heartbeatRuns).set({ status: "cancelled", finishedAt: now }).where(eq(heartbeatRuns.id, predecessor));
    await expect(claim(continuation)).resolves.toBe("primary");
  });

  it("keeps a run queued while the instance cap is full, and admits it once a slot frees", async () => {
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "2";
    const takumi = await agent("Takumi", "/profiles/a"), kosuke = await agent("Kōsuke", "/profiles/b");
    const haruki = await agent("Haruki", "/profiles/c");
    const first = await running(takumi, await task("MON-1157"), 20);
    await running(kosuke, await task("MON-736"), 10);
    const waiting = await queued(haruki, 5);

    await expect(claim(waiting)).rejects.toBeInstanceOf(InstanceRunSlotsFull);

    const projection = (await executionProjectionsForRuns(db, companyId, [waiting.id], now)).get(waiting.id);
    expect(projection).toMatchObject({
      phase: "queued",
      cause: "instance_at_capacity",
      label: "Waiting for a free run slot (1 of 1)",
      instanceQueue: { maxConcurrentRuns: 2, runningCount: 2, holders: "Takumi (MON-1157), Kōsuke (MON-736)", position: 1, queuedCount: 1 },
    });

    await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: now }).where(eq(heartbeatRuns.id, first));
    await expect(claim(waiting)).resolves.toBe("primary");
  });

  it("does not cap anything when no instance cap is configured", async () => {
    delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    const a = await agent("A", "/profiles/a"), b = await agent("B", "/profiles/b"), c = await agent("C", "/profiles/c");
    await running(a, null, 3);
    await running(b, null, 2);
    const waiting = await queued(c, 1);
    await expect(claim(waiting)).resolves.toBe("primary");
    expect((await executionProjectionsForRuns(db, companyId, [waiting.id], now)).get(waiting.id)?.cause).toBeNull();
  });

  it("keeps a run queued while another agent runs in the same Hermes profile", async () => {
    delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
    const takumi = await agent("Takumi", "/profiles/general-lead-dev");
    const kael = await agent("Kael", "/profiles/general-lead-dev");
    const other = await agent("Rei", "/profiles/ops");
    expect(await agentsSharingHermesProfile(db, kael)).toEqual([takumi]);
    expect(await agentsSharingHermesProfile(db, other)).toEqual([]);

    await running(takumi, await task("MON-2157"), 10);
    const kaelRun = await queued(kael, 2);
    const reiRun = await queued(other, 1);

    await expect(claim(kaelRun)).rejects.toBeInstanceOf(SharedProfileBusy);
    await expect(claim(reiRun)).resolves.toBe("primary");

    const projection = (await executionProjectionsForRuns(db, companyId, [kaelRun.id], now)).get(kaelRun.id);
    expect(projection).toMatchObject({ phase: "queued", cause: "shared_profile_busy", label: "Waiting for Takumi (shared profile)" });
    expect(projection?.nextAction).toContain("Takumi (MON-2157)");
  });

  it("never names a private task holding a slot", async () => {
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "1";
    const a = await agent("A", "/profiles/a"), b = await agent("B", "/profiles/b");
    const secret = randomUUID();
    await db.insert(issues).values({ id: secret, companyId, title: "secret", identifier: "MON-9", status: "in_progress", visibility: "private" });
    await running(a, secret, 5);
    const waiting = await queued(b, 1);
    const projection = (await executionProjectionsForRuns(db, companyId, [waiting.id], now)).get(waiting.id);
    expect(projection?.instanceQueue?.holders).toBe("A");
  });
});
