import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, authUsers, companies, companyMemberships, createDb, issueRecoveryActions, issueRelations, issues } from "@paperclipai/db";
import { recoveryService } from "../services/recovery/service.js";
import { recoveryPostgresSupport, startRecoveryPostgres } from "./helpers/recovery-postgres.js";

const describePostgres = recoveryPostgresSupport.supported ? describe : describe.skip;
if (!recoveryPostgresSupport.supported) console.warn(`Skipping blocker-stall WIP cap tests: ${recoveryPostgresSupport.reason}`);

/**
 * MON-1825: `wakeWaitersOfStalledIssues` (blocker-stall-wakeups.ts) enqueued an
 * `issue_blocker_stalled` wake for a waiter even when its agent already held
 * its WIP cap's worth of `in_progress` issues. The run dispatcher's admission
 * gate then cancelled the run (`agent_wip_limit`), and because that
 * cancellation is a `cancelled` run rather than a `failed` one, the sweep's
 * own `MAX_FAILED_STALL_DELIVERIES` backoff never counted it: the same
 * idempotency key was retried every ~10 minutes forever (observed on
 * MON-1769 and MON-1819). The fix checks the agent's WIP cap before
 * enqueueing, the same way MON-1821 guarded `reconcileStrandedAssignedIssues`.
 */
describePostgres("issue_blocker_stalled wakes at the agent WIP cap", () => {
  let temporary: Awaited<ReturnType<typeof startRecoveryPostgres>>;
  let db: ReturnType<typeof createDb>;
  const oldHome = process.env.PAPERCLIP_HOME;
  let home: string;
  const wakes: Array<{ agentId: string; options: Record<string, unknown> }> = [];
  const enqueueWakeup = async (agentId: string, options: unknown) => {
    wakes.push({ agentId, options: options as Record<string, unknown> });
    return { id: randomUUID() };
  };

  beforeAll(async () => {
    temporary = await startRecoveryPostgres("blocker-stall-wip-cap-");
    db = createDb(temporary.connectionString);
    home = await mkdtemp(path.join(tmpdir(), "paperclip-blocker-stall-wip-cap-"));
    process.env.PAPERCLIP_HOME = home;
  }, 240_000);

  afterAll(async () => {
    await db?.$client.end({ timeout: 0 });
    await temporary?.cleanup();
    if (oldHome === undefined) delete process.env.PAPERCLIP_HOME; else process.env.PAPERCLIP_HOME = oldHome;
    if (home) await rm(home, { recursive: true, force: true });
  });

  async function seed() {
    const companyId = randomUUID(), agentId = randomUUID(), userId = `owner-${companyId}`;
    const blockerId = randomUUID(), heldIssueId = randomUUID(), waiterId = randomUUID();
    await db.insert(authUsers).values({ id: userId, name: "Owner", email: `${userId}@example.test`, createdAt: new Date(), updatedAt: new Date() });
    await db.insert(companies).values({ id: companyId, name: "WIP cap stall fixture", issuePrefix: `S${companyId.slice(0, 6)}` });
    await db.insert(companyMemberships).values({ companyId, principalId: userId, principalType: "user", status: "active", membershipRole: "owner" });
    await db.insert(agents).values({ id: agentId, companyId, name: "Capped agent", adapterType: "process", status: "idle",
      adapterConfig: {}, runtimeConfig: { heartbeat: { maxInProgressIssues: 1, wakeOnDemand: true } } });
    await db.insert(issues).values([
      { id: heldIssueId, companyId, title: "Ticket holding the only WIP slot", status: "in_progress", assigneeAgentId: agentId,
        responsibleUserId: userId, issueNumber: 1 },
      { id: blockerId, companyId, title: "Stalled blocker", status: "blocked", responsibleUserId: userId, issueNumber: 2 },
      { id: waiterId, companyId, title: "Waiting dependent at the cap", status: "blocked", assigneeAgentId: agentId,
        responsibleUserId: userId, issueNumber: 3 },
    ]);
    await db.insert(issueRelations).values({ companyId, issueId: blockerId, relatedIssueId: waiterId, type: "blocks" });
    await db.insert(issueRecoveryActions).values({ companyId, sourceIssueId: blockerId, kind: "run_recovery", status: "resolved",
      outcome: "blocked", ownerType: "board", cause: "native_session_retry_exhausted", fingerprint: `stall-${blockerId}`,
      nextAction: "Retry", resolvedAt: new Date() });
    return { companyId, agentId, blockerId, heldIssueId, waiterId };
  }

  const pass = (companyId: string) => recoveryService(db, { enqueueWakeup: enqueueWakeup as never }).reconcileActiveRecoveryActions({ companyId });
  const wakesFor = (issueId: string) => wakes.filter(wake => (wake.options.payload as { issueId?: string }).issueId === issueId);

  it("is deferred while the waiter's agent is at its WIP cap, and sent once a slot frees", async () => {
    const f = await seed();

    // Three sweeps in a row never enqueue the doomed wake while the cap holds.
    for (let sweep = 0; sweep < 3; sweep += 1) await pass(f.companyId);
    expect(wakesFor(f.waiterId)).toHaveLength(0);

    await db.update(issues).set({ status: "done" }).where(eq(issues.id, f.heldIssueId));
    await pass(f.companyId);
    expect(wakesFor(f.waiterId)).toHaveLength(1);
  }, 120_000);
});
