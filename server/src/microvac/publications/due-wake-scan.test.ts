import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  applyPendingMigrations,
  companies,
  createDb,
  issues,
  publications,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import { createDeliveryWorkCoordinator } from "../../services/delivery-work-coordinator.js";
import { activatePublications, publicationsService } from "./port.js";
import { registerPublicationsDueWakeScan } from "./due-wake-scan.js";

const external = resolveExternalTestDatabaseUrl("PAPERCLIP_PUBLICATIONS_DUE_WAKE_SCAN_TEST_DATABASE_URL");
const embeddedPostgresSupport = external ? { supported: true, reason: undefined } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres publications-due-wake-scan tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

/**
 * End-to-end coverage of the periodic "publication due" wake scan (MON-1788
 * tranche 2 / MON-1792), against a real database: no mock stands in for
 * `publicationsService(db).listDue` or the `issues` unique index, so this is
 * the test that proves the three acceptance criteria inherited from MON-1788
 * actually hold once wired together.
 *
 * MON-1838: the scan is also gated on the `publications` plugin being
 * active, same as the routes answering 404 while it is off.
 */
describeEmbeddedPostgres("publications due wake scan (MON-1792)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let deactivate: (() => void) | null = null;

  beforeAll(async () => {
    if (external) await applyPendingMigrations(external);
    else tempDb = await startEmbeddedPostgresTestDatabase("paperclip-publications-due-wake-scan-");
    db = createDb(external ?? tempDb!.connectionString);
  }, 30_000);

  beforeEach(() => {
    deactivate = activatePublications();
  });

  afterEach(async () => {
    deactivate?.();
    deactivate = null;
    await db.delete(activityLog);
    await db.delete(issues);
    await db.delete(publications);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
  });

  async function seedCompany(name = "Publications Co") {
    const companyId = randomUUID();
    const agentId = randomUUID();
    await db.insert(companies).values({ id: companyId, name, issuePrefix: name.slice(0, 3).toUpperCase() });
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Editor",
      role: "engineer",
      status: "idle",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });
    return { companyId, agentId };
  }

  async function seedScheduledPublication(companyId: string, agentId: string, scheduledAt: Date, type: typeof publications.$inferInsert.type = "bluesky_text") {
    const [row] = await db.insert(publications).values({
      companyId,
      type,
      status: "scheduled",
      scheduledAt,
      createdByAgentId: agentId,
    }).returning({ id: publications.id });
    return row.id;
  }

  function wakeIssues(companyId: string, publicationId: string) {
    return db.select().from(issues).where(and(
      eq(issues.companyId, companyId),
      eq(issues.originKind, "publication_due"),
      eq(issues.originId, publicationId),
    ));
  }

  async function runOneFullScan() {
    const coordinator = createDeliveryWorkCoordinator({ owner: db, canRun: () => true, onError: (error) => { throw error; } });
    const worker = registerPublicationsDueWakeScan(coordinator, db, () => true);
    await worker.ready;
    await coordinator.stop();
  }

  it("creates exactly one real wake issue, assigned to the author, for a publication whose send date has passed", async () => {
    const { companyId, agentId } = await seedCompany();
    // Several hours overdue, as if the periodic scan missed every tick since
    // the deadline: still must be caught up, not abandoned.
    const publicationId = await seedScheduledPublication(companyId, agentId, new Date(Date.now() - 6 * 60 * 60 * 1000));

    await runOneFullScan();

    const created = await wakeIssues(companyId, publicationId);
    expect(created).toHaveLength(1);
    expect(created[0]?.assigneeAgentId).toBe(agentId);
    expect(created[0]?.status).toBe("todo");
    expect(created[0]?.title).toContain("bluesky_text");
  });

  it.each(["linkedin_text", "linkedin_text_media"] as const)("does not create a wake for manual publication %s", async (type) => {
    const { companyId, agentId } = await seedCompany();
    const publicationId = await seedScheduledPublication(companyId, agentId, new Date(Date.now() - 60_000), type);
    await runOneFullScan();
    expect(await wakeIssues(companyId, publicationId)).toHaveLength(0);
  });

  it("does not duplicate the wake issue across a second, independent scan (idempotent via the unique index)", async () => {
    const { companyId, agentId } = await seedCompany();
    const publicationId = await seedScheduledPublication(companyId, agentId, new Date(Date.now() - 60_000));

    await runOneFullScan();
    await runOneFullScan();

    const created = await wakeIssues(companyId, publicationId);
    expect(created).toHaveLength(1);
  });

  it("does not wake a cancelled overdue publication, including after restoration", async () => {
    const { companyId, agentId } = await seedCompany();
    const id = await seedScheduledPublication(companyId, agentId, new Date(Date.now() - 60_000));
    const service = publicationsService(db);
    const row = await service.get(companyId, id);
    const actor = { actorType: "user" as const, actorId: "board-user", agentId: null, userId: "board-user", runId: null, agentApiKeyId: null, responsibleUserId: "board-user", isHuman: true };
    const cancelled = await service.changeCancellation({ companyId, id, expectedVersion: row!.version, actor, cancel: true });
    await runOneFullScan();
    expect(await wakeIssues(companyId, id)).toHaveLength(0);
    await service.changeCancellation({ companyId, id, expectedVersion: cancelled.version, actor, cancel: false });
    await runOneFullScan();
    expect(await wakeIssues(companyId, id)).toHaveLength(0);
  });

  it("does not wake anything for a publication whose send date has not been reached yet", async () => {
    const { companyId, agentId } = await seedCompany();
    const publicationId = await seedScheduledPublication(companyId, agentId, new Date(Date.now() + 60 * 60 * 1000));

    await runOneFullScan();

    expect(await wakeIssues(companyId, publicationId)).toHaveLength(0);
  });

  it("does not scan, and creates no wake issue, while the publications plugin is not enabled", async () => {
    deactivate?.();
    deactivate = null;
    const { companyId, agentId } = await seedCompany();
    const publicationId = await seedScheduledPublication(companyId, agentId, new Date(Date.now() - 6 * 60 * 60 * 1000));

    await runOneFullScan();

    expect(await wakeIssues(companyId, publicationId)).toHaveLength(0);
  });
});
