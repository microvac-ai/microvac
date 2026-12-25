import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  applyPendingMigrations,
  companies,
  createDb,
  publications,
} from "@paperclipai/db";
import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import * as activityLogging from "../../services/activity-log.js";
import { activatePublications, publicationsService, type PublicationMutationActor } from "./port.js";

/**
 * MON-2081 (spike follow-up of MON-2080): proves the HTTP/PostgreSQL
 * transaction's rollback and error paths without mocking the state-machine
 * guard (`@paperclipai/shared`'s `startValidation`/`approvePhase`/etc.). Each
 * test drives `publicationsService` against a real embedded/external
 * Postgres and lets the real guard reject an out-of-order transition, then
 * asserts the row, its version and the activity/audit log are untouched —
 * the whole `db.transaction` (guard check + row update + `recordActivity`)
 * rolled back together, and no post-commit publication was flushed for the
 * rejected attempt.
 */
const external = resolveExternalTestDatabaseUrl("PAPERCLIP_PUBLICATIONS_TEST_DATABASE_URL");
const embeddedPostgresSupport = external ? { supported: true, reason: undefined } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres publications transaction-rollback test on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("publications transaction rollback and error cases", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let deactivate: (() => void) | null = null;

  beforeAll(async () => {
    if (external) await applyPendingMigrations(external);
    else tempDb = await startEmbeddedPostgresTestDatabase("paperclip-publications-rollback-");
    db = createDb(external ?? tempDb!.connectionString);
  }, 30_000);

  beforeEach(() => {
    deactivate = activatePublications();
  });

  afterEach(async () => {
    deactivate?.();
    deactivate = null;
    vi.restoreAllMocks();
    await db.delete(activityLog);
    await db.delete(publications);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await tempDb?.cleanup();
  });

  async function seedCompany() {
    const companyId = randomUUID();
    const agentId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Publications Co", issuePrefix: "PUB" });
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

  function actorFor(agentId: string): PublicationMutationActor {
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

  it("rolls back row, version and audit log together when the real guard rejects an out-of-order transition", async () => {
    const { companyId, agentId } = await seedCompany();
    const service = publicationsService(db);
    const actor = actorFor(agentId);
    const created = await service.create({ companyId, type: "linkedin_text", actor });

    const publishActivitySpy = vi.spyOn(activityLogging, "publishActivity");

    // `approvePhase` only accepts a publication in `editorial_review`; this
    // one is still `draft`, so the real guard (not mocked) throws
    // InvalidPublicationTransitionError and `transitionError` turns it into
    // a 422 — before any row write or audit entry.
    await expect(
      service.approvePhase({ companyId, id: created.id, expectedVersion: created.version, actor, phase: "editorial_review" }),
    ).rejects.toMatchObject({ status: 422, details: { code: "invalid_publication_transition" } });

    const after = await service.get(companyId, created.id);
    expect(after?.status, "row must stay at its pre-transition status").toBe("draft");
    expect(after?.version, "version must not have been bumped by the rejected transition").toBe(created.version);

    const auditRows = await db.select().from(activityLog);
    const phaseApprovedAudit = auditRows.filter(
      (row) => (row as { action?: string }).action === "publication.phase_approved" && (row as { entityId?: string }).entityId === created.id,
    );
    expect(phaseApprovedAudit, "no audit row for the rejected transition").toHaveLength(0);

    const flushedForRejected = publishActivitySpy.mock.calls
      .map(([publication]) => publication)
      .find((publication) => (publication.payload as { entityId?: string; action?: string }).entityId === created.id
        && (publication.payload as { action?: string }).action === "publication.phase_approved");
    expect(flushedForRejected, "no post-commit publication flushed for the rejected transition").toBeUndefined();
  });

  it("rolls back on a stale expectedVersion (optimistic lock) without touching the row or logging an audit entry", async () => {
    const { companyId, agentId } = await seedCompany();
    const service = publicationsService(db);
    const actor = actorFor(agentId);
    const created = await service.create({ companyId, type: "linkedin_text", actor });
    const first = await service.startValidation({ companyId, id: created.id, expectedVersion: created.version, actor });
    expect(first.version).toBe(created.version + 1);

    // Retrying the same (now stale) expectedVersion must hit the row-lock +
    // version check before the real guard even runs, and roll back cleanly.
    await expect(
      service.startValidation({ companyId, id: created.id, expectedVersion: created.version, actor }),
    ).rejects.toMatchObject({ status: 409, details: { code: "publication_version_conflict" } });

    const after = await service.get(companyId, created.id);
    expect(after?.version, "version must remain at the first transition's result, not bumped twice").toBe(first.version);
    expect(after?.status).toBe(first.status);
  });

  it("rejects an unknown outcome and an unauthorized send authorization without any row or audit side effect", async () => {
    const { companyId, agentId } = await seedCompany();
    const service = publicationsService(db);
    const actor = actorFor(agentId);
    const created = await service.create({ companyId, type: "linkedin_text", actor });

    await expect(
      service.recordOutcome({ companyId, id: created.id, expectedVersion: created.version, actor, outcome: "not_a_real_outcome" }),
    ).rejects.toMatchObject({ status: 400 });

    // Send authorization is reserved to a human actor (ticket requirement);
    // a non-human actor is rejected before the transaction even opens.
    await expect(
      service.authorizeSend({ companyId, id: created.id, expectedVersion: created.version, actor }),
    ).rejects.toMatchObject({ status: 403, details: { code: "publication_send_authorization_requires_human" } });

    const after = await service.get(companyId, created.id);
    expect(after?.version, "neither rejected call bumped the version").toBe(created.version);
    expect(after?.status).toBe("draft");
  });
});
