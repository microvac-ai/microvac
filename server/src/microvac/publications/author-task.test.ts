import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  applyPendingMigrations,
  companies,
  createDb,
  issues,
  publicationVerdicts,
  publications,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { createDeliveryWorkCoordinator } from "../../services/delivery-work-coordinator.js";
import { activatePublications, publicationsService, type PublicationMutationActor } from "./port.js";
import { registerPublicationsAuthorTaskScan } from "./author-task-scan.js";
import { buildAuthorTaskContent, type PublicationAuthorTaskWakeDeps } from "./author-task.js";

const external = resolveExternalTestDatabaseUrl("PAPERCLIP_PUBLICATIONS_AUTHOR_TASK_TEST_DATABASE_URL");
const embeddedPostgresSupport = external ? { supported: true, reason: undefined } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres publications-author-task tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describe("buildAuthorTaskContent (pure)", () => {
  it("lists each item to rework with its comment, and each approved item whose next stage must be produced, separately", () => {
    const { title, description } = buildAuthorTaskContent("company-1", "lot-1", [
      { publicationId: "pub-a", type: "linkedin_text_media", decision: "rework", comment: "Raccourcir l'intro" },
      { publicationId: "pub-b", type: "linkedin_text_media", decision: "approve", comment: null },
    ]);
    expect(title).toContain("lot-1");
    expect(description).toContain("pub-a");
    expect(description).toContain("Raccourcir l'intro");
    expect(description).toContain("pub-b");
    // The two kinds are distinguished: a human reading the task must tell a
    // correction from a next-stage production apart (acceptance criterion).
    expect(description.indexOf("pub-a")).toBeLessThan(description.indexOf("pub-b"));
  });

  it("is self-sufficient: it names the read/correct/resubmit endpoints (MON-2099 review)", () => {
    const { description } = buildAuthorTaskContent("company-1", "lot-1", [
      { publicationId: "pub-a", type: "linkedin_text_media", decision: "rework", comment: "Raccourcir l'intro" },
    ]);
    expect(description).toContain("GET /companies/company-1/publications/{id}");
    expect(description).toContain("PATCH /companies/company-1/publications/{id}/content");
    expect(description).toContain("POST /companies/company-1/publications/{id}/start-validation");
  });
});

/**
 * ADR 0042 "Waking the author" (MON-2098): end-to-end coverage against a
 * real database and the real content-stage guard (`recordVerdict`), so this
 * is the test that proves the acceptance criteria actually hold once wired
 * together, not just that the pure builder formats text correctly.
 */
