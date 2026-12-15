// Watch plan arming (ADR 0037 / MON-1787): `armWatchPlan` creates the
// `microvac_watch_plans` row a `watch_plan` monitor walks, and replaces it in
// place on a second arm (one plan per issue, unique index on `issueId`).
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companies, createDb, issues, microvacWatchPlans } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { armWatchPlan } from "./arm.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("armWatchPlan", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-watch-plan-arm-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedIssue() {
    const companyId = randomUUID();
    const issueId = randomUUID();
    const prefix = `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({
      id: companyId, name: "Microvac", issuePrefix: prefix, requireBoardApprovalForNewAgents: false, defaultResponsibleUserId: "responsible-user",
    });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Watch plan arm", status: "in_review", priority: "medium",
      issueNumber: 1, identifier: `${prefix}-1`,
    });
    return { companyId, issueId };
  }

  it("creates a running plan pinned to its first check", async () => {
    const { companyId, issueId } = await seedIssue();
    const { planId } = await armWatchPlan(db, {
      companyId, issueId,
      checks: [
        { type: "pr_ci", params: { prUrl: "https://github.com/microvac-ai/microvac/pull/1" } },
        { type: "external_service", params: { serviceName: "npm registry" } },
      ],
    });
    const [row] = await db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.id, planId));
    expect(row).toMatchObject({
      companyId, issueId, status: "running", currentCheckIndex: 0, headSha: null, pausedReason: null,
    });
    expect(row!.checks).toEqual([
      { type: "pr_ci", params: { prUrl: "https://github.com/microvac-ai/microvac/pull/1" }, status: "pending", outputs: null, attempts: [] },
      { type: "external_service", params: { serviceName: "npm registry" }, status: "pending", outputs: null, attempts: [] },
    ]);
  });

  it("replaces an existing plan in place on a second arm (one plan per issue)", async () => {
    const { companyId, issueId } = await seedIssue();
    const first = await armWatchPlan(db, {
      companyId, issueId, checks: [{ type: "external_service", params: { serviceName: "service A" } }],
    });
    const second = await armWatchPlan(db, {
      companyId, issueId, checks: [{ type: "external_service", params: { serviceName: "service B" } }],
    });
    expect(second.planId).toBe(first.planId);
    const rows = await db.select().from(microvacWatchPlans).where(eq(microvacWatchPlans.issueId, issueId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.checks).toEqual([
      { type: "external_service", params: { serviceName: "service B" }, status: "pending", outputs: null, attempts: [] },
    ]);
  });

  it("refuses an empty check list", async () => {
    const { companyId, issueId } = await seedIssue();
    await expect(armWatchPlan(db, { companyId, issueId, checks: [] as never })).rejects.toThrow(/at least one check/);
  });
});
