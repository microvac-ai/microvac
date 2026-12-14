import { randomUUID } from "node:crypto";
import { companies, createDb, applyPendingMigrations, projectWorkspaces, projects, type Db } from "@paperclipai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { archifyReportService, ArchifyReportRefusalError } from "./archify-report.js";

describe("archify report service (MON-1484, refait en plugin fin par MON-1762)", () => {
  let postgres: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  beforeAll(async () => {
    const externalUrl = process.env.PAPERCLIP_ARCHIFY_REPORT_TEST_DATABASE_URL;
    if (externalUrl) {
      await applyPendingMigrations(externalUrl);
      db = createDb(externalUrl);
    } else {
      postgres = await startEmbeddedPostgresTestDatabase("archify-report-");
      db = createDb(postgres.connectionString);
    }
  }, 30_000);
  afterAll(async () => {
    await db?.$client.end();
    await postgres?.cleanup();
  });

  async function seedWorkspace() {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Archify report co", issuePrefix: `A${companyId.slice(0, 6)}` });
    const [project] = await db
      .insert(projects)
      .values({ companyId, name: "Archify fixture project" })
      .returning();
    const [workspace] = await db
      .insert(projectWorkspaces)
      .values({ companyId, projectId: project.id, name: "primary", cwd: "/repos/archify-fixture" })
      .returning();
    return { companyId, projectWorkspaceId: workspace.id };
  }

  it("stores a successful report with its full provenance and returns it scoped to the company", async () => {
    const { companyId, projectWorkspaceId } = await seedWorkspace();
    const service = archifyReportService(db);
    const stored = await service.storeReport({
      companyId,
      projectWorkspaceId,
      repository: "/repos/archify-fixture",
      commitSha: "a".repeat(40),
      archifyVersion: "3.3.5",
      analyzedAt: new Date("2026-01-01T00:00:00.000Z"),
      ok: true,
      html: "<html><body>diagram</body></html>",
    });
    expect(stored.companyId).toBe(companyId);
    expect(stored.projectWorkspaceId).toBe(projectWorkspaceId);
    expect(stored.commitSha).toBe("a".repeat(40));
    expect(stored.archifyVersion).toBe("3.3.5");
    expect(stored.ok).toBe(true);

    const fetched = await service.getReport(companyId, stored.id);
    expect(fetched?.id).toBe(stored.id);
    expect(fetched?.html).toBe("<html><body>diagram</body></html>");

    const listed = await service.listReports(companyId);
    expect(listed.map(r => r.id)).toContain(stored.id);
  });

  it("stores a refused run with its machine reason and no html, never fabricating success", async () => {
    const { companyId, projectWorkspaceId } = await seedWorkspace();
    const service = archifyReportService(db);
    const stored = await service.storeReport({
      companyId,
      projectWorkspaceId,
      repository: "/repos/archify-fixture",
      commitSha: null,
      archifyVersion: "3.3.5",
      analyzedAt: new Date("2026-01-01T00:00:00.000Z"),
      ok: false,
      refusalReason: "no_local_checkout",
    });
    expect(stored.ok).toBe(false);
    expect(stored.refusalReason).toBe("no_local_checkout");
    expect(stored.html).toBeNull();
  });

  it("rejects a reported success with no html payload (would hide a fabricated clean report)", async () => {
    const { companyId, projectWorkspaceId } = await seedWorkspace();
    const service = archifyReportService(db);
    await expect(
      service.storeReport({
        companyId,
        projectWorkspaceId,
        repository: "/repos/archify-fixture",
        commitSha: "b".repeat(40),
        archifyVersion: "3.3.5",
        analyzedAt: new Date(),
        ok: true,
        html: undefined,
      }),
    ).rejects.toBeInstanceOf(ArchifyReportRefusalError);
  });

  it("never returns a report belonging to a different company", async () => {
    const { companyId: companyA, projectWorkspaceId } = await seedWorkspace();
    const { companyId: companyB } = await seedWorkspace();
    const service = archifyReportService(db);
    const stored = await service.storeReport({
      companyId: companyA,
      projectWorkspaceId,
      repository: "/repos/archify-fixture",
      commitSha: "c".repeat(40),
      archifyVersion: "3.3.5",
      analyzedAt: new Date(),
      ok: true,
      html: "<html></html>",
    });
    expect(await service.getReport(companyB, stored.id)).toBeNull();
    expect((await service.listReports(companyB)).map(r => r.id)).not.toContain(stored.id);
  });
});
