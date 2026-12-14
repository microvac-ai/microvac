import request from "supertest";
import { expect, it } from "vitest";
import { agents, heartbeatRuns, issues } from "@paperclipai/db";
import { diagnosticsRoutes } from "../routes/diagnostics.js";
import { describeEmbeddedPostgres, routeApp, seedCompanyWithBoardAccess, useEmbeddedPostgres } from "./helpers/route-test-harness.js";

// MON-1727: the diagnostics API route wiring (company access + JSON shape)
// for the agents-at-daily-cap signal. The underlying cap computation is
// exhaustively covered by timer-policy.test.ts and the wrapping shape by
// server/src/services/diagnostics.test.ts; this only proves the route itself
// is reachable, company-scoped, and returns the service's payload.
describeEmbeddedPostgres("GET /api/companies/:companyId/diagnostics/agents-at-daily-cap", () => {
  const ctx = useEmbeddedPostgres("diagnostics-route-");

  it("returns an empty payload for a company with no agent at its daily cap", async () => {
    const company = await seedCompanyWithBoardAccess(ctx.db, "Diagnostics route");
    const app = routeApp(ctx.db, company.actor, (db) => diagnosticsRoutes(db));
    const res = await request(app)
      .get(`/api/companies/${company.companyId}/diagnostics/agents-at-daily-cap`)
      .expect(200);
    expect(res.body).toEqual({ count: 0, agents: [] });
  });

  it("surfaces a capped agent with pending work", async () => {
    const company = await seedCompanyWithBoardAccess(ctx.db, "Diagnostics route capped");
    const [agent] = await ctx.db.insert(agents).values({
      companyId: company.companyId, name: "Capped agent", role: "engineer", status: "idle", adapterType: "codex_local",
      adapterConfig: {}, runtimeConfig: { heartbeat: { enabled: true, intervalSec: 60, maxDailyRuns: 1 } }, permissions: {},
    }).returning();
    await ctx.db.insert(heartbeatRuns).values({
      companyId: company.companyId, agentId: agent!.id, status: "succeeded", startedAt: new Date(), finishedAt: new Date(),
    });
    await ctx.db.insert(issues).values({
      companyId: company.companyId, title: "Waiting ticket", status: "todo", assigneeAgentId: agent!.id,
      createdByUserId: company.userId,
    });

    const app = routeApp(ctx.db, company.actor, (db) => diagnosticsRoutes(db));
    const res = await request(app)
      .get(`/api/companies/${company.companyId}/diagnostics/agents-at-daily-cap`)
      .expect(200);
    expect(res.body).toMatchObject({
      count: 1,
      agents: [{ agentId: agent!.id, agentName: "Capped agent", reason: "heartbeat.daily_run_limit", pendingIssueCount: 1 }],
    });
  });

  it("rejects a request scoped to a company the actor cannot access", async () => {
    const company = await seedCompanyWithBoardAccess(ctx.db, "Diagnostics route other");
    const stranger = await seedCompanyWithBoardAccess(ctx.db, "Diagnostics route stranger");
    const app = routeApp(ctx.db, stranger.actor, (db) => diagnosticsRoutes(db));
    await request(app)
      .get(`/api/companies/${company.companyId}/diagnostics/agents-at-daily-cap`)
      .expect(403);
  });
});
