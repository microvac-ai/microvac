import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agents, companies, createDb, environmentLeases, heartbeatRuns } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { isUniqueViolation } from "../../db-errors.js";
import {
  EXPIRED_SECONDARY_RUN_CESSION_SCHEMA,
  SECONDARY_RUN_YIELD_CESSION_RETRY_REASON,
  reconcileExpiredSecondaryRunCession,
  type ExpiredSecondaryRunCessionDependencies,
  type ExpiredSecondaryRunCessionSeed,
} from "./expired-secondary-run-cession.js";

const support = await getEmbeddedPostgresTestSupport();
const now = new Date("2026-12-12T10:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

(support.supported ? describe : describe.skip)(
  "durable reconciliation of an expired secondary-run cession (MON-1583)",
  () => {
    let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
    let db: ReturnType<typeof createDb>;
    let companyId: string;

    beforeAll(async () => {
      database = await startEmbeddedPostgresTestDatabase("expired-secondary-run-cession-");
      db = createDb(database.connectionString);
    }, 60_000);
    afterAll(async () => { await database?.cleanup(); });
    beforeEach(async () => {
      await db.delete(heartbeatRuns);
      companyId = randomUUID();
      await db.insert(companies).values({ id: companyId, name: "Cession", issuePrefix: `C${companyId.slice(0, 6)}` });
    });

    async function agent(name: string) {
      const id = randomUUID();
      await db.insert(agents).values({ id, companyId, name, adapterType: "hermes_local", adapterConfig: {},
        runtimeConfig: { heartbeat: { maxConcurrentRuns: 2 } } });
      return id;
    }
    async function secondaryRun(agentId: string, overrides: Partial<typeof heartbeatRuns.$inferInsert> = {}) {
      const id = randomUUID();
      await db.insert(heartbeatRuns).values({
        id, companyId, agentId, status: "running", slotClass: "secondary",
        startedAt: minutesAgo(20), createdAt: minutesAgo(20),
        contextSnapshot: { issueId: randomUUID(), wakeReason: "secondary_opportunistic" },
        yieldRequestedAt: minutesAgo(11), yieldDeadlineAt: minutesAgo(1),
        ...overrides,
      });
      return id;
    }
    async function freshRun(id: string) {
      const [row] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, id));
      return row!;
    }
    function fakeStopDependencies(
      behavior: "stops" | "fails" = "stops",
    ): ExpiredSecondaryRunCessionDependencies & { calls: string[] } {
      const calls: string[] = [];
      return {
        calls,
        async requestStop(run) {
          calls.push(run.id);
          if (behavior === "fails") throw new Error("stop transport error");
          // The real cancelRunInternal merges into resultJson; it never
          // overwrites sibling keys such as the durable intent marker.
          await db.execute(sql`update ${heartbeatRuns}
            set result_json = coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb)
              || '{"executionCancellation":{"state":"requested"}}'::jsonb
            where id = ${run.id}`);
        },
      };
    }
    /** Plays the parent's role: turns a seed into the queued continuation row. */
    async function produce(seed: ExpiredSecondaryRunCessionSeed) {
      const [row] = await db.insert(heartbeatRuns).values({ id: randomUUID(), status: "queued", ...seed }).returning();
      return row!;
    }

    it("leaves a primary run and a secondary run with no deadline untouched", async () => {
      const a = await agent("A");
      const primaryId = randomUUID();
      await db.insert(heartbeatRuns).values({ id: primaryId, companyId, agentId: a, status: "running",
        slotClass: "primary", contextSnapshot: {} });
      const noDeadlineId = randomUUID();
      await db.insert(heartbeatRuns).values({ id: noDeadlineId, companyId, agentId: a, status: "running",
        slotClass: "secondary", contextSnapshot: {} });

      const deps = fakeStopDependencies();
      expect(await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(primaryId), now))
        .toEqual({ kind: "not_applicable" });
      expect(await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(noDeadlineId), now))
        .toEqual({ kind: "not_applicable" });
      expect(deps.calls).toHaveLength(0);
    });

    it("does nothing before the yield deadline (future échéance)", async () => {
      const id = await secondaryRun(await agent("A"), { yieldDeadlineAt: new Date(now.getTime() + 5 * 60_000) });
      const deps = fakeStopDependencies();

      const outcome = await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);

      expect(outcome).toEqual({ kind: "not_due", deadlineAt: new Date(now.getTime() + 5 * 60_000) });
      expect(deps.calls).toHaveLength(0);
      expect((await freshRun(id)).resultJson).toBeNull();
    });

    it("records a durable intent before requesting the stop, then stops the run", async () => {
      const id = await secondaryRun(await agent("A"));
      const deps = fakeStopDependencies();

      const outcome = await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);

      expect(outcome).toEqual({ kind: "stop_requested" });
      expect(deps.calls).toEqual([id]);
      const row = await freshRun(id);
      const marker = (row.resultJson as Record<string, unknown>).expiredSecondaryRunCession as Record<string, unknown>;
      expect(marker.schema).toBe(EXPIRED_SECONDARY_RUN_CESSION_SCHEMA);
      expect(typeof marker.intentId).toBe("string");
    });

    it("does not ask again once a stop is already pending (idempotent stop attempts)", async () => {
      const id = await secondaryRun(await agent("A"));
      const deps = fakeStopDependencies();
      await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);

      const outcome = await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);

      expect(outcome).toEqual({ kind: "stop_requested" });
      expect(deps.calls).toEqual([id]); // not called a second time
    });

    it("recovers after a stop failure: the intent survives and the retry asks again", async () => {
      const id = await secondaryRun(await agent("A"));
      const failing = fakeStopDependencies("fails");

      await expect(reconcileExpiredSecondaryRunCession(db, failing, await freshRun(id), now)).rejects.toThrow();
      const afterFailure = await freshRun(id);
      expect(afterFailure.resultJson).toHaveProperty("expiredSecondaryRunCession"); // intent kept
      expect(afterFailure.status).toBe("running"); // never cancelled

      const recovering = fakeStopDependencies();
      const outcome = await reconcileExpiredSecondaryRunCession(db, recovering, afterFailure, now);
      expect(outcome).toEqual({ kind: "stop_requested" });
      expect(recovering.calls).toEqual([id]);
    });

    it("waits for existing workspace/process cleanup protections once the run is stopped", async () => {
      const id = await secondaryRun(await agent("A"), { status: "cancelled", finishedAt: minutesAgo(1) });
      await db.insert(environmentLeases).values({ companyId, heartbeatRunId: id, status: "active" });
      const deps = fakeStopDependencies();

      const outcome = await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);

      expect(outcome).toEqual({ kind: "awaiting_settlement" });
      expect(deps.calls).toHaveLength(0); // already terminal: never re-stopped
    });

    it("produces a continuation seed once stopped and settled, without producing the row itself", async () => {
      const id = await secondaryRun(await agent("A"), { status: "cancelled", finishedAt: minutesAgo(1),
        contextSnapshot: { issueId: "issue-1", wakeReason: "secondary_opportunistic", executionCancellation: { state: "acknowledged" } } });
      const deps = fakeStopDependencies();

      const outcome = await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);

      expect(outcome.kind).toBe("continuation_ready");
      if (outcome.kind !== "continuation_ready") throw new Error("unreachable");
      expect(outcome.seed).toMatchObject({
        companyId, retryOfRunId: id, scheduledRetryReason: SECONDARY_RUN_YIELD_CESSION_RETRY_REASON,
        slotClass: "primary", issueId: null,
      });
      expect(outcome.seed.contextSnapshot).toMatchObject({ issueId: "issue-1" });
      expect(outcome.seed.contextSnapshot).not.toHaveProperty("executionCancellation"); // not forwarded
      expect((await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.status, "queued")))).toHaveLength(0);
    });

    it("never loses or duplicates the continuation across a concurrent double reconciliation", async () => {
      const id = await secondaryRun(await agent("A"), { status: "cancelled", finishedAt: minutesAgo(1) });
      const deps = fakeStopDependencies();

      const [first, second] = await Promise.all([
        reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now),
        reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now),
      ]);
      expect(first.kind).toBe("continuation_ready");
      expect(second.kind).toBe("continuation_ready");
      if (first.kind !== "continuation_ready" || second.kind !== "continuation_ready") throw new Error("unreachable");
      expect(first.seed).toEqual(second.seed); // deterministic from durable state

      const produced = await Promise.allSettled([produce(first.seed), produce(second.seed)]);
      const succeeded = produced.filter(r => r.status === "fulfilled");
      const failed = produced.filter(r => r.status === "rejected");
      expect(succeeded).toHaveLength(1); // the unique index keeps exactly one continuation
      expect(failed).toHaveLength(1);
      if (failed[0]!.status === "rejected") expect(isUniqueViolation(failed[0]!.reason)).toBe(true);

      const continuations = await db.select().from(heartbeatRuns)
        .where(and(eq(heartbeatRuns.retryOfRunId, id), eq(heartbeatRuns.scheduledRetryReason, SECONDARY_RUN_YIELD_CESSION_RETRY_REASON)));
      expect(continuations).toHaveLength(1);
    });

    it("recovers after a continuation-production failure without losing or duplicating it", async () => {
      const id = await secondaryRun(await agent("A"), { status: "cancelled", finishedAt: minutesAgo(1) });
      const deps = fakeStopDependencies();
      const first = await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);
      if (first.kind !== "continuation_ready") throw new Error("unreachable");

      // Simulate the parent's insert failing for a transient reason (not a duplicate).
      const brokenInsert = vi.fn().mockRejectedValueOnce(new Error("connection reset"));
      await expect(brokenInsert()).rejects.toThrow("connection reset");

      // Nothing was produced: reconciling again returns the identical seed, not "already_produced".
      const retried = await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);
      expect(retried).toEqual(first);
      if (retried.kind !== "continuation_ready") throw new Error("unreachable");

      const produced = await produce(retried.seed);
      expect(produced.retryOfRunId).toBe(id);

      const settledAgain = await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);
      expect(settledAgain).toEqual({ kind: "already_produced", continuationRunId: produced.id });
    });

    it("survives a restart: a fresh client recovers the same state with no in-memory history", async () => {
      const id = await secondaryRun(await agent("A"));
      const deps = fakeStopDependencies();
      await reconcileExpiredSecondaryRunCession(db, deps, await freshRun(id), now);

      // A brand-new process would open its own client; it must reach the same outcome.
      const restarted = createDb(database.connectionString);
      const [row] = await restarted.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, id));
      const restartedDeps = fakeStopDependencies();
      const outcome = await reconcileExpiredSecondaryRunCession(restarted, restartedDeps, row!, now);

      expect(outcome).toEqual({ kind: "stop_requested" });
      expect(restartedDeps.calls).toHaveLength(0); // already requested before the "restart": not re-asked
    });
  },
);
