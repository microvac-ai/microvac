import { randomUUID } from "node:crypto";
import type { Db } from "@paperclipai/db";
import { agents, companies, createDb, heartbeatRuns } from "@paperclipai/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { createHeartbeatRunPreparation } from "./run-preparation.js";
import { createHeartbeatRunState } from "./run-state.js";
import { createHeartbeatScheduling, type HeartbeatSchedulingDependencies } from "./scheduling.js";
import { SECONDARY_RUN_YIELD_CESSION_RETRY_REASON } from "./expired-secondary-run-cession.js";

// MON-1579: the periodic coordinator that turns MON-1583's durable
// reconciliation primitive into action — stop a secondary run past its
// yield deadline, then queue its continuation — without the primitive
// itself running any polling loop (it stays a pure, deps-injected function).

const support = await getEmbeddedPostgresTestSupport();
const now = new Date("2026-12-12T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const minutesFromNow = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

(support.supported ? describe : describe.skip)(
  "expired secondary-run cession coordinator (MON-1579)",
  () => {
    let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
    let db: Db;
    let companyId: string;
    let agentId: string;
    let cancelledRunIds: string[];

    beforeAll(async () => {
      database = await startEmbeddedPostgresTestDatabase("expired-secondary-run-cession-coordinator-");
      db = createDb(database.connectionString);
    }, 60_000);
    afterAll(async () => { await database?.cleanup(); });
    beforeEach(async () => {
      await db.delete(heartbeatRuns);
      companyId = randomUUID();
      await db.insert(companies).values({ id: companyId, name: "Cession", issuePrefix: `C${companyId.slice(0, 6)}` });
      agentId = randomUUID();
      await db.insert(agents).values({ id: agentId, companyId, name: "A", adapterType: "hermes_local", adapterConfig: {},
        runtimeConfig: { heartbeat: { maxConcurrentRuns: 2 } } });
      cancelledRunIds = [];
    });

    async function secondaryRun(overrides: Partial<typeof heartbeatRuns.$inferInsert> = {}) {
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
    async function continuationsFor(runId: string) {
      return db.select().from(heartbeatRuns).where(and(
        eq(heartbeatRuns.retryOfRunId, runId),
        eq(heartbeatRuns.scheduledRetryReason, SECONDARY_RUN_YIELD_CESSION_RETRY_REASON),
      ));
    }

    function scheduling(database_: Db = db) {
      const state = createHeartbeatRunState(database_);
      const preparation = createHeartbeatRunPreparation(database_);
      const deps: HeartbeatSchedulingDependencies = {
        getAgent: state.getAgent,
        getRun: state.getRun,
        toAgentOrgRow: preparation.toAgentOrgRow,
        groupAgentOrgRowsByCompany: preparation.groupAgentOrgRowsByCompany,
        issuesSvc: {
          listReviewAttention: vi.fn<HeartbeatSchedulingDependencies["issuesSvc"]["listReviewAttention"]>(async () => new Map()),
          create: vi.fn<HeartbeatSchedulingDependencies["issuesSvc"]["create"]>(),
        },
        enqueueWakeup: vi.fn<HeartbeatSchedulingDependencies["enqueueWakeup"]>(),
        scheduleBoundedRetryForRun: vi.fn<HeartbeatSchedulingDependencies["scheduleBoundedRetryForRun"]>(),
        getSchedulingSuppression: vi.fn(async () => ({ suppressed: false })),
        getWorktreeExecutionCutoff: vi.fn<HeartbeatSchedulingDependencies["getWorktreeExecutionCutoff"]>(async () => null),
        parseHeartbeatPolicy: vi.fn<HeartbeatSchedulingDependencies["parseHeartbeatPolicy"]>(),
        nextTimerHeartbeatAt: vi.fn<HeartbeatSchedulingDependencies["nextTimerHeartbeatAt"]>(),
        claimDueTimerHeartbeat: vi.fn<HeartbeatSchedulingDependencies["claimDueTimerHeartbeat"]>(),
        // A stop that resolves synchronously (status -> cancelled), the
        // simplest terminal transition; MON-1583's own suite already proves
        // the slower/failing-stop and settlement-pending paths in isolation.
        cancelRunInternal: vi.fn(async (runId: string, reason?: string) => {
          cancelledRunIds.push(runId);
          // Merge, never overwrite: preserves the durable intent marker MON-1583 recorded first.
          await database_.execute(sql`update ${heartbeatRuns}
            set status = 'cancelled', finished_at = ${now.toISOString()},
              result_json = coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb)
                || ${JSON.stringify({ executionCancellation: { state: "requested", reason } })}::jsonb
            where id = ${runId}`);
        }),
      };
      return createHeartbeatScheduling(database_, deps).tickExpiredSecondaryRunCessions;
    }

    it("échéance due: arrête puis pose une continuation (deux balayages)", async () => {
      const tick = scheduling();
      const runId = await secondaryRun();

      const first = await tick(now);
      expect(first).toEqual({ checked: 1, stopped: 1, continued: 0, skipped: 0 });
      expect(cancelledRunIds).toEqual([runId]);
      const afterStop = await freshRun(runId);
      expect(afterStop.status).toBe("cancelled");
      expect((afterStop.resultJson as Record<string, unknown>).expiredSecondaryRunCession).toBeTruthy();
      expect(await continuationsFor(runId)).toHaveLength(0);

      const second = await tick(now);
      expect(second).toEqual({ checked: 1, stopped: 0, continued: 1, skipped: 0 });
      const continuations = await continuationsFor(runId);
      expect(continuations).toHaveLength(1);
      expect(continuations[0]!.status).toBe("queued");
      expect(continuations[0]!.slotClass).toBe("primary");

      // Double balayage idempotent: the continuation already exists, the
      // coordinator's own query excludes the resolved run and acts on nothing.
      const third = await tick(now);
      expect(third).toEqual({ checked: 0, stopped: 0, continued: 0, skipped: 0 });
      expect(await continuationsFor(runId)).toHaveLength(1);
      expect(cancelledRunIds).toEqual([runId]);
    });

    it("échéance future: ne touche à rien", async () => {
      const tick = scheduling();
      const runId = await secondaryRun({ yieldDeadlineAt: minutesFromNow(5) });

      const result = await tick(now);
      expect(result).toEqual({ checked: 0, stopped: 0, continued: 0, skipped: 0 });
      expect(cancelledRunIds).toEqual([]);
      expect((await freshRun(runId)).status).toBe("running");
      expect(await continuationsFor(runId)).toHaveLength(0);
    });

    it("run primaire: jamais arrêté même avec une échéance passée", async () => {
      const tick = scheduling();
      const runId = randomUUID();
      await db.insert(heartbeatRuns).values({
        id: runId, companyId, agentId, status: "running", slotClass: "primary",
        startedAt: minutesAgo(20), createdAt: minutesAgo(20), contextSnapshot: {},
        yieldRequestedAt: minutesAgo(11), yieldDeadlineAt: minutesAgo(1),
      });

      const result = await tick(now);
      expect(result).toEqual({ checked: 0, stopped: 0, continued: 0, skipped: 0 });
      expect(cancelledRunIds).toEqual([]);
      expect((await freshRun(runId)).status).toBe("running");
    });

    it("redémarrage simulé: une nouvelle instance du coordinateur termine le cycle sans perte ni doublon", async () => {
      const runId = await secondaryRun();

      // First "process": only gets to requesting the stop.
      const beforeRestart = await scheduling()(now);
      expect(beforeRestart).toEqual({ checked: 1, stopped: 1, continued: 0, skipped: 0 });
      expect((await freshRun(runId)).status).toBe("cancelled");

      // Simulated restart: a brand-new createHeartbeatScheduling instance,
      // same durable state in the database — nothing in-memory survived.
      const afterRestart = await scheduling()(now);
      expect(afterRestart).toEqual({ checked: 1, stopped: 0, continued: 1, skipped: 0 });
      const continuations = await continuationsFor(runId);
      expect(continuations).toHaveLength(1);

      // A third instance re-observing the same state produces nothing extra.
      const secondRestart = await scheduling()(now);
      expect(secondRestart).toEqual({ checked: 0, stopped: 0, continued: 0, skipped: 0 });
      expect(await continuationsFor(runId)).toHaveLength(1);
    });
  },
);
