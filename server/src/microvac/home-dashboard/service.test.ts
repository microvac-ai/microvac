import { randomUUID } from "node:crypto";
import { companies, createDb, applyPendingMigrations, goals, issues, projects, type Db } from "@paperclipai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { homeDashboardService } from "./service.js";

describe("home dashboard service (MON-1635)", () => {
  let postgres: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  beforeAll(async () => {
    const externalUrl = process.env.PAPERCLIP_HOME_DASHBOARD_TEST_DATABASE_URL;
    if (externalUrl) {
      await applyPendingMigrations(externalUrl);
      db = createDb(externalUrl);
    } else {
      postgres = await startEmbeddedPostgresTestDatabase("home-dashboard-");
      db = createDb(postgres.connectionString);
    }
  }, 30_000);
  afterAll(async () => {
    await db?.$client.end();
    await postgres?.cleanup();
  });

  async function seedCompany() {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Home dashboard co", issuePrefix: `H${companyId.slice(0, 6)}` });
    return companyId;
  }

  it("lists goals without a project as empty rows instead of dropping them", async () => {
    const companyId = await seedCompany();
    await db.insert(goals).values({ id: randomUUID(), companyId, title: "Projectless objective" });
    const service = homeDashboardService(db);

    const result = await service.get(companyId, null, { groupBy: "goal" });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      kind: "goal", name: "Projectless objective",
      open: 0, inProgress: 0, blocked: 0, closed7d: 0, lastActivityAt: null,
    });
  });

  it("marks delivery unavailable instead of breaking the page when a project has no repo", async () => {
    const companyId = await seedCompany();
    await db.insert(projects).values({ id: randomUUID(), companyId, name: "No-repo project" });
    const service = homeDashboardService(db);

    const result = await service.get(companyId, null, { groupBy: "project" });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].delivery).toEqual({
      repoAvailable: false, mergedPrCount7d: null, latestRelease: null, githubUnavailable: false,
    });
  });

  it("reports no pending decisions, no blocked tasks and no quota alert for a fresh company", async () => {
    const companyId = await seedCompany();
    const service = homeDashboardService(db);

    const result = await service.get(companyId, null, {});

    expect(result.counts).toEqual({ pendingDecisions: 0, blockedTasks: 0 });
    expect(result.quotaAlert).toEqual({ triggered: false, provider: null, usedPercent: null });
    expect(result.lastVisit).toEqual({ previous: null });
  });

  it("records and reads back a visit", async () => {
    const companyId = await seedCompany();
    const userId = randomUUID();
    const service = homeDashboardService(db);
    const at = new Date("2026-12-01T10:00:00.000Z");

    await service.recordVisit(companyId, userId, at);
    const result = await service.get(companyId, userId, {});

    expect(result.lastVisit.previous).toBe(at.toISOString());
  });

  it("returns an ISO lastActivityAt string for a bucket with closed issues (MON-1636 regression)", async () => {
    const companyId = await seedCompany();
    const project = await db.insert(projects).values({ id: randomUUID(), companyId, name: "Shipping project" }).returning();
    const projectId = project[0]!.id;
    await db.insert(issues).values({
      id: randomUUID(), companyId, projectId, scope: "board", title: "Done issue",
      status: "done", completedAt: new Date("2026-12-14T09:00:00.000Z"),
    });
    const service = homeDashboardService(db);

    const result = await service.get(companyId, null, { groupBy: "project" });

    const row = result.rows.find((r) => r.name === "Shipping project");
    expect(row).toBeDefined();
    expect(typeof row!.lastActivityAt).toBe("string");
    expect(row!.lastActivityAt).not.toBeNull();
  });
});
