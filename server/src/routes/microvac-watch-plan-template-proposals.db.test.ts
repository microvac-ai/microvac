// Watch plan template proposal routes (ADR 0037 "Templates", MON-1816):
// an agent proposes a template or a change through a request_confirmation
// card on its own issue; only a board user's .../accept call writes the
// template, through the same CRUD `templates.ts` the board's own routes
// use — so the row's actor is always the board, never the agent.
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, companies, createDb, heartbeatRuns, issues, issueThreadInteractions, projects } from "@paperclipai/db";
import { eq } from "drizzle-orm";
import { errorHandler } from "../middleware/index.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { microvacWatchPlanTemplateProposalRoutes } from "./microvac-watch-plan-template-proposals.js";
import { serveWatchPlanPlugin } from "../microvac/watch-plan/port.js";
import { listWatchPlanTemplates } from "../microvac/watch-plan/templates.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("watch plan template proposal routes", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  let stopPlugin: () => void;
  beforeAll(async () => {
    stopPlugin = serveWatchPlanPlugin();
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-watch-plan-template-proposal-routes-");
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
    server.use("/api", microvacWatchPlanTemplateProposalRoutes(db));
    server.use(errorHandler);
    return server;
  }

  async function seedIssue() {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const issueId = randomUUID();
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({
      id: companyId, name: "Microvac", issuePrefix: prefix, requireBoardApprovalForNewAgents: false, defaultResponsibleUserId: "responsible-user",
    });
    const [project] = await db.insert(projects).values({ companyId, name: "Microvac" }).returning();
    await db.insert(agents).values({
      id: agentId, companyId, name: "Takumi", role: "engineer", status: "idle",
      adapterType: "codex_local", adapterConfig: {},
    });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Propose a watch plan template", status: "in_progress", assigneeAgentId: agentId,
    });
    return { companyId, projectId: project!.id, agentId, issueId };
  }

  const checks = [{ type: "pr_ci", params: {} }];

  /** A run id satisfying `issue_thread_interactions_source_run_id_heartbeat_runs_id_fk`. */
  async function agentActor(agentId: string, companyId: string) {
    const [run] = await db.insert(heartbeatRuns).values({ companyId, agentId }).returning();
    return { type: "agent", agentId, companyId, runId: run!.id };
  }

  const boardActor = { type: "board", userId: "board-user-1", source: "local_implicit" };

  it("files a pending request_confirmation card and applies nothing yet", async () => {
    const { companyId, projectId, agentId, issueId } = await seedIssue();
    const res = await request(app(await agentActor(agentId, companyId)))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals`)
      .send({ projectId, mode: "create", name: "PR microvac -> rc", checks, isDefault: true });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ kind: "request_confirmation", status: "pending", createdByAgentId: agentId });

    const templates = await listWatchPlanTemplates(db, { companyId, projectId });
    expect(templates).toHaveLength(0);
  });

  it("another agent, not assigned to the issue, cannot propose on it", async () => {
    const { companyId, projectId, issueId } = await seedIssue();
    const otherAgentId = randomUUID();
    await db.insert(agents).values({
      id: otherAgentId, companyId, name: "Other", role: "engineer", status: "idle",
      adapterType: "codex_local", adapterConfig: {},
    });
    const res = await request(app(await agentActor(otherAgentId, companyId)))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals`)
      .send({ projectId, mode: "create", name: "Not mine", checks });
    expect(res.status).toBe(403);
  });

  it("accepting a proposal (simulated human approval) creates the template with the board as the writing actor", async () => {
    const { companyId, projectId, agentId, issueId } = await seedIssue();
    const propose = await request(app(await agentActor(agentId, companyId)))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals`)
      .send({ projectId, mode: "create", name: "PR microvac -> rc", checks, isDefault: true });
    expect(propose.status).toBe(201);
    const interactionId = propose.body.id as string;

    const agentAcceptAttempt = await request(app(await agentActor(agentId, companyId)))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals/${interactionId}/accept`);
    expect(agentAcceptAttempt.status).toBe(403);

    const accept = await request(app(boardActor))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals/${interactionId}/accept`);
    expect(accept.status).toBe(200);
    expect(accept.body.template).toMatchObject({ companyId, projectId, name: "PR microvac -> rc", isDefault: true });

    const templates = await listWatchPlanTemplates(db, { companyId, projectId });
    expect(templates).toHaveLength(1);
    expect(templates[0]!.name).toBe("PR microvac -> rc");

    const [row] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, interactionId));
    expect(row!.status).toBe("accepted");
    expect(row!.resolvedByUserId).toBe("board-user-1");
    expect(row!.createdByAgentId).toBe(agentId);

    const second = await request(app(boardActor))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals/${interactionId}/accept`);
    expect(second.status).toBe(409);
  });

  it("accepting an update proposal updates the existing template instead of creating a new one", async () => {
    const { companyId, projectId, agentId, issueId } = await seedIssue();
    const boardProposeAttempt = await request(app(boardActor))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals`)
      .send({ projectId, mode: "create", name: "Initial", checks });
    expect(boardProposeAttempt.status).toBe(403); // board cannot call the propose endpoint; only the assignee agent can.

    const proposeCreate = await request(app(await agentActor(agentId, companyId)))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals`)
      .send({ projectId, mode: "create", name: "Initial", checks });
    const acceptCreate = await request(app(boardActor))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals/${proposeCreate.body.id}/accept`);
    const templateId = acceptCreate.body.template.id as string;

    const proposeUpdate = await request(app(await agentActor(agentId, companyId)))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals`)
      .send({ projectId, mode: "update", templateId, name: "Renamed", checks, isDefault: true });
    expect(proposeUpdate.status).toBe(201);
    const acceptUpdate = await request(app(boardActor))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals/${proposeUpdate.body.id}/accept`);
    expect(acceptUpdate.status).toBe(200);
    expect(acceptUpdate.body.template.id).toBe(templateId);

    const templates = await listWatchPlanTemplates(db, { companyId, projectId });
    expect(templates).toHaveLength(1);
    expect(templates[0]!.name).toBe("Renamed");
  });

  it("the board can decline a proposal; nothing is written", async () => {
    const { companyId, projectId, agentId, issueId } = await seedIssue();
    const propose = await request(app(await agentActor(agentId, companyId)))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals`)
      .send({ projectId, mode: "create", name: "Declined one", checks });
    const decline = await request(app(boardActor))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals/${propose.body.id}/decline`)
      .send({ reason: "Not now" });
    expect(decline.status).toBe(200);
    expect(decline.body.status).toBe("rejected");

    const templates = await listWatchPlanTemplates(db, { companyId, projectId });
    expect(templates).toHaveLength(0);
  });

  it("accepts the issue's human identifier, not only its UUID (MON-1819)", async () => {
    const { companyId, projectId, agentId, issueId } = await seedIssue();
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const identifier = `${prefix}-1`;
    await db.update(issues).set({ issueNumber: 1, identifier }).where(eq(issues.id, issueId));

    const res = await request(app(await agentActor(agentId, companyId)))
      .post(`/api/issues/${identifier}/watch-plan-template-proposals`)
      .send({ projectId, mode: "create", name: "PR microvac -> rc", checks, isDefault: true });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ kind: "request_confirmation", status: "pending", createdByAgentId: agentId });
  });

  it("rejects an empty check list with 400 before filing a card", async () => {
    const { projectId, agentId, issueId, companyId } = await seedIssue();
    const res = await request(app(await agentActor(agentId, companyId)))
      .post(`/api/issues/${issueId}/watch-plan-template-proposals`)
      .send({ projectId, mode: "create", name: "Empty", checks: [] });
    expect(res.status).toBe(400);
  });
});
