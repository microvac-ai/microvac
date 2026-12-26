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
 * Cycle-3 adversarial review finding (docs/microvac/publications-transaction-
 * port.md): `logActivity`'s default call (no 3rd argument) publishes the
 * live/plugin event synchronously, from inside the caller's open DB
 * transaction — so a subscriber can observe a status/version change that a
 * later statement in the same transaction still rolls back. The fix buffers
 * every publication into a `postCommitPublications` array passed as
 * `logActivity`'s 3rd argument and flushes it (`publishPostCommit`) only
 * after `db.transaction` has resolved, mirroring the established pattern in
 * `server/src/services/github-connection-events.ts`.
 *
 * This proves the structural guarantee directly (every transactional
 * mutation's `recordActivity` call passes a real buffer array, never
 * `undefined`) rather than racing a live-event callback against Postgres's
 * network-timed COMMIT, which cannot deterministically distinguish
 * "published a few microseconds before commit" from "a few microseconds
 * after" and would make this test flaky in either direction.
 */
const external = resolveExternalTestDatabaseUrl("PAPERCLIP_PUBLICATIONS_TEST_DATABASE_URL");
const embeddedPostgresSupport = external ? { supported: true, reason: undefined } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres publications post-commit-publish test on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("publications activity publish timing", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let deactivate: (() => void) | null = null;

  beforeAll(async () => {
    if (external) await applyPendingMigrations(external);
    else tempDb = await startEmbeddedPostgresTestDatabase("paperclip-publications-postcommit-");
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

  it("buffers the validation_started activity's publication instead of firing it from inside the open transaction", async () => {
    const { companyId, agentId } = await seedCompany();
    const service = publicationsService(db);
    const actor: PublicationMutationActor = {
      actorType: "agent",
      actorId: agentId,
      agentId,
      userId: null,
      runId: null,
      agentApiKeyId: null,
      responsibleUserId: null,
      isHuman: false,
    };
    const created = await service.create({ companyId, type: "linkedin_text", content: { text: "Ready" }, actor });

    const logActivitySpy = vi.spyOn(activityLogging, "logActivity");
    const publishActivitySpy = vi.spyOn(activityLogging, "publishActivity");

    const updated = await service.startValidation({ companyId, id: created.id, expectedVersion: created.version, actor });

    const validationCall = logActivitySpy.mock.calls.find(
      ([, input]) => (input as { action?: string }).action === "publication.validation_started",
    );
    expect(validationCall, "startValidation must log its audit action").toBeDefined();
    // Red before the fix: `recordActivity` called `logActivity(db, input)`
    // with no 3rd argument, so `logActivity` published synchronously from
    // inside the transaction instead of buffering — this is exactly the
    // argument this asserts is present.
    const postCommitBuffer = validationCall![2];
    expect(Array.isArray(postCommitBuffer), "logActivity must receive a postCommitPublications buffer, not publish synchronously").toBe(true);

    // Green: the fix flushes that buffer (calling the real `publishActivity`)
    // only once `startValidation`'s own `await db.transaction(...)` — and
    // therefore the commit — has already resolved, matching the committed
    // row this asserts against.
    expect(publishActivitySpy).toHaveBeenCalled();
    const published = publishActivitySpy.mock.calls.map(([publication]) => publication)
      .find((publication) => (publication.payload as { entityId?: string; action?: string }).entityId === created.id
        && (publication.payload as { action?: string }).action === "publication.validation_started");
    expect(published).toBeDefined();
    expect(updated.status).toBe("text_review");
    expect(updated.version).toBe(created.version + 1);
  });
});
