import { randomUUID } from "node:crypto";
import type { Db } from "@paperclipai/db";
import { agents, companies, createDb, heartbeatRunEvents, heartbeatRuns, issueRecoveryActions, issues } from "@paperclipai/db";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { createHeartbeatRunPreparation } from "./run-preparation.js";
import { createHeartbeatRunState } from "./run-state.js";
import { createHeartbeatScheduling, type HeartbeatSchedulingDependencies } from "./scheduling.js";
import { SECONDARY_RUN_YIELD_CESSION_RETRY_REASON } from "./expired-secondary-run-cession.js";
import { createPostgresRunDispatchAdapter } from "../../modules/run-dispatch/adapters/postgres.js";
import { terminalizeLegacyExecution } from "../legacy-execution-recovery.js";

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
      await db.delete(heartbeatRunEvents);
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

    // MON-1595: the dispatch gate of the continuation that replaces an
    // issue-scoped secondary run stopped at its cession deadline. The stopped
    // run's outcome is unknown, so its legacy reconciliation hold decides: a
    // conversation adapter (recorded at claim) continues in a fresh turn; an
    // adapter that can replay the action itself, or a run without that
    // immutable evidence, stays held.
    describe("porte de dispatch de la continuation (MON-1595)", () => {
      async function cededContinuation(claimedAdapterType: string | null) {
        const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID(), runId = randomUUID();
        await db.insert(companies).values({ id: companyId, name: "Cession gate", issuePrefix: `G${companyId.slice(0, 6)}`, defaultResponsibleUserId: "local-board" });
        await db.insert(agents).values({ id: agentId, companyId, name: "A", adapterType: "hermes_local", adapterConfig: {} });
        await db.insert(issues).values({ id: issueId, companyId, title: "Ceded", status: "in_progress", assigneeAgentId: agentId, responsibleUserId: "local-board" });
        const [source] = await db.insert(heartbeatRuns).values({
          id: runId, companyId, agentId, issueId, scopeKind: "issue", status: "running", slotClass: "secondary",
          runtimeMode: "legacy", runtimeModeResolvedAt: new Date(), startedAt: new Date(), contextSnapshot: { issueId, taskId: issueId },
          runnerProfileJson: claimedAdapterType ? { adapterDispatch: { adapterType: claimedAdapterType } } : {},
          yieldRequestedAt: new Date(Date.now() - 600_000), yieldDeadlineAt: new Date(),
        }).returning();
        await db.update(issues).set({ executionRunId: runId }).where(eq(issues.id, issueId));
        // The coordinator's stop: an expected, acknowledged control-plane cancellation.
        await terminalizeLegacyExecution({ db, run: source!, status: "cancelled", fromStatuses: ["running"], reconcileIfNeeded: true, patch: {
          finishedAt: new Date(), error: "secondary_run_yield_cession_deadline", errorCode: "cancelled",
          resultJson: { stopReason: "cancelled",
            cancellation: { reason: "secondary_run_yield_cession_deadline", source: "control_plane", expected: true, initiator: { type: "system" } },
            executionCancellation: { state: "acknowledged", acknowledgedAt: new Date().toISOString() } },
        } });
        await db.update(issues).set({ executionRunId: null }).where(eq(issues.id, issueId));
        const [continuation] = await db.insert(heartbeatRuns).values({
          companyId, agentId, issueId, scopeKind: "issue", status: "queued", slotClass: "primary", invocationSource: "on_demand",
          retryOfRunId: runId, scheduledRetryReason: SECONDARY_RUN_YIELD_CESSION_RETRY_REASON, continuationAttempt: 1,
          contextSnapshot: { issueId, taskId: issueId, expiredSecondaryRunCessionIntentId: randomUUID() },
        }).returning();
        const outcome = await createPostgresRunDispatchAdapter(db).cancelStaleQueuedRun({
          companyId, runId: continuation!.id, expectedStatus: "queued", now: new Date(),
        });
        const holds = await db.select({ cause: issueRecoveryActions.cause, status: issueRecoveryActions.status })
          .from(issueRecoveryActions).where(eq(issueRecoveryActions.sourceIssueId, issueId));
        return { outcome, holds };
      }

      it("dispatches the continuation of a conversation-adapter run in a fresh turn", async () => {
        const { outcome, holds } = await cededContinuation("hermes_local");
        expect(holds).toEqual([{ cause: "legacy_execution_requires_reconciliation", status: "active" }]);
        expect(outcome).toEqual({ outcome: "not_stale" });
      });

      it("keeps the reconciliation hold for an adapter that can replay the action itself", async () => {
        const { outcome } = await cededContinuation("process");
        expect(outcome).toMatchObject({ outcome: "cancelled", errorCode: "execution_reconciliation_required" });
      });

      it("keeps the reconciliation hold when the run carries no claimed-adapter evidence", async () => {
        const { outcome } = await cededContinuation(null);
        expect(outcome).toMatchObject({ outcome: "cancelled", errorCode: "execution_reconciliation_required" });
      });
    });
  },
);
