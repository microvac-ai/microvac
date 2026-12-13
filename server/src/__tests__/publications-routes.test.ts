import { resolveExternalTestDatabaseUrl } from "./helpers/external-test-database.js";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  applyPendingMigrations,
  companies,
  createDb,
  publications,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { publicationsRoutes } from "../routes/publications.js";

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

  beforeAll(async () => {
    if (external) await applyPendingMigrations(external);
    else tempDb = await startEmbeddedPostgresTestDatabase("paperclip-publications-");
    db = createDb(external ?? tempDb!.connectionString);
  }, 30_000);

  afterEach(async () => {
    await db.delete(activityLog);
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

  function app(actor: Record<string, unknown>) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", publicationsRoutes(db));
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

  it("creates a draft linkedin_text_media publication with server-derived state", async () => {
    const { companyId, agentId } = await seedCompany();
    const res = await request(app(agentActor(companyId, agentId)))
      .post(`/api/companies/${companyId}/publications`)
      .send({ type: "linkedin_text_media", content: { text: "hello" } })
      .expect(201);
    expect(res.body.status).toBe("draft");
    expect(res.body.version).toBe(1);
    expect(res.body.phaseApprovals).toEqual({});

    const [activity] = await db.select().from(activityLog).where(eq(activityLog.companyId, companyId));
    expect(activity?.action).toBe("publication.created");
  });

  it("rejects an unknown publication type", async () => {
    const { companyId, agentId } = await seedCompany();
    await request(app(agentActor(companyId, agentId)))
      .post(`/api/companies/${companyId}/publications`)
      .send({ type: "tweet" })
      .expect(400);
  });

  it("rejects client-supplied status/phaseApprovals fields (server-derived only)", async () => {
    const { companyId, agentId } = await seedCompany();
    await request(app(agentActor(companyId, agentId)))
      .post(`/api/companies/${companyId}/publications`)
      .send({ type: "linkedin_text", status: "published", phaseApprovals: { editorial_review: true } })
      .expect(400);
  });

  it("walks a linkedin_text publication through validation to send authorization reserved to a human", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const board = app(boardActor(companyId));

    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text" }).expect(201)).body;

    const started = (await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
      .send({ expectedVersion: created.version }).expect(200)).body;
    expect(started.status).toBe("editorial_review");

    // Agents cannot authorize send even once validated.
    const approved = (await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/approve-phase`)
      .send({ expectedVersion: started.version, phase: "editorial_review" }).expect(200)).body;
    expect(approved.status).toBe("send_authorization");

    await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/authorize-send`)
      .send({ expectedVersion: approved.version })
      .expect(403);

    const authorized = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/authorize-send`)
      .send({ expectedVersion: approved.version }).expect(200)).body;
    expect(authorized.status).toBe("scheduled");

    const published = (await request(board)
      .post(`/api/companies/${companyId}/publications/${created.id}/record-outcome`)
      .send({ expectedVersion: authorized.version, outcome: "published" }).expect(200)).body;
    expect(published.status).toBe("published");
  });

  it("rejects a transition with a stale expected version (optimistic locking)", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text" }).expect(201)).body;

    await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
      .send({ expectedVersion: created.version }).expect(200);

    const res = await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/start-validation`)
      .send({ expectedVersion: created.version })
      .expect(409);
    expect(res.body.error).toMatch(/version changed/i);
  });

  it("rejects an invalid transition (approving a phase out of order)", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text" }).expect(201)).body;

    await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/approve-phase`)
      .send({ expectedVersion: created.version, phase: "editorial_review" })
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

  it("processes bulk decisions with per-item results and rejects duplicate ids in the same batch", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const first = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text" }).expect(201)).body;
    const second = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text" }).expect(201)).body;
    await request(agent).post(`/api/companies/${companyId}/publications/${first.id}/start-validation`).send({ expectedVersion: first.version }).expect(200);
    await request(agent).post(`/api/companies/${companyId}/publications/${second.id}/start-validation`).send({ expectedVersion: second.version }).expect(200);

    const res = await request(agent)
      .post(`/api/companies/${companyId}/publications/decisions`)
      .send({
        decisions: [
          { id: first.id, expectedVersion: 2, decision: "approve", phase: "editorial_review" },
          { id: first.id, expectedVersion: 2, decision: "approve", phase: "editorial_review" },
          { id: second.id, expectedVersion: 2, decision: "rework", affectedPhases: ["editorial_review"] },
        ],
      })
      .expect(207);
    expect(res.body.results[0].ok).toBe(true);
    expect(res.body.results[1]).toMatchObject({ ok: false, code: "duplicate_in_batch" });
    expect(res.body.results[2].ok).toBe(true);
    expect(res.body.results[2].publication.status).toBe("editorial_review");
  });

  it("revalidates only the affected phases on markContentChanged / requestRework", async () => {
    const { companyId, agentId } = await seedCompany();
    const agent = app(agentActor(companyId, agentId));
    const created = (await request(agent).post(`/api/companies/${companyId}/publications`).send({ type: "linkedin_text_media" }).expect(201)).body;
    const started = (await request(agent).post(`/api/companies/${companyId}/publications/${created.id}/start-validation`).send({ expectedVersion: created.version }).expect(200)).body;
    expect(started.status).toBe("media_review");
    const mediaApproved = (await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/approve-phase`)
      .send({ expectedVersion: started.version, phase: "media_review" }).expect(200)).body;
    expect(mediaApproved.status).toBe("editorial_review");

    const reworked = (await request(agent)
      .post(`/api/companies/${companyId}/publications/${created.id}/request-rework`)
      .send({ expectedVersion: mediaApproved.version, affectedPhases: ["editorial_review"] }).expect(200)).body;
    expect(reworked.status).toBe("editorial_review");
    expect(reworked.phaseApprovals.media_review).toBe(true);
    expect(reworked.phaseApprovals.editorial_review).toBe(false);
  });
});
