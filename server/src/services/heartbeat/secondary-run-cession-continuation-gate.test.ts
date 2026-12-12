import { randomUUID } from "node:crypto";
import type { Db } from "@paperclipai/db";
import { agents, companies, createDb, heartbeatRuns, issueRecoveryActions, issues } from "@paperclipai/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { createPostgresRunDispatchAdapter } from "../../modules/run-dispatch/adapters/postgres.js";
import { terminalizeLegacyExecution } from "../legacy-execution-recovery.js";
import { SECONDARY_RUN_YIELD_CESSION_RETRY_REASON } from "./expired-secondary-run-cession.js";

// MON-1595: the dispatch gate of the continuation that replaces an
// issue-scoped secondary run stopped at its cession deadline. The stopped
// run's outcome is unknown, so its legacy reconciliation hold decides: a
// conversation adapter (recorded at claim) continues in a fresh turn; an
// adapter that can replay the action itself, or a run without that
// immutable evidence, stays held.

const support = await getEmbeddedPostgresTestSupport();

(support.supported ? describe : describe.skip)("secondary-run cession continuation dispatch gate (MON-1595)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("secondary-run-cession-continuation-gate-");
    db = createDb(database.connectionString);
  }, 60_000);
  afterAll(async () => { await database?.cleanup(); });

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
