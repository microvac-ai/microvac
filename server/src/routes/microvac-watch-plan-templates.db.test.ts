// Watch plan templates routes (ADR 0037 "Templates", MON-1769): board writes,
// agent read-only (an agent proposes a change through a decision card
// instead — follow-up ticket). `templates.db.test.ts` covers the CRUD
// persistence and invariants directly against the service.
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companies, createDb, projects } from "@paperclipai/db";
import { errorHandler } from "../middleware/index.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { microvacWatchPlanTemplateRoutes } from "./microvac-watch-plan-templates.js";
import { serveWatchPlanPlugin } from "../microvac/watch-plan/port.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("watch plan template routes", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  let stopPlugin: () => void;
  beforeAll(async () => {
    stopPlugin = serveWatchPlanPlugin();
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-watch-plan-template-routes-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterAll(async () => {
    stopPlugin?.();
    await tempDb?.cleanup();
  });

  function app(actor: Record<string, unknown>) {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      (req as unknown as { actor: unknown }).actor = actor;
      next();
    });
    server.use("/api", microvacWatchPlanTemplateRoutes(db));
    server.use(errorHandler);
    return server;
  }

  async function seedProject() {
    const companyId = randomUUID();
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({
      id: companyId, name: "Microvac", issuePrefix: prefix, requireBoardApprovalForNewAgents: false, defaultResponsibleUserId: "responsible-user",
    });
    const [project] = await db.insert(projects).values({ companyId, name: "Microvac" }).returning();
    return { companyId, projectId: project!.id };
  }

  const userActor = { type: "board", userId: "u-1", source: "local_implicit" };
  const checks = [{ type: "pr_ci", params: {} }];

  it("lets the board create, read and update a template", async () => {
    const { companyId, projectId } = await seedProject();
    const created = await request(app(userActor))
      .post(`/api/projects/${projectId}/watch-plan-templates`)
      .send({ name: "PR microvac -> rc", checks, isDefault: true });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ companyId, projectId, name: "PR microvac -> rc", isDefault: true });

    const list = await request(app(userActor)).get(`/api/projects/${projectId}/watch-plan-templates`);
    expect(list.status).toBe(200);
    expect(list.body.templates).toHaveLength(1);

    const updated = await request(app(userActor))
      .patch(`/api/projects/${projectId}/watch-plan-templates/${created.body.id}`)
      .send({ name: "PR microvac -> rc (renamed)" });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe("PR microvac -> rc (renamed)");
  });

  it("lets an agent read templates but refuses every write", async () => {
    const { companyId, projectId } = await seedProject();
    const agentActor = { type: "agent", agentId: "a-1", companyId };

    const list = await request(app(agentActor)).get(`/api/projects/${projectId}/watch-plan-templates`);
    expect(list.status).toBe(200);

    const createAttempt = await request(app(agentActor))
      .post(`/api/projects/${projectId}/watch-plan-templates`)
      .send({ name: "Agent attempt", checks });
    expect(createAttempt.status).toBe(403);
    expect(createAttempt.body.code).toBe("watch_plan_template_board_only");

    const created = await request(app(userActor))
      .post(`/api/projects/${projectId}/watch-plan-templates`)
      .send({ name: "Board made", checks });

    const updateAttempt = await request(app(agentActor))
      .patch(`/api/projects/${projectId}/watch-plan-templates/${created.body.id}`)
      .send({ isDefault: true });
    expect(updateAttempt.status).toBe(403);

    const deleteAttempt = await request(app(agentActor)).delete(`/api/projects/${projectId}/watch-plan-templates/${created.body.id}`);
    expect(deleteAttempt.status).toBe(403);
  });

  it("404s a template read from an agent of another company", async () => {
    const { projectId } = await seedProject();
    const res = await request(app({ type: "agent", agentId: "a-1", companyId: randomUUID() }))
      .get(`/api/projects/${projectId}/watch-plan-templates`);
    expect(res.status).toBe(404);
  });

  it("rejects an empty check list with 400 before touching the database", async () => {
    const { projectId } = await seedProject();
    const res = await request(app(userActor))
      .post(`/api/projects/${projectId}/watch-plan-templates`)
      .send({ name: "Empty", checks: [] });
    expect(res.status).toBe(400);
  });
});
