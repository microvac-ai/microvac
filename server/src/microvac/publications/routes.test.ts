import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { randomUUID } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import express from "express";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as activityLogging from "../../services/activity-log.js";
import {
  activityLog,
  agents,
  applyPendingMigrations,
  companies,
  createDb,
  publications,
  publicationVerdicts,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "../../__tests__/helpers/embedded-postgres.js";
import { errorHandler } from "../../middleware/index.js";
import { microvacPortsPlugin } from "../kernel/ports.js";
import { activatePublications, publicationsPort, resolveTrustedPublicationsApply } from "./port.js";
import { publicationsRoutes } from "./routes.js";
import { backfillPublicationsToContentStages } from "./content-stage-migration-backfill.js";

/**
 * HTTP-level coverage of the publications plugin against a real PostgreSQL
 * database. Cut over from Publications V1
 * (approve-phase/request-rework/authorize-send, phases "media_review" /
 * "editorial_review") to the ADR 0042 content-stage model in MON-2104: no V1
 * route, status or request field survives here — see
 * docs/microvac/adr/0042-content-stage-review-and-planning.md for the
 * contract. The invariants that outlive the cutover (company isolation,
 * optimistic locking, immutable outcomes, every verdict and planning a send
 * reserved to a human) are re-asserted below against the new routes/statuses.
 *
 * linkedin_text has a single stage ("text"); linkedin_text_media orders its
 * two stages "text" then "media" (ADR 0042 reverses V1's media-first order).
 */
const external = resolveExternalTestDatabaseUrl("PAPERCLIP_PUBLICATIONS_TEST_DATABASE_URL");
const embeddedPostgresSupport = external ? { supported: true, reason: undefined } : await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres publications tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("publications routes", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  // The `publications` plugin is normally activated by its own host face
  // (packages/microvac-publications/src/index.js); the routes answer 404
  // otherwise (MON-1838).
  let deactivate: (() => void) | null = null;

  beforeAll(async () => {
    if (external) await applyPendingMigrations(external);
    else tempDb = await startEmbeddedPostgresTestDatabase("paperclip-publications-");
    db = createDb(external ?? tempDb!.connectionString);
  }, 30_000);

  beforeEach(() => {
    deactivate = activatePublications();
  });

  afterEach(async () => {
    deactivate?.();
    deactivate = null;
    await db.delete(activityLog);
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

  function app(actor: Record<string, unknown>, errors?: unknown[]) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", publicationsRoutes(db));
    if (errors) testApp.use((err: unknown, _req: express.Request, _res: express.Response, next: express.NextFunction) => {
      errors.push(err);
      next(err);
    });
    testApp.use(errorHandler);
    return testApp;
  }

  function boardActor(companyId: string, userId = "board-user") {
    return { type: "board", source: "local_implicit", userId, companyIds: [companyId], isInstanceAdmin: false };
  }

  function agentActor(companyId: string, agentId: string) {
    return {
      type: "agent",
      source: "agent_key",
      companyId,
      agentId,
      keyId: null,
      keyScope: { kind: "standard" },
      runId: null,
    };
  }

  it("lets only the author propose a date without authorizing a send", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(agent).post(base).send({ type: "linkedin_text" }).expect(201)).body;
    const proposal = (await request(agent).post(`${base}/${created.id}/propose-date`)
      .send({ expectedVersion: created.version, proposedAt: "2027-01-10T09:00:00.000Z" }).expect(200)).body;
    expect(proposal).toMatchObject({ status: "draft", proposedAt: "2027-01-10T09:00:00.000Z", scheduledAt: null, version: created.version + 1 });
    await request(app(boardActor(companyId))).post(`${base}/${created.id}/propose-date`)
      .send({ expectedVersion: proposal.version, proposedAt: "2027-01-11T09:00:00.000Z" }).expect(403);
  });

  it("enforces author, tenant, status, date and optimistic concurrency for proposals", async () => {
    const { companyId, agentId } = await seedCompany();
    const other = await seedCompany("Other Co");
    const agent = app(agentActor(companyId, agentId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(agent).post(base).send({ type: "linkedin_text", content: { text: "hello" } }).expect(201)).body;
    const path = `${base}/${created.id}/propose-date`;
    const body = { expectedVersion: created.version, proposedAt: "2027-01-10T09:00:00Z" };
    await request(app(agentActor(companyId, other.agentId))).post(path).send(body).expect(403);
    await request(app(agentActor(other.companyId, other.agentId)))
      .post(`/api/companies/${other.companyId}/publications/${created.id}/propose-date`).send(body).expect(404);
    await request(agent).post(path).send({ ...body, proposedAt: "not-a-date" }).expect(400);
    await request(agent).post(path).send({ ...body, proposedAt: "2027-02-30T09:00:00Z" }).expect(400);
    await request(agent).post(path).send({ ...body, expectedVersion: created.version + 1 }).expect(409);
    for (const status of ["scheduled", "published", "to_verify", "failed", "cancelled"]) {
      await db.execute(sql`UPDATE publications SET status = ${status} WHERE id = ${created.id}`);
      await request(agent).post(path).send(body).expect(403);
    }
    await db.execute(sql`UPDATE publications SET status = 'draft' WHERE id = ${created.id}`);
    const responses = await Promise.all([request(agent).post(path).send(body), request(agent).post(path).send(body)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const updated = (await request(agent).get(`${base}/${created.id}`).expect(200)).body;
    expect(updated).toMatchObject({ status: created.status, content: created.content, stageApprovals: created.stageApprovals, scheduledAt: null, requestedScheduledAt: null, outcomeLink: null });
    expect(updated.proposedAt).toBe("2027-01-10T09:00:00.000Z");
  });

  it("returns empty proposed and requested dates for a new publication", async () => {
    const { companyId, agentId } = await seedCompany();
    const api = app(agentActor(companyId, agentId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(api).post(base).send({ type: "linkedin_text" }).expect(201)).body;
    const publication = (await request(api).get(`${base}/${created.id}`).expect(200)).body;
    expect(publication.proposedAt).toBeNull();
    expect(publication.requestedScheduledAt).toBeNull();
  });

  it("answers 404 while the publications plugin is not enabled (MON-1838)", async () => {
    deactivate?.();
    deactivate = null;
    const { companyId, agentId } = await seedCompany();
    await request(app(agentActor(companyId, agentId)))
      .post(`/api/companies/${companyId}/publications`)
      .send({ type: "linkedin_text" })
      .expect(404);
  });

  it("loads the real plugin for HTTP validation and a human-reserved rework against PostgreSQL", async () => {
    deactivate?.();
    deactivate = null;
    const root = new Context();
    try {
      await root.plugin(Loader, { baseUrl: new URL("../../../", import.meta.url).href });
      const trustedApply = await resolveTrustedPublicationsApply(root.loader);
      await root.plugin(microvacPortsPlugin({ publicationsPort: publicationsPort(trustedApply, root.loader) }));
      const id = await root.loader.create({ name: "@microvac/plugin-publications" });
      await root.loader.await();
      const { companyId, agentId } = await seedCompany();
      const agent = app(agentActor(companyId, agentId));
      const board = app(boardActor(companyId));
      const base = `/api/companies/${companyId}/publications`;
      const first = (await request(agent).post(base).send({ type: "linkedin_text_media", content: { text: "t", media: "m" } }).expect(201)).body;
      const started = (await request(agent).post(`${base}/${first.id}/start-validation`)
        .send({ expectedVersion: first.version }).expect(200)).body;
      expect(started.status).toBe("text_review");
      await request(agent).post(`${base}/${first.id}/start-validation`)
        .send({ expectedVersion: started.version }).expect(422);
      const second = (await request(agent).post(base).send({ type: "linkedin_text_media", content: { text: "t", media: "m" } }).expect(201)).body;
      const secondStarted = (await request(agent).post(`${base}/${second.id}/start-validation`)
        .send({ expectedVersion: second.version }).expect(200)).body;
      await request(agent).post(`${base}/${second.id}/rework`)
        .send({ expectedVersion: secondStarted.version, comment: "Needs another pass" }).expect(403);
      const reworked = (await request(board).post(`${base}/${second.id}/rework`)
        .send({ expectedVersion: secondStarted.version, comment: "Needs another pass" }).expect(200)).body;
      expect(reworked.status).toBe("in_production");
      await root.loader.update(id, { disabled: true });
      await root.loader.await();
      await request(agent).get(`${base}/${first.id}`).expect(404);
      await root.loader.update(id, { disabled: false });
      await root.loader.await();
      await request(agent).get(`${base}/${first.id}`).expect(200);
    } finally {
      await root.fiber.dispose();
    }
  });

  it("rolls back a written transition and audit when PostgreSQL rejects commit over HTTP", async () => {
    const { companyId, agentId } = await seedCompany();
    const errors: unknown[] = [];
    const api = app(agentActor(companyId, agentId), errors);
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(api).post(base).send({ type: "linkedin_text_media", content: { text: "t" } }).expect(201)).body;
    const before = await db.select().from(activityLog).where(eq(activityLog.companyId, companyId));
    const publishSpy = vi.spyOn(activityLogging, "publishActivity");
    await db.execute(sql`
      CREATE FUNCTION publications_test_fail_commit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action = 'publication.validation_started' THEN
          IF NOT EXISTS (SELECT 1 FROM publications WHERE id::text = NEW.entity_id AND status = 'text_review' AND version = 2)
             OR NOT EXISTS (SELECT 1 FROM activity_log WHERE id = NEW.id) THEN
            RAISE EXCEPTION 'test precondition: writes missing';
          END IF;
          RAISE EXCEPTION 'test rollback after both writes';
        END IF;
        RETURN NEW;
      END $$
    `);
    try {
      await db.execute(sql`
        CREATE CONSTRAINT TRIGGER publications_test_fail_commit
        AFTER INSERT ON activity_log DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION publications_test_fail_commit()
      `);
      await request(api).post(`${base}/${created.id}/start-validation`)
        .send({ expectedVersion: created.version }).expect(500);
      expect(errors).toHaveLength(1);
      expect(String(errors[0])).toContain("test rollback after both writes");
      const after = (await request(api).get(`${base}/${created.id}`).expect(200)).body;
      expect(after.status).toBe("draft");
      expect(after.version).toBe(created.version);
      expect(await db.select().from(activityLog).where(eq(activityLog.companyId, companyId))).toEqual(before);
      expect(publishSpy).not.toHaveBeenCalled();
    } finally {
      publishSpy.mockRestore();
      await db.execute(sql`DROP TRIGGER IF EXISTS publications_test_fail_commit ON activity_log`);
      await db.execute(sql`DROP FUNCTION publications_test_fail_commit()`);
    }
  });

  it("creates a draft linkedin_text_media publication with server-derived state", async () => {
    const { companyId, agentId } = await seedCompany();
    const res = await request(app(agentActor(companyId, agentId)))
      .post(`/api/companies/${companyId}/publications`)
      .send({ type: "linkedin_text_media", content: { text: "hello" } })
      .expect(201);
    expect(res.body.status).toBe("draft");
    expect(res.body.version).toBe(1);
    expect(res.body.stageApprovals).toEqual({});

    const [activity] = await db.select().from(activityLog).where(eq(activityLog.companyId, companyId));
    expect(activity?.action).toBe("publication.created");
  });

  it("merges a content edit without dropping unrelated fields", async () => {
    const { companyId, agentId } = await seedCompany();
    const api = app(agentActor(companyId, agentId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(api).post(base).send({
      type: "linkedin_text", content: { text: "original", lotKey: "lot-1", postId: "post-1", sourceIssue: "MON-1" },
    }).expect(201)).body;
    const updated = (await request(api).patch(`${base}/${created.id}/content`).send({
      expectedVersion: created.version, content: { text: "révisé" },
    }).expect(200)).body;
    expect(updated.content).toEqual({ text: "révisé", lotKey: "lot-1", postId: "post-1", sourceIssue: "MON-1" });
    expect((await request(api).get(`${base}/${created.id}`).expect(200)).body.content).toEqual(updated.content);
  });

  it("rejects an unknown publication type", async () => {
    const { companyId, agentId } = await seedCompany();
    await request(app(agentActor(companyId, agentId)))
      .post(`/api/companies/${companyId}/publications`)
      .send({ type: "tweet" })
      .expect(400);
  });

  it("rejects client-supplied status/stageApprovals fields (server-derived only)", async () => {
    const { companyId, agentId } = await seedCompany();
    await request(app(agentActor(companyId, agentId)))
      .post(`/api/companies/${companyId}/publications`)
      .send({ type: "linkedin_text", status: "published", stageApprovals: { text: true } })
      .expect(400);
  });

  it("walks a linkedin_text publication through validation to planning a send, every verdict and the plan reserved to a human", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));

    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;

    const started = (await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
      .send({ expectedVersion: created.version }).expect(200)).body;
    expect(started.status).toBe("text_review");

    // Agents cannot record a verdict even once validated.
    await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/approve`)
      .send({ expectedVersion: started.version })
      .expect(403);

    const approved = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/approve`)
      .send({ expectedVersion: started.version }).expect(200)).body;
    expect(approved.status).toBe("send_authorization");

    await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/plan`)
      .send({ expectedVersion: approved.version, scheduledAt: "2027-01-10T09:00:00.000Z" })
      .expect(403);

    const planned = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/plan`)
      .send({ expectedVersion: approved.version, scheduledAt: "2027-01-10T09:00:00.000Z" }).expect(200)).body;
    expect(planned.status).toBe("scheduled");
    expect(planned.scheduledAt).toBe("2027-01-10T09:00:00.000Z");

    const published = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/record-outcome`)
      .send({ expectedVersion: planned.version, outcome: "published", link: "https://linkedin.com/posts/example" }).expect(200)).body;
    expect(published.status).toBe("published");
  });

  it("requires a comment for rework and reject, makes it optional for approve and reopen", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;

    await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/rework`)
      .send({ expectedVersion: started.version })
      .expect(400);
    const reworked = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/rework`)
      .send({ expectedVersion: started.version, comment: "Tighten the opening line" })
      .expect(200)).body;
    expect(reworked.status).toBe("in_production");

    const restarted = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: reworked.version }).expect(200)).body;
    await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/reject`)
      .send({ expectedVersion: restarted.version })
      .expect(400);
    const rejected = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/reject`)
      .send({ expectedVersion: restarted.version, comment: "Off-brand tone" })
      .expect(200)).body;
    expect(rejected.status).toBe("rejected");

    // reopen: comment optional.
    const reopened = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/reopen`)
      .send({ expectedVersion: rejected.version })
      .expect(200)).body;
    expect(reopened.status).toBe("in_production");
  });

  it("rejects a transition with a stale expected version (optimistic locking)", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;

    await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
      .send({ expectedVersion: created.version }).expect(200);

    const res = await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
      .send({ expectedVersion: created.version })
      .expect(409);
    expect(res.body.error).toMatch(/version changed/i);
  });

  it("rejects an invalid transition: approving before submission, and approving a second time once already send-authorized", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;

    await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/approve`)
      .send({ expectedVersion: created.version })
      .expect(422);

    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;

    // linkedin_text has a single stage: once approved there is nothing left
    // under review, so a second approve is out of order.
    await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/approve`)
      .send({ expectedVersion: approved.version })
      .expect(422);
  });

  it("requires a non-blank stage field before the first submission", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: {} }).expect(201)).body;
    await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
      .send({ expectedVersion: created.version })
      .expect(422);
  });

  it("rejects cross-company reads and writes", async () => {
    const { companyId, agentId } = await seedCompany("Owner Co");
    const { companyId: otherCompanyId, agentId: otherAgentId } = await seedCompany("Other Co");
    const agent = app(agentActor(companyId, agentId));
    const otherAgent = app(agentActor(otherCompanyId, otherAgentId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text" }).expect(201)).body;

    await request(otherAgent).get(`/api/companies/${companyId}/publications/${created.id}`).expect(403);
    await request(otherAgent)
      .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
      .send({ expectedVersion: created.version })
      .expect(403);
  });

  it("processes bulk creation with per-item results and a mixed batch", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const res = await request(agent)
      .post(`/api/companies/${companyId}/publications/bulk`)
      .send({ items: [{ type: "linkedin_text" }, { type: "not_a_type" }, { type: "linkedin_text_media" }] })
      .expect(207);
    expect(res.body.results).toHaveLength(3);
    expect(res.body.results[0].ok).toBe(true);
    expect(res.body.results[1].ok).toBe(false);
    expect(res.body.results[2].ok).toBe(true);
  });

  it("processes bulk decisions with per-item results, rejects duplicate ids, and requires a human actor for the whole batch", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const first = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const second = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    await request(agent).post(`/api/companies/${companyId}/publications/${first.id}/start-validation`).send({ expectedVersion: first.version }).expect(200);
    await request(agent).post(`/api/companies/${companyId}/publications/${second.id}/start-validation`).send({ expectedVersion: second.version }).expect(200);

    const decisions = [
      { id: first.id, expectedVersion: 2, decision: "approve" },
      { id: first.id, expectedVersion: 2, decision: "approve" },
      { id: second.id, expectedVersion: 2, decision: "rework", comment: "needs more detail" },
    ];

    await request(agent)
      .post(`/api/companies/${companyId}/publications/decisions`)
      .send({ decisions })
      .expect(403);

    const res = await request(board)
      .post(`/api/companies/${companyId}/publications/decisions`)
      .send({ decisions })
      .expect(207);
    expect(res.body.results[0].ok).toBe(true);
    expect(res.body.results[0].publication.status).toBe("send_authorization");
    expect(res.body.results[1]).toMatchObject({ ok: false, code: "duplicate_in_batch" });
    expect(res.body.results[2].ok).toBe(true);
    expect(res.body.results[2].publication.status).toBe("in_production");
  });

  it("revalidates only the stage a content write touches: the stage under review is untouched, an already-approved stage resets it onward", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text_media", content: { text: "t", media: "m" } }).expect(201)).body;

    const textReview = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    expect(textReview.status).toBe("text_review");
    const textApproved = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: textReview.version }).expect(200)).body;
    expect(textApproved.status).toBe("in_production");
    expect(textApproved.stageApprovals).toEqual({ text: true });

    const mediaReview = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: textApproved.version }).expect(200)).body;
    expect(mediaReview.status).toBe("media_review");

    // Writing the field of the stage under review (not yet approved) keeps
    // every earlier approval untouched.
    const sameStageEdit = (await request(agent)
      .patch(`/api/companies/${companyId}/publications/${created.id}/content`)
      .send({ expectedVersion: mediaReview.version, content: { media: "m2" } }).expect(200)).body;
    expect(sameStageEdit.status).toBe("media_review");
    expect(sameStageEdit.stageApprovals).toEqual({ text: true });

    const mediaApproved = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: sameStageEdit.version }).expect(200)).body;
    expect(mediaApproved.status).toBe("send_authorization");
    expect(mediaApproved.stageApprovals).toEqual({ text: true, media: true });

    // Writing the field of an already-approved stage cancels that stage and
    // every stage after it — never an earlier, still-approved stage. The
    // reset keeps both keys present, demoted to false (never deleted): it
    // read the same whether a stage was never reached or explicitly undone.
    const reopeningEdit = (await request(agent)
      .patch(`/api/companies/${companyId}/publications/${created.id}/content`)
      .send({ expectedVersion: mediaApproved.version, content: { text: "t2" } }).expect(200)).body;
    expect(reopeningEdit.status).toBe("in_production");
    expect(reopeningEdit.stageApprovals).toEqual({ text: false, media: false });
  });

  it("rejects cross-company decisions (approve/rework/reject/reopen) and direct content writes", async () => {
    const { companyId, agentId } = await seedCompany("Owner Co");
    const { companyId: otherCompanyId, agentId: otherAgentId } = await seedCompany("Other Co");
    const agent = app(agentActor(companyId, agentId));
    // A session-scoped board actor (as opposed to the local_implicit single-
    // tenant board) is scoped to its own companyIds, like a real signed-in
    // user: see assertCompanyAccess in routes/authz.ts.
    const otherBoard = app({ type: "board", source: "session", userId: "other-board-user", companyIds: [otherCompanyId] });
    const otherAgent = app(agentActor(otherCompanyId, otherAgentId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
      .send({ expectedVersion: created.version }).expect(200)).body;

    await request(otherBoard)
      .post(`/api/companies/${companyId}/publications/${created.id}/approve`)
      .send({ expectedVersion: started.version })
      .expect(403);
    await request(otherBoard)
      .post(`/api/companies/${companyId}/publications/${created.id}/reject`)
      .send({ expectedVersion: started.version, comment: "x" })
      .expect(403);
    await request(otherAgent)
      .patch(`/api/companies/${companyId}/publications/${created.id}/content`)
      .send({ expectedVersion: started.version, content: { text: "hijacked" } })
      .expect(403);

    // The cross-company attempts above never touched the row.
    const [row] = await db.select().from(publications).where(eq(publications.id, created.id));
    expect(row?.version).toBe(started.version);
  });

  it("rejects resuming a transition once a publication has a terminal outcome", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2027-01-10T09:00:00.000Z" }).expect(200)).body;
    const published = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/record-outcome`).send({ expectedVersion: planned.version, outcome: "published", link: "https://linkedin.com/posts/example" }).expect(200)).body;
    expect(published.status).toBe("published");

    // Once published, no transition may be resumed: not re-validation, not a
    // second verdict, not a content change, not a second outcome silently
    // overwriting it.
    await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: published.version }).expect(422);
    await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: published.version }).expect(422);
    await request(agent).patch(`/api/companies/${companyId}/publications/${created.id}/content`).send({ expectedVersion: published.version, content: { text: "too late" } }).expect(422);
    await request(board).post(`/api/companies/${companyId}/publications/${created.id}/record-outcome`).send({ expectedVersion: published.version, outcome: "to_verify" }).expect(422);

    const [row] = await db.select().from(publications).where(eq(publications.id, created.id));
    expect(row?.status).toBe("published");
    expect(row?.version).toBe(published.version);
  });

  it("direct-edits content on a draft without moving status", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "first" } }).expect(201)).body;

    const edited = (await request(agent)
      .patch(`/api/companies/${companyId}/publications/${created.id}/content`)
      .send({ expectedVersion: created.version, content: { text: "second" } })
      .expect(200)).body;
    expect(edited.status).toBe("draft");
    expect(edited.content).toEqual({ text: "second" });
    expect(edited.version).toBe(created.version + 1);
  });

  it("rejects direct content edits across companies, on a stale version, and after a terminal outcome", async () => {
    const { companyId, agentId } = await seedCompany("Owner Co");
    const { companyId: otherCompanyId, agentId: otherAgentId } = await seedCompany("Other Co");
    const agent = app(agentActor(companyId, agentId));
    const otherAgent = app(agentActor(otherCompanyId, otherAgentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;

    await request(otherAgent)
      .patch(`/api/companies/${companyId}/publications/${created.id}/content`)
      .send({ expectedVersion: created.version, content: { text: "hijacked" } })
      .expect(403);

    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    await request(agent)
      .patch(`/api/companies/${companyId}/publications/${created.id}/content`)
      .send({ expectedVersion: created.version, content: { text: "stale" } })
      .expect(409);

    const approved = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2027-01-10T09:00:00.000Z" }).expect(200)).body;
    const published = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/record-outcome`).send({ expectedVersion: planned.version, outcome: "published", link: "https://linkedin.com/posts/example" }).expect(200)).body;

    await request(agent)
      .patch(`/api/companies/${companyId}/publications/${created.id}/content`)
      .send({ expectedVersion: published.version, content: { text: "too late" } })
      .expect(422);

    const [row] = await db.select().from(publications).where(eq(publications.id, created.id));
    expect(row?.status).toBe("published");
    expect(row?.version).toBe(published.version);
  });

  it("processes partial failures in a decisions batch without failing sibling items", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const ok = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const staleVersion = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    await request(agent).post(`/api/companies/${companyId}/publications/${ok.id}/start-validation`).send({ expectedVersion: ok.version }).expect(200);
    await request(agent).post(`/api/companies/${companyId}/publications/${staleVersion.id}/start-validation`).send({ expectedVersion: staleVersion.version }).expect(200);
    const missingId = randomUUID();

    const res = await request(board)
      .post(`/api/companies/${companyId}/publications/decisions`)
      .send({
        decisions: [
          { id: ok.id, expectedVersion: 2, decision: "approve" },
          { id: missingId, expectedVersion: 1, decision: "approve" },
          // Stale expectedVersion (the publication is already at version 2 after start-validation).
          { id: staleVersion.id, expectedVersion: 1, decision: "approve" },
        ],
      })
      .expect(207);
    expect(res.body.results[0]).toMatchObject({ ok: true, id: ok.id });
    expect(res.body.results[0].publication.status).toBe("send_authorization");
    expect(res.body.results[1]).toMatchObject({ ok: false, id: missingId, code: "not_found" });
    expect(res.body.results[2]).toMatchObject({ ok: false, id: staleVersion.id, code: "publication_version_conflict" });

    // The failed items never touched their rows.
    const [staleRow] = await db.select().from(publications).where(eq(publications.id, staleVersion.id));
    expect(staleRow?.status).toBe("text_review");
    expect(staleRow?.version).toBe(2);
  });

  it("detects a concurrent verdict race: exactly one of two racing approves wins, the other gets a 409 conflict", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;

    // Two verdicts race on the same expectedVersion (ticket requirement: "deux
    // verdicts simultanés sur la même version"). Only one may apply its
    // transition; the other must see a detected conflict, never a silent
    // double-apply or a lost update.
    const [first, second] = await Promise.all([
      request(board)
        .post(`/api/companies/${companyId}/publications/${created.id}/approve`)
        .send({ expectedVersion: started.version }),
      request(board)
        .post(`/api/companies/${companyId}/publications/${created.id}/approve`)
        .send({ expectedVersion: started.version }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);

    const winner = first.status === 200 ? first.body : second.body;
    expect(winner.version).toBe(started.version + 1);

    const [row] = await db.select().from(publications).where(eq(publications.id, created.id));
    expect(row?.version).toBe(started.version + 1);
    expect(row?.status).toBe("send_authorization");
    const verdictRows = await db.select().from(publicationVerdicts).where(eq(publicationVerdicts.publicationId, created.id));
    expect(verdictRows).toHaveLength(1);
  });

  it("detects a concurrent version race on a plain transition (start-validation), same lock", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;

    const [first, second] = await Promise.all([
      request(agent)
        .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
        .send({ expectedVersion: created.version }),
      request(agent)
        .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
        .send({ expectedVersion: created.version }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);

    const [row] = await db.select().from(publications).where(eq(publications.id, created.id));
    expect(row?.version).toBe(created.version + 1);
    expect(row?.status).toBe("text_review");
    const transitionLogs = await db.select().from(activityLog).where(eq(activityLog.entityId, created.id));
    const startedLogs = transitionLogs.filter((entry) => entry.action === "publication.validation_started");
    expect(startedLogs).toHaveLength(1);
  });

  it("rejects a published outcome without a verifiable link (MON-1650 acceptance criterion)", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2027-01-10T09:00:00.000Z" }).expect(200)).body;

    await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/record-outcome`)
      .send({ expectedVersion: planned.version, outcome: "published" })
      .expect(422);

    const invalid = await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/record-outcome`)
      .send({ expectedVersion: planned.version, outcome: "published", link: "not a URL" })
      .expect(400);
    expect(JSON.stringify(invalid.body)).toMatch(/url/i);

    // to_verify needs no link, and leaves the row untouched by the rejected attempt above.
    const toVerify = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/record-outcome`)
      .send({ expectedVersion: planned.version, outcome: "to_verify" })
      .expect(200)).body;
    expect(toVerify.status).toBe("to_verify");
    expect(toVerify.outcomeLink).toBeNull();
  });

  it("persists the verifiable link on a published outcome", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2027-01-10T09:00:00.000Z" }).expect(200)).body;

    const published = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/record-outcome`)
      .send({ expectedVersion: planned.version, outcome: "published", link: "https://linkedin.com/posts/example" })
      .expect(200)).body;
    expect(published.outcomeLink).toBe("https://linkedin.com/posts/example");

    const [row] = await db.select().from(publications).where(eq(publications.id, created.id));
    expect(row?.outcomeLink).toBe("https://linkedin.com/posts/example");
  });

  it("plans the send date atomically, reschedules it afterwards from any actor (MON-1650 acceptance criterion)", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;

    // Too early: send is not authorized yet.
    await request(agent)
      .patch(`/api/companies/${companyId}/publications/${created.id}/schedule`)
      .send({ expectedVersion: created.version, scheduledAt: "2027-01-10T09:00:00Z" })
      .expect(422);

    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;

    await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/plan`)
      .send({ expectedVersion: approved.version, scheduledAt: "2027-01-10T09:00:00.000Z" })
      .expect(403);

    const planned = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/plan`)
      .send({ expectedVersion: approved.version, scheduledAt: "2027-01-10T09:00:00.000Z" })
      .expect(200)).body;
    expect(planned.status).toBe("scheduled");
    expect(planned.scheduledAt).toBe("2027-01-10T09:00:00.000Z");

    // Modifiable: the agent (or a human) can move the date without re-planning.
    const rescheduled = (await request(agent)
      .patch(`/api/companies/${companyId}/publications/${created.id}/schedule`)
      .send({ expectedVersion: planned.version, scheduledAt: "2027-02-01T09:00:00.000Z" })
      .expect(200)).body;
    expect(rescheduled.scheduledAt).toBe("2027-02-01T09:00:00.000Z");
  });

  it("keeps the planned date when an agent requests an advance after a postponement", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(agent).post(base).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`${base}/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`${base}/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`${base}/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2027-01-10T09:00:00Z" }).expect(200)).body;
    const later = (await request(agent).patch(`${base}/${created.id}/schedule`).send({ expectedVersion: planned.version, scheduledAt: "2027-02-01T09:00:00Z" }).expect(200)).body;
    const advance = (await request(agent).patch(`${base}/${created.id}/schedule`).send({ expectedVersion: later.version, scheduledAt: "2027-01-15T09:00:00Z" }).expect(200)).body;
    expect(advance).toMatchObject({ scheduledAt: "2027-02-01T09:00:00.000Z", requestedScheduledAt: "2027-01-15T09:00:00.000Z", version: later.version + 1 });
    const confirmed = (await request(board).patch(`${base}/${created.id}/schedule`).send({ expectedVersion: advance.version, scheduledAt: "2027-01-12T09:00:00Z" }).expect(200)).body;
    expect(confirmed).toMatchObject({ scheduledAt: "2027-01-12T09:00:00.000Z", requestedScheduledAt: null });
  });

  it("only lets humans cancel and restore a planned publication without retaining dates", async () => {
    const { companyId, agentId } = await seedCompany();
    const other = await seedCompany("Other Co");
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(agent).post(base).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    await request(board).post(`${base}/${created.id}/cancel`).send({ expectedVersion: created.version }).expect(422);
    const proposed = (await request(agent).post(`${base}/${created.id}/propose-date`).send({ expectedVersion: created.version, proposedAt: "2099-01-10T09:00:00Z" }).expect(200)).body;
    const started = (await request(agent).post(`${base}/${created.id}/start-validation`).send({ expectedVersion: proposed.version }).expect(200)).body;
    const approved = (await request(board).post(`${base}/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`${base}/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2099-02-01T09:00:00Z" }).expect(200)).body;
    const advance = (await request(agent).patch(`${base}/${created.id}/schedule`).send({ expectedVersion: planned.version, scheduledAt: "2099-01-15T09:00:00Z" }).expect(200)).body;
    const cancel = `${base}/${created.id}/cancel`;
    await request(agent).post(cancel).send({ expectedVersion: advance.version }).expect(403);
    await request(app(boardActor(other.companyId))).post(`/api/companies/${other.companyId}/publications/${created.id}/cancel`).send({ expectedVersion: advance.version }).expect(404);
    await request(board).post(cancel).send({ expectedVersion: planned.version }).expect(409);
    const cancelled = (await request(board).post(cancel).send({ expectedVersion: advance.version }).expect(200)).body;
    expect(cancelled).toMatchObject({ status: "cancelled", scheduledAt: null, proposedAt: null, requestedScheduledAt: null, stageApprovals: approved.stageApprovals, version: advance.version + 1 });
    const restore = `${base}/${created.id}/restore`;
    await request(agent).post(restore).send({ expectedVersion: cancelled.version }).expect(403);
    await request(app(boardActor(other.companyId))).post(`/api/companies/${other.companyId}/publications/${created.id}/restore`).send({ expectedVersion: cancelled.version }).expect(404);
    await request(board).post(restore).send({ expectedVersion: advance.version }).expect(409);
    const attempts = await Promise.all([
      request(board).post(restore).send({ expectedVersion: cancelled.version }),
      request(board).post(restore).send({ expectedVersion: cancelled.version }),
    ]);
    expect(attempts.map((response) => response.status).sort()).toEqual([200, 409]);
    const restored = attempts.find((response) => response.status === 200)!.body;
    expect(restored).toMatchObject({ status: "send_authorization", scheduledAt: null, proposedAt: null, requestedScheduledAt: null, stageApprovals: approved.stageApprovals });
    await request(board).post(restore).send({ expectedVersion: restored.version }).expect(422);
  });

  it("lets only a human accept an outstanding advance at the expected version", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(agent).post(base).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`${base}/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`${base}/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`${base}/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2099-02-01T09:00:00Z" }).expect(200)).body;
    const advance = (await request(agent).patch(`${base}/${created.id}/schedule`).send({ expectedVersion: planned.version, scheduledAt: "2099-01-15T09:00:00Z" }).expect(200)).body;
    const path = `${base}/${created.id}/accept-advance`;
    await request(agent).post(path).send({ expectedVersion: advance.version }).expect(403);
    await request(board).post(path).send({ expectedVersion: planned.version }).expect(409);
    const result = (await request(board).post(path).send({ expectedVersion: advance.version }).expect(200)).body;
    expect(result).toMatchObject({ scheduledAt: "2099-01-15T09:00:00.000Z", requestedScheduledAt: null, version: advance.version + 1 });
  });

  it("declines an advance without changing the planned date and serializes decisions", async () => {
    const { companyId, agentId } = await seedCompany();
    const other = await seedCompany("Other Co");
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(agent).post(base).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`${base}/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`${base}/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`${base}/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2099-02-01T09:00:00Z" }).expect(200)).body;
    const advance = (await request(agent).patch(`${base}/${created.id}/schedule`).send({ expectedVersion: planned.version, scheduledAt: "2099-01-15T09:00:00Z" }).expect(200)).body;
    const body = { expectedVersion: advance.version };
    const decline = `${base}/${created.id}/decline-advance`;
    await request(agent).post(decline).send(body).expect(403);
    await request(app(boardActor(other.companyId))).post(`/api/companies/${other.companyId}/publications/${created.id}/decline-advance`).send(body).expect(404);
    const outcomes = await Promise.all([request(board).post(decline).send(body), request(board).post(decline).send(body)]);
    expect(outcomes.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(outcomes.find((response) => response.status === 200)?.body).toMatchObject({ scheduledAt: "2099-02-01T09:00:00.000Z", requestedScheduledAt: null });
    await request(board).post(decline).send({ expectedVersion: advance.version + 1 }).expect(422);
  });

  it("hides expired requests on read and refuses to accept them", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(agent).post(base).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`${base}/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`${base}/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`${base}/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2099-02-01T09:00:00Z" }).expect(200)).body;
    const advance = (await request(agent).patch(`${base}/${created.id}/schedule`).send({ expectedVersion: planned.version, scheduledAt: "2020-01-15T09:00:00Z" }).expect(200)).body;
    const read = (await request(board).get(`${base}/${created.id}`).expect(200)).body;
    expect(read).toMatchObject({ scheduledAt: "2099-02-01T09:00:00.000Z", requestedScheduledAt: null, version: advance.version });
    await request(board).post(`${base}/${created.id}/accept-advance`).send({ expectedVersion: advance.version }).expect(422);
  });

  it("scopes rescheduling and serializes conflicting requests", async () => {
    const { companyId, agentId } = await seedCompany();
    const other = await seedCompany("Other Co");
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(agent).post(base).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`${base}/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`${base}/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`${base}/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2027-02-01T09:00:00Z" }).expect(200)).body;
    const path = `${base}/${created.id}/schedule`;
    const body = { expectedVersion: planned.version, scheduledAt: "2027-01-15T09:00:00Z" };
    await request(app(agentActor(other.companyId, other.agentId))).patch(path).send(body).expect(403);
    await request(app(agentActor(other.companyId, other.agentId)))
      .patch(`/api/companies/${other.companyId}/publications/${created.id}/schedule`).send(body).expect(404);
    await request(agent).patch(path).send({ ...body, scheduledAt: "2027-02-30T09:00:00Z" }).expect(400);
    await request(agent).patch(path).send({ ...body, expectedVersion: planned.version - 1 }).expect(409);
    const responses = await Promise.all([request(agent).patch(path).send(body), request(board).patch(path).send(body)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const result = (await request(agent).get(`${base}/${created.id}`).expect(200)).body;
    expect(result.version).toBe(planned.version + 1);
    if (responses[0].status === 200) {
      expect(result).toMatchObject({ scheduledAt: "2027-02-01T09:00:00.000Z", requestedScheduledAt: "2027-01-15T09:00:00.000Z" });
    } else {
      expect(result).toMatchObject({ scheduledAt: "2027-01-15T09:00:00.000Z", requestedScheduledAt: null });
    }
  });

  it("uses a proposed date only as fallback and denies an agent when no date exists", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const base = `/api/companies/${companyId}/publications`;
    const created = (await request(agent).post(base).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`${base}/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`${base}/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    const planned = (await request(board).post(`${base}/${created.id}/plan`).send({ expectedVersion: approved.version, scheduledAt: "2027-02-01T09:00:00Z" }).expect(200)).body;
    await db.execute(sql`UPDATE publications SET scheduled_at = NULL, proposed_at = '2027-02-01T09:00:00Z' WHERE id = ${created.id}`);
    const path = `${base}/${created.id}/schedule`;
    const requested = (await request(agent).patch(path).send({ expectedVersion: planned.version, scheduledAt: "2027-01-15T09:00:00Z" }).expect(200)).body;
    expect(requested).toMatchObject({ scheduledAt: null, requestedScheduledAt: "2027-01-15T09:00:00.000Z" });
    await db.execute(sql`UPDATE publications SET proposed_at = NULL WHERE id = ${created.id}`);
    await request(agent).patch(path).send({ expectedVersion: requested.version, scheduledAt: "2027-03-01T09:00:00Z" }).expect(403);
  });

  it("lists publications whose proposed date has passed, without clearing a missed deadline (MON-1650 acceptance criterion)", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "t" } }).expect(201)).body;
    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    const approved = (await request(board).post(`/api/companies/${companyId}/publications/${created.id}/approve`).send({ expectedVersion: started.version }).expect(200)).body;
    await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/plan`)
      .send({ expectedVersion: approved.version, scheduledAt: "2020-01-01T00:00:00.000Z" })
      .expect(200);

    const due = (await request(agent).get(`/api/companies/${companyId}/publications/due`).expect(200)).body;
    expect(due.map((p: { id: string }) => p.id)).toContain(created.id);

    // The missed deadline is still there to be caught up — nothing abandons it or clears scheduledAt.
    const [row] = await db.select().from(publications).where(eq(publications.id, created.id));
    expect(row?.status).toBe("scheduled");
    expect(row?.scheduledAt?.toISOString()).toBe("2020-01-01T00:00:00.000Z");
  });

  describe("GET .../verdicts (ADR 0042 \"Verdicts\", MON-2103)", () => {
    it("answers 404 for an unknown publication", async () => {
      const { companyId, agentId } = await seedCompany();
      await request(app(agentActor(companyId, agentId)))
        .get(`/api/companies/${companyId}/publications/${randomUUID()}/verdicts`)
        .expect(404);
    });

    it("rejects a cross-company read", async () => {
      const { companyId, agentId } = await seedCompany("Owner Co");
      const { companyId: otherCompanyId, agentId: otherAgentId } = await seedCompany("Other Co");
      const created = (await request(app(agentActor(companyId, agentId)))
        .post(`/api/companies/${companyId}/publications`)
        .send({ type: "linkedin_text" }).expect(201)).body;

      await request(app(agentActor(otherCompanyId, otherAgentId)))
        .get(`/api/companies/${companyId}/publications/${created.id}/verdicts`)
        .expect(403);
    });

    it("answers an empty list before any verdict is recorded", async () => {
      const { companyId, agentId } = await seedCompany();
      const created = (await request(app(agentActor(companyId, agentId)))
        .post(`/api/companies/${companyId}/publications`)
        .send({ type: "linkedin_text" }).expect(201)).body;

      const res = await request(app(agentActor(companyId, agentId)))
        .get(`/api/companies/${companyId}/publications/${created.id}/verdicts`)
        .expect(200);
      expect(res.body).toEqual([]);
    });

    it("records a verdict row transactionally for each decision, pinning the judged version, stage and content", async () => {
      const { companyId, agentId } = await seedCompany();
      const agent = app(agentActor(companyId, agentId));
      const board = app(boardActor(companyId));
      const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text", content: { text: "v1" } }).expect(201)).body;
      const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
      await request(board)
        .post(`/api/companies/${companyId}/publications/${created.id}/reject`)
        .send({ expectedVersion: started.version, comment: "Off-brand tone" })
        .expect(200);

      const res = await request(agent)
        .get(`/api/companies/${companyId}/publications/${created.id}/verdicts`)
        .expect(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({
        stage: "text",
        decision: "reject",
        comment: "Off-brand tone",
        publicationVersion: started.version,
        actorType: "user",
      });

      const rows = await db.select().from(publicationVerdicts).where(eq(publicationVerdicts.publicationId, created.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.contentSnapshot).toEqual({ text: "v1" });
    });

    it("relays the append-only log, oldest first, scoped to the publication's own company", async () => {
      const { companyId, agentId } = await seedCompany("Owner Co");
      const { companyId: otherCompanyId, agentId: otherAgentId } = await seedCompany("Other Co");
      const created = (await request(app(agentActor(companyId, agentId)))
        .post(`/api/companies/${companyId}/publications`)
        .send({ type: "linkedin_text_media" }).expect(201)).body;
      const otherPublication = (await request(app(agentActor(otherCompanyId, otherAgentId)))
        .post(`/api/companies/${otherCompanyId}/publications`)
        .send({ type: "linkedin_text" })
        .expect(201)).body;

      const base = {
        companyId,
        publicationId: created.id,
        publicationVersion: 1,
        contentSnapshot: { text: "v1" },
        actorType: "user" as const,
        actorUserId: "board-user",
      };
      await db.insert(publicationVerdicts).values({ ...base, stage: "media", decision: "reject", comment: "blurry" });
      await new Promise((resolve) => setTimeout(resolve, 5));
      await db.insert(publicationVerdicts).values({
        ...base,
        stage: "media",
        decision: "approve",
        comment: null,
        publicationVersion: 2,
      });
      // Noise: a verdict against a different publication/company must never leak in.
      await db.insert(publicationVerdicts).values({
        companyId: otherCompanyId,
        publicationId: otherPublication.id,
        stage: "text",
        publicationVersion: 1,
        decision: "approve",
        contentSnapshot: {},
        actorType: "user",
        actorUserId: "other-user",
      });

      const res = await request(app(agentActor(companyId, agentId)))
        .get(`/api/companies/${companyId}/publications/${created.id}/verdicts`)
        .expect(200);
      expect(res.body).toHaveLength(2);
      expect(res.body[0]).toMatchObject({ stage: "media", decision: "reject", comment: "blurry", publicationVersion: 1 });
      expect(res.body[1]).toMatchObject({ stage: "media", decision: "approve", comment: null, publicationVersion: 2 });
      expect(res.body.every((v: { publicationId: string }) => v.publicationId === created.id)).toBe(true);
    });
  });

  describe("backfillPublicationsToContentStages (ADR 0042 migration, MON-2103, rebranched to startup by MON-2104)", () => {
    async function rawPublication(
      companyId: string,
      createdByAgentId: string,
      overrides: Partial<typeof publications.$inferInsert> = {},
    ) {
      const [row] = await db
        .insert(publications)
        .values({
          companyId,
          createdByAgentId,
          type: "linkedin_text",
          status: "draft",
          version: 1,
          content: {},
          stageApprovals: {},
          ...overrides,
        })
        .returning();
      return row!;
    }

    it("migrates every V1 status/phaseApprovals combination for both publication types, across two companies, without cross-company leakage", async () => {
      const { companyId: companyA, agentId: agentA } = await seedCompany("Alpha Co");
      const { companyId: companyB, agentId: agentB } = await seedCompany("Beta Co");

      const aDraft = await rawPublication(companyA, agentA, { status: "draft", stageApprovals: {} });
      // The physical JSONB rows below hold the pre-migration (V1) shape on
      // purpose, even though `rawPublication`'s TS type is the new one: that
      // is exactly the backfill's input. Cast documents the gap, not creates it.
      const aTextOnlyUnderReview = await rawPublication(companyA, agentA, {
        type: "linkedin_text",
        status: "editorial_review" as never,
        stageApprovals: {},
      });
      const aMediaFirstNothingApproved = await rawPublication(companyA, agentA, {
        type: "linkedin_text_media",
        status: "media_review" as never,
        stageApprovals: {},
      });
      const aMediaApprovedAwaitingText = await rawPublication(companyA, agentA, {
        type: "linkedin_text_media",
        status: "editorial_review" as never,
        stageApprovals: { media_review: true } as never,
      });
      const aSendAuthorization = await rawPublication(companyA, agentA, {
        type: "linkedin_text_media",
        status: "send_authorization",
        stageApprovals: { media_review: true, editorial_review: true } as never,
      });

      const bTextApprovedUnderMediaReview = await rawPublication(companyB, agentB, {
        type: "linkedin_text_media",
        status: "media_review",
        stageApprovals: { editorial_review: true } as never,
      });
      const bPublished = await rawPublication(companyB, agentB, {
        type: "linkedin_text",
        status: "published",
        stageApprovals: { editorial_review: true } as never,
      });

      const result = await backfillPublicationsToContentStages(db);
      expect(result.migrated).toBeGreaterThanOrEqual(6);

      const reread = async (id: string) => (await db.select().from(publications).where(eq(publications.id, id)))[0]!;

      // draft: untouched (both models agree).
      expect(await reread(aDraft.id)).toMatchObject({ status: "draft", stageApprovals: {} });
      // linkedin_text's only phase: editorial_review -> text_review.
      expect(await reread(aTextOnlyUnderReview.id)).toMatchObject({ status: "text_review", stageApprovals: {} });
      // linkedin_text_media at V1's first phase (media_review), nothing approved
      // -> ADR 0042 reverses the order: text_review, not media_review.
      expect(await reread(aMediaFirstNothingApproved.id)).toMatchObject({ status: "text_review", stageApprovals: {} });
      // media already approved, waiting on V1's editorial_review -> still text_review
      // (new order), keeping the media approval.
      expect(await reread(aMediaApprovedAwaitingText.id)).toMatchObject({
        status: "text_review",
        stageApprovals: { media: true },
      });
      // send_authorization: every phase mapped to approved.
      expect(await reread(aSendAuthorization.id)).toMatchObject({
        status: "send_authorization",
        stageApprovals: { text: true, media: true },
      });
      // Company B, unaffected by company A's rows above:
      // text approved, waiting on V1's media_review -> new model's media_review too (order unchanged for this case).
      expect(await reread(bTextApprovedUnderMediaReview.id)).toMatchObject({
        status: "media_review",
        stageApprovals: { text: true },
      });
      expect(await reread(bPublished.id)).toMatchObject({ status: "published", stageApprovals: { text: true } });

      // Company isolation: every row kept its own companyId.
      expect((await reread(bTextApprovedUnderMediaReview.id)).companyId).toBe(companyB);
      expect((await reread(aSendAuthorization.id)).companyId).toBe(companyA);

      // Idempotent: a second pass finds nothing left to migrate, and does not
      // re-touch the ambiguous "media_review" collision case (new model's
      // media_review vs V1's media_review) from company B.
      const second = await backfillPublicationsToContentStages(db);
      expect(second.migrated).toBe(0);
      expect(await reread(bTextApprovedUnderMediaReview.id)).toMatchObject({
        status: "media_review",
        stageApprovals: { text: true },
      });
    });
  });
});
