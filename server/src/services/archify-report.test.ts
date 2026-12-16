import { randomUUID } from "node:crypto";
import { companies, createDb, applyPendingMigrations, projectWorkspaces, projects, type Db } from "@paperclipai/db";
import { eq } from "drizzle-orm";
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

  it("lists reports without their html diagram payload, so the list stays cheap to load", async () => {
    // MON-1830: the list only renders metadata (repository, commit, status);
    // selecting the stored `html` for every row made the Archify list page
    // slow for no reason, since that diagram is only needed on the single
    // report view (`getReport`).
    const { companyId, projectWorkspaceId } = await seedWorkspace();
    const service = archifyReportService(db);
    await service.storeReport({
      companyId,
      projectWorkspaceId,
      repository: "/repos/archify-fixture",
      commitSha: "e".repeat(40),
      archifyVersion: "3.3.5",
      analyzedAt: new Date(),
      ok: true,
      html: "<html>".padEnd(5000, "x"),
    });
    const listed = await service.listReports(companyId);
    expect(listed.length).toBeGreaterThan(0);
    for (const row of listed) {
      expect(row).not.toHaveProperty("html");
    }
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

  describe("latestOkReportForProject (MON-1803)", () => {
    async function store(companyId: string, projectWorkspaceId: string, ok: boolean) {
      return archifyReportService(db).storeReport({
        companyId,
        projectWorkspaceId,
        repository: "/repos/archify-fixture",
        commitSha: ok ? "d".repeat(40) : null,
        archifyVersion: "3.3.5",
        analyzedAt: new Date(),
        ok,
        ...(ok ? { html: "<html></html>" } : { refusalReason: "run_failed" }),
      });
    }

    async function projectOf(projectWorkspaceId: string) {
      const [row] = await db.select().from(projectWorkspaces).where(eq(projectWorkspaces.id, projectWorkspaceId));
      return row!.projectId;
    }

    it("returns the project's newest successful report and ignores a newer refused one", async () => {
      const { companyId, projectWorkspaceId } = await seedWorkspace();
      await store(companyId, projectWorkspaceId, true);
      const newest = await store(companyId, projectWorkspaceId, true);
      await store(companyId, projectWorkspaceId, false);
      const latest = await archifyReportService(db).latestOkReportForProject(companyId, await projectOf(projectWorkspaceId));
      expect(latest?.id).toBe(newest.id);
      expect(latest?.ok).toBe(true);
    });

    it("returns null when the project only has refused reports, or none", async () => {
      const { companyId, projectWorkspaceId } = await seedWorkspace();
      const projectId = await projectOf(projectWorkspaceId);
      expect(await archifyReportService(db).latestOkReportForProject(companyId, projectId)).toBeNull();
      await store(companyId, projectWorkspaceId, false);
      expect(await archifyReportService(db).latestOkReportForProject(companyId, projectId)).toBeNull();
    });

    it("never returns another project's or another company's report", async () => {
      const a = await seedWorkspace();
      const b = await seedWorkspace();
      await store(a.companyId, a.projectWorkspaceId, true);
      expect(await archifyReportService(db).latestOkReportForProject(b.companyId, await projectOf(b.projectWorkspaceId))).toBeNull();
      expect(await archifyReportService(db).latestOkReportForProject(b.companyId, await projectOf(a.projectWorkspaceId))).toBeNull();
    });
  });
});