describeEmbeddedPostgres("publications author task (MON-2098)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let deactivate: (() => void) | null = null;

  beforeAll(async () => {
    if (external) await applyPendingMigrations(external);
    else tempDb = await startEmbeddedPostgresTestDatabase("paperclip-publications-author-task-");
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
    await db.delete(publicationVerdicts);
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
      name: "Author",
      role: "engineer",
      status: "idle",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });
    return { companyId, agentId };
  }

  function agentActor(agentId: string): PublicationMutationActor {
    return {
      actorType: "agent",
      actorId: agentId,
      agentId,
      userId: null,
      runId: null,
      agentApiKeyId: null,
      responsibleUserId: null,
      isHuman: false,
    };
  }

  /** Verdicts are reserved to a human actor (ADR 0042). */
  function humanActor(): PublicationMutationActor {
    return {
      actorType: "user",
      actorId: "board-user",
      agentId: null,
      userId: "board-user",
      runId: null,
      agentApiKeyId: null,
      responsibleUserId: null,
      isHuman: true,
    };
  }

  /** A spy `IssueAssignmentWakeupDeps`-shaped heartbeat to count real wakes (MON-2099 review). */
  function fakeHeartbeat(): { heartbeat: PublicationAuthorTaskWakeDeps["heartbeat"] & { wakeup: ReturnType<typeof vi.fn> } } {
    const wakeup = vi.fn().mockResolvedValue(undefined) as unknown as PublicationAuthorTaskWakeDeps["heartbeat"]["wakeup"] & ReturnType<typeof vi.fn>;
    return { heartbeat: { wakeup } };
  }

  function authorTasks(companyId: string) {
    return db.select().from(issues).where(and(
      eq(issues.companyId, companyId),
      eq(issues.originKind, "publication_author_task"),
    ));
  }

  async function createAndSubmit(companyId: string, agentId: string, lotKey: string) {
    const service = publicationsService(db);
    const created = await service.create({
      companyId,
      type: "linkedin_text_media",
      content: { text: "Draft text", lotKey },
      actor: agentActor(agentId),
    });
    return service.startValidation({ companyId, id: created.id, expectedVersion: created.version, actor: agentActor(agentId) });
  }

  it("creates one task per author and lot listing a rework item (with its comment) and an approve-with-next item, assigned to the author", async () => {
    const { companyId, agentId } = await seedCompany();
    const service = publicationsService(db);
    const lotKey = "lot-wake-1";

    const toRework = await createAndSubmit(companyId, agentId, lotKey);
    await service.rework({ companyId, id: toRework.id, expectedVersion: toRework.version, actor: humanActor(), comment: "Raccourcir l'intro" });

    const toProduceNext = await createAndSubmit(companyId, agentId, lotKey);
    await service.approve({ companyId, id: toProduceNext.id, expectedVersion: toProduceNext.version, actor: humanActor() });

    const created = await authorTasks(companyId);
    expect(created).toHaveLength(1);
    expect(created[0]?.assigneeAgentId).toBe(agentId);
    expect(created[0]?.status).toBe("todo");
    expect(created[0]?.description).toContain(toRework.id);
    expect(created[0]?.description).toContain("Raccourcir l'intro");
    expect(created[0]?.description).toContain(toProduceNext.id);
  });

  it("creates no task for a refusal, or for an approval with no next stage", async () => {
    const { companyId, agentId } = await seedCompany();
    const service = publicationsService(db);

    const rejected = await createAndSubmit(companyId, agentId, "lot-reject");
    await service.reject({ companyId, id: rejected.id, expectedVersion: rejected.version, actor: humanActor(), comment: "Hors charte" });

    const singleStage = await service.create({ companyId, type: "linkedin_text", content: { text: "Ready", lotKey: "lot-approve-final" }, actor: agentActor(agentId) });
    const submitted = await service.startValidation({ companyId, id: singleStage.id, expectedVersion: singleStage.version, actor: agentActor(agentId) });
    await service.approve({ companyId, id: submitted.id, expectedVersion: submitted.version, actor: humanActor() });

    expect(await authorTasks(companyId)).toHaveLength(0);
  });

  it("completes the still-open task on a second batch sent for the same lot, instead of creating another one", async () => {
    const { companyId, agentId } = await seedCompany();
    const service = publicationsService(db);
    const lotKey = "lot-wake-2";

    const first = await createAndSubmit(companyId, agentId, lotKey);
    await service.rework({ companyId, id: first.id, expectedVersion: first.version, actor: humanActor(), comment: "Première série" });
    const afterFirstSend = await authorTasks(companyId);
    expect(afterFirstSend).toHaveLength(1);

    const second = await createAndSubmit(companyId, agentId, lotKey);
    await service.rework({ companyId, id: second.id, expectedVersion: second.version, actor: humanActor(), comment: "Seconde série" });

    const afterSecondSend = await authorTasks(companyId);
    expect(afterSecondSend, "still one task, not a duplicate").toHaveLength(1);
    expect(afterSecondSend[0]?.id).toBe(afterFirstSend[0]?.id);
    expect(afterSecondSend[0]?.description).toContain(first.id);
    expect(afterSecondSend[0]?.description).toContain(second.id);
    expect(afterSecondSend[0]?.description).toContain("Seconde série");
  });

  it("wakes the author exactly once when the task is created, and not again for a second batch on the same still-open task (MON-2099 review)", async () => {
    const { companyId, agentId } = await seedCompany();
    const wake = fakeHeartbeat();
    const service = publicationsService(db, { authorTaskWake: wake });
    const lotKey = "lot-wake-count-1";

    const first = await createAndSubmit(companyId, agentId, lotKey);
    await service.rework({ companyId, id: first.id, expectedVersion: first.version, actor: humanActor(), comment: "Première série" });
    expect(wake.heartbeat.wakeup, "creating the task wakes the author once").toHaveBeenCalledTimes(1);
    expect(wake.heartbeat.wakeup).toHaveBeenCalledWith(agentId, expect.anything());

    const second = await createAndSubmit(companyId, agentId, lotKey);
    await service.rework({ companyId, id: second.id, expectedVersion: second.version, actor: humanActor(), comment: "Seconde série" });
    expect(wake.heartbeat.wakeup, "folding a second verdict into the still-open task wakes nobody again").toHaveBeenCalledTimes(1);
  });

  it("wakes the author exactly once for concurrent verdicts that materialize the same lot/author task (MON-2099 review)", async () => {
    const { companyId, agentId } = await seedCompany();
    const wake = fakeHeartbeat();
    const service = publicationsService(db, { authorTaskWake: wake });
    const lotKey = "lot-wake-concurrent";

    const first = await createAndSubmit(companyId, agentId, lotKey);
    const second = await createAndSubmit(companyId, agentId, lotKey);

    await Promise.all([
      service.rework({ companyId, id: first.id, expectedVersion: first.version, actor: humanActor(), comment: "Concurrent A" }),
      service.rework({ companyId, id: second.id, expectedVersion: second.version, actor: humanActor(), comment: "Concurrent B" }),
    ]);

    expect(await authorTasks(companyId)).toHaveLength(1);
    expect(wake.heartbeat.wakeup, "only the transaction that actually created the row wakes the author").toHaveBeenCalledTimes(1);
  });

  it("sends the resumed step back to review once the author resubmits it (acceptance criterion)", async () => {
    const { companyId, agentId } = await seedCompany();
    const service = publicationsService(db);
    const toRework = await createAndSubmit(companyId, agentId, "lot-wake-3");
    const reworked = await service.rework({ companyId, id: toRework.id, expectedVersion: toRework.version, actor: humanActor(), comment: "À revoir" });
    expect(reworked.status).toBe("in_production");

    const resubmitted = await service.startValidation({ companyId, id: reworked.id, expectedVersion: reworked.version, actor: agentActor(agentId) });
    expect(resubmitted.status).toBe("text_review");
  });

  it("catches up a verdict's task via the periodic scan when a crash skipped it, without creating a duplicate", async () => {
    const { companyId, agentId } = await seedCompany();
    const lotKey = "lot-crash-recovery";

    // Simulate a server stop between the verdict's own commit and the task
    // creation it would normally also do in that same transaction: write
    // the publication (in_production) and its rework verdict directly,
    // bypassing recordVerdict's ensureAuthorTask call entirely.
    const [row] = await db.insert(publications).values({
      companyId,
      type: "linkedin_text_media",
      status: "in_production",
      stageApprovals: {},
      content: { text: "Reworked once already", lotKey },
      createdByAgentId: agentId,
    }).returning();
    await db.insert(publicationVerdicts).values({
      companyId,
      publicationId: row!.id,
      stage: "text",
      publicationVersion: row!.version,
      decision: "rework",
      comment: "Manque une source",
      contentSnapshot: row!.content ?? {},
      actorType: "user",
      actorUserId: "board-user",
    });

    expect(await authorTasks(companyId), "nothing yet: the crash skipped task creation").toHaveLength(0);

    const wake = fakeHeartbeat();
    async function runOneFullScan() {
      const coordinator = createDeliveryWorkCoordinator({ owner: db, canRun: () => true, onError: (error) => { throw error; } });
      const worker = registerPublicationsAuthorTaskScan(coordinator, db, () => true, 10, { authorTaskWake: wake });
      await worker.ready;
      await coordinator.stop();
    }

    await runOneFullScan();
    const afterFirstScan = await authorTasks(companyId);
    expect(afterFirstScan, "the scan caught the verdict up").toHaveLength(1);
    expect(afterFirstScan[0]?.assigneeAgentId).toBe(agentId);
    expect(afterFirstScan[0]?.description).toContain("Manque une source");
    expect(wake.heartbeat.wakeup, "a crash-recovered task still wakes the author for real (MON-2099 review)").toHaveBeenCalledTimes(1);

    await runOneFullScan();
    expect(await authorTasks(companyId), "a repeat scan does not duplicate it").toHaveLength(1);
    expect(wake.heartbeat.wakeup, "a repeat scan pass over an already-open task wakes nobody again").toHaveBeenCalledTimes(1);
  });
});
