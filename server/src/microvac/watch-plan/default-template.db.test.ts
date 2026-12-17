// Default watch plan template substitution (ADR 0037 "Templates", MON-1815 —
// sub-brick B of MON-1769): a plain monitor-pr arm on a project with a
// default template is substituted server-side for that template's
// watch_plan monitor; a project without a default template keeps the plain
// github_pr_checks monitor.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import express from "express";
import request from "supertest";
import { issueRoutes } from "../../routes/issues.js";
import { errorHandler } from "../../middleware/index.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agents, companies, createDb, heartbeatRuns, issues, microvacWatchPlans, projects } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { createWatchPlanTemplate } from "./templates.js";
import { substituteDefaultWatchPlanTemplate } from "./default-template.js";
import { serveWatchPlanPlugin } from "./port.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("substituteDefaultWatchPlanTemplate", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let stopPlugin: () => void;

  beforeEach(() => { stopPlugin = serveWatchPlanPlugin(); });
  afterEach(() => { stopPlugin(); });

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-watch-plan-default-template-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedProjectIssue() {
    const companyId = randomUUID();
    const issueId = randomUUID();
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({
      id: companyId, name: "Microvac", issuePrefix: prefix, requireBoardApprovalForNewAgents: false, defaultResponsibleUserId: "responsible-user",
    });
    const [project] = await db.insert(projects).values({ companyId, name: "Microvac" }).returning();
    await db.insert(issues).values({
      id: issueId, companyId, projectId: project!.id, title: "Monitor-pr substitution", status: "in_review", priority: "medium",
      issueNumber: 1, identifier: `${prefix}-1`,
    });
    return { companyId, projectId: project!.id, issueId };
  }

  function plainPrCiPolicy(prUrl: string) {
    return {
      mode: "normal" as const,
      commentRequired: true,
      stages: [],
      monitor: {
        nextCheckAt: new Date().toISOString(),
        notes: null,
        scheduledBy: "assignee" as const,
        kind: "github_pr_checks",
        serviceName: "GitHub PR checks",
        externalRef: prUrl,
        timeoutAt: null,
        maxAttempts: 20,
        recoveryPolicy: "wake_owner" as const,
      },
    };
  }

  it("denies cross-company watch plan reads and writes without creating a plan", async () => {
    const { issueId } = await seedProjectIssue();
    const { companyId: otherCompanyId } = await seedProjectIssue();
    const [agent] = await db.insert(agents).values({ companyId: otherCompanyId, name: "Other company", role: "engineer", status: "active", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = { type: "agent", agentId: agent!.id, companyId: otherCompanyId, source: "agent_jwt" };
      next();
    });
    app.use("/api", issueRoutes(db, {} as never));
    app.use(errorHandler);
    expect((await request(app).get(`/api/issues/${issueId}/watch-plan`)).status).toBe(404);
    expect((await request(app).post(`/api/issues/${issueId}/watch-plan`).send({ checks: [{ type: "pr_ci", params: { prUrl: "https://github.com/microvac-ai/microvac/pull/42" } }] })).status).toBe(404);
    expect(await db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.issueId, issueId))).toHaveLength(0);
  });

  it("does not arm a plan when a non-assignee agent's PATCH is denied", async () => {
    const { companyId, projectId, issueId } = await seedProjectIssue();
    await createWatchPlanTemplate(db, {
      companyId, projectId, name: "Default", isDefault: true, checks: [{ type: "pr_ci", params: {} }],
    });
    const [agent] = await db.insert(agents).values({ companyId, name: "Reader", role: "engineer", status: "active", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = { type: "agent", agentId: agent!.id, companyId, source: "agent_jwt" };
      next();
    });
    app.use("/api", issueRoutes(db, {} as never));
    app.use(errorHandler);
    const response = await request(app).patch(`/api/issues/${issueId}`).send({
      executionPolicy: plainPrCiPolicy("https://github.com/microvac-ai/microvac/pull/42"),
    });
    expect(response.status).toBe(403);
    expect(await db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.issueId, issueId))).toHaveLength(0);
  });

  it("does not arm a plan when a non-assignee PATCH replays the already-stored policy verbatim", async () => {
    // MON-1902 security review (PR #435): the pre-substitution authorization
    // check used to only run when the requested policy differed from the
    // issue's current one (monitorPoliciesEqual === false). But
    // substituteDefaultWatchPlanTemplate reads the project's CURRENT default
    // template, not the request body, so it can still arm a watch plan (a
    // write) even when the request replays the stored policy verbatim, if a
    // default template appeared on the project after that policy was first
    // stored. Reproduce exactly that: store the plain PR CI policy on the
    // issue directly (bypassing the route, as an earlier authorized PATCH
    // would have), THEN create the project's default template, THEN have a
    // non-assignee agent (with a valid heartbeat run, so the request clears
    // the unrelated cross-issue-influence run-context gate and actually
    // reaches the monitor-management check) PATCH with the identical policy
    // a plain GET would show. The PATCH must still be denied and must not
    // arm a plan.
    const { companyId, projectId, issueId } = await seedProjectIssue();
    const policy = plainPrCiPolicy("https://github.com/microvac-ai/microvac/pull/42");
    await db.update(issues).set({ executionPolicy: policy }).where(eq(issues.id, issueId));
    await createWatchPlanTemplate(db, {
      companyId, projectId, name: "Default", isDefault: true, checks: [{ type: "pr_ci", params: {} }],
    });
    const [agent] = await db.insert(agents).values({ companyId, name: "Reader", role: "engineer", status: "active", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    // A different issue as the run's own scope, so this PATCH is genuinely
    // cross-issue (the run is not already scoped to `issueId`).
    const otherIssueId = randomUUID();
    await db.insert(issues).values({
      id: otherIssueId, companyId, projectId, title: "Reader's own task", status: "in_progress", priority: "medium",
      issueNumber: 2, identifier: `${(await db.select().from(issues).where(eq(issues.id, issueId)))[0]!.identifier!.split("-")[0]}-2`,
    });
    const [run] = await db.insert(heartbeatRuns).values({
      companyId, agentId: agent!.id, issueId: otherIssueId,
      contextSnapshot: { issueId: otherIssueId },
    }).returning();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = { type: "agent", agentId: agent!.id, companyId, source: "agent_jwt", runId: run!.id };
      next();
    });
    app.use("/api", issueRoutes(db, {} as never));
    app.use(errorHandler);
    const response = await request(app).patch(`/api/issues/${issueId}`).send({
      executionPolicy: policy,
    });
    expect(response.status).toBe(403);
    expect(await db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.issueId, issueId))).toHaveLength(0);
  });

  it("falls back to PR CI while disabled and reuses the saved template after reactivation", async () => {
    const { companyId, projectId, issueId } = await seedProjectIssue();
    await createWatchPlanTemplate(db, {
      companyId, projectId, name: "Default", isDefault: true, checks: [{ type: "pr_ci", params: {} }],
    });
    const policy = plainPrCiPolicy("https://github.com/microvac-ai/microvac/pull/42");
    stopPlugin();
    expect(await substituteDefaultWatchPlanTemplate(db, { companyId, projectId, issueId, policy })).toEqual(policy);
    expect(await db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.issueId, issueId))).toHaveLength(0);
    stopPlugin = serveWatchPlanPlugin();
    const result = await substituteDefaultWatchPlanTemplate(db, { companyId, projectId, issueId, policy });
    expect(result?.monitor?.kind).toBe("watch_plan");
  });

  it("substitutes the project's default template for a plain monitor-pr arm", async () => {
    const { companyId, projectId, issueId } = await seedProjectIssue();
    await createWatchPlanTemplate(db, {
      companyId, projectId, name: "PR microvac -> rc", isDefault: true,
      checks: [
        { type: "pr_ci", params: {} },
        { type: "pr_merge", params: {} },
      ],
    });
    const prUrl = "https://github.com/microvac-ai/microvac/pull/42";

    const result = await substituteDefaultWatchPlanTemplate(db, {
      companyId, projectId, issueId, policy: plainPrCiPolicy(prUrl),
    });

    expect(result?.monitor?.kind).toBe("watch_plan");
    const planId = result?.monitor?.externalRef;
    expect(planId).toBeTruthy();
    const [plan] = await db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.id, planId as string));
    expect(plan).toMatchObject({ companyId, issueId, status: "running" });
    expect(plan!.checks).toEqual([
      { type: "pr_ci", params: { prUrl }, status: "pending", outputs: null, attempts: [] },
      { type: "pr_merge", params: { prUrl }, status: "pending", outputs: null, attempts: [] },
    ]);
  });

  it("leaves a plain monitor-pr arm untouched when the project has no default template", async () => {
    const { companyId, projectId, issueId } = await seedProjectIssue();
    const prUrl = "https://github.com/microvac-ai/microvac/pull/7";
    const policy = plainPrCiPolicy(prUrl);

    const result = await substituteDefaultWatchPlanTemplate(db, {
      companyId, projectId, issueId, policy,
    });

    expect(result).toEqual(policy);
    const rows = await db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.issueId, issueId));
    expect(rows).toHaveLength(0);
  });

  it("leaves a non-github_pr_checks monitor untouched even with a default template", async () => {
    const { companyId, projectId, issueId } = await seedProjectIssue();
    await createWatchPlanTemplate(db, {
      companyId, projectId, name: "Default", isDefault: true, checks: [{ type: "pr_ci", params: {} }],
    });
    const policy = {
      mode: "normal" as const,
      commentRequired: true,
      stages: [],
      monitor: {
        nextCheckAt: new Date().toISOString(),
        notes: null,
        scheduledBy: "assignee" as const,
        kind: "watch_plan",
        serviceName: "Watch plan",
        externalRef: randomUUID(),
        timeoutAt: null,
        maxAttempts: null,
        recoveryPolicy: "wake_owner" as const,
      },
    };

    const result = await substituteDefaultWatchPlanTemplate(db, {
      companyId, projectId, issueId, policy,
    });

    expect(result).toEqual(policy);
  });

  it("leaves a policy with no monitor untouched", async () => {
    const { companyId, projectId, issueId } = await seedProjectIssue();
    const policy = { mode: "normal" as const, commentRequired: true, stages: [] };
    const result = await substituteDefaultWatchPlanTemplate(db, { companyId, projectId, issueId, policy });
    expect(result).toEqual(policy);
  });
});
