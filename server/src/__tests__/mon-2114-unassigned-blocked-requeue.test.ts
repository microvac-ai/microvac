// MON-2114: a blocked ticket without an assignee must leave `blocked` once its
// last blocker finishes, even when the readiness-granting event is the
// workspace-finalize backstop (the blocker's own workspace settles after its
// status already flipped to done). This exercises the real integration point
// added to reconcileResolvedDependencyWakeBackstop, not just the underlying
// issues-service helper (already covered in issues-service.test.ts).
import { resolveExternalTestDatabaseUrl } from "./helpers/external-test-database.js";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  companies,
  createDb,
  issueRelations,
  issues,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { recoveryService } from "../services/recovery/service.ts";
import { issueService } from "../services/issues.ts";

const external = resolveExternalTestDatabaseUrl("PAPERCLIP_MON_2114_TEST_DATABASE_URL");
const embeddedPostgresSupport = external ? { supported: true, reason: undefined } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres MON-2114 requeue tests on this host: ${
      embeddedPostgresSupport.reason ?? "unsupported environment"
    }`,
  );
}

describeEmbeddedPostgres("reconcileResolvedDependencyWakeBackstop unassigned requeue (MON-2114)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    if (!external) tempDb = await startEmbeddedPostgresTestDatabase("paperclip-mon-2114-");
    db = createDb(external ?? tempDb!.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.delete(activityLog);
    await db.delete(issueRelations);
    await db.delete(issues);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
  });

  async function seedCompany() {
    const companyId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Paperclip",
      issuePrefix: `T${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    return companyId;
  }

  it("requeues an unassigned blocked dependent when the finalize hook reports the blocker's dependents", async () => {
    const companyId = await seedCompany();
    const svc = issueService(db);

    const blockerId = randomUUID();
    const blockedIssueId = randomUUID();
    await db.insert(issues).values([
      { id: blockerId, companyId, title: "Blocker", status: "done", priority: "medium", executionWorkspaceId: null },
      { id: blockedIssueId, companyId, title: "Blocked without assignee", status: "blocked", priority: "medium" },
    ]);
    await svc.update(blockedIssueId, { blockedByIssueIds: [blockerId] });

    // Simulate the finalize hook: the blocker's workspace just settled, after
    // the status transition to `done` already happened elsewhere.
    const result = await recoveryService(db, { enqueueWakeup: vi.fn() }).reconcileResolvedDependencyWakeBackstop({
      source: "workspace.finalize",
      blockerIssueId: blockerId,
    });
    expect(result).toBeTruthy();

    const [reloaded] = await db.select().from(issues).where(eq(issues.id, blockedIssueId));
    expect(reloaded?.status).toBe("todo");

    const activity = await db.select().from(activityLog).where(eq(activityLog.entityId, blockedIssueId));
    expect(activity).toEqual([
      expect.objectContaining({
        action: "issue.blocked_without_assignee_requeued",
        details: expect.objectContaining({ resolvedBlockerIssueId: blockerId }),
      }),
    ]);

    // Replaying the same finalize event must not requeue (and re-log) twice.
    await recoveryService(db, { enqueueWakeup: vi.fn() }).reconcileResolvedDependencyWakeBackstop({
      source: "workspace.finalize",
      blockerIssueId: blockerId,
    });
    const activityAfterReplay = await db.select().from(activityLog).where(eq(activityLog.entityId, blockedIssueId));
    expect(activityAfterReplay).toHaveLength(1);
  });

  it("leaves an assigned blocked dependent to the existing agent-wake path", async () => {
    const companyId = await seedCompany();
    const svc = issueService(db);
    const assigneeAgentId = randomUUID();
    await db.insert(agents).values({
      id: assigneeAgentId,
      companyId,
      name: "Coder",
      role: "engineer",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });

    const blockerId = randomUUID();
    const blockedIssueId = randomUUID();
    await db.insert(issues).values([
      { id: blockerId, companyId, title: "Blocker", status: "done", priority: "medium", executionWorkspaceId: null },
      {
        id: blockedIssueId,
        companyId,
        title: "Blocked with assignee",
        status: "blocked",
        priority: "medium",
        assigneeAgentId,
      },
    ]);
    await svc.update(blockedIssueId, { blockedByIssueIds: [blockerId] });

    await recoveryService(db, { enqueueWakeup: vi.fn() }).reconcileResolvedDependencyWakeBackstop({
      source: "workspace.finalize",
      blockerIssueId: blockerId,
    });

    const [reloaded] = await db.select().from(issues).where(eq(issues.id, blockedIssueId));
    // Status is untouched here: an assigned ticket wakes its agent through
    // listWakeableBlockedDependents, not through the unassigned requeue path.
    expect(reloaded?.status).toBe("blocked");
  });
});
