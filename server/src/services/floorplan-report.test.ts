import { randomUUID } from "node:crypto";
import { companies, createDb, applyPendingMigrations, projects, projectWorkspaces, type Db } from "@paperclipai/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { floorplanReportService, FloorplanReportRefusalError, triggerFloorplanGeneration } from "./floorplan-report.js";
import { runFloorplanGeneration } from "./floorplan-runner.js";

vi.mock("./floorplan-runner.js", () => ({ runFloorplanGeneration: vi.fn() }));
const mockedRunFloorplanGeneration = vi.mocked(runFloorplanGeneration);

describe("floorplan report service (MON-1753, real generation wired MON-1763)", () => {
  let postgres: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  beforeAll(async () => {
    const externalUrl = process.env.PAPERCLIP_FLOORPLAN_REPORT_TEST_DATABASE_URL;
    if (externalUrl) {
      await applyPendingMigrations(externalUrl);
      db = createDb(externalUrl);
    } else {
      postgres = await startEmbeddedPostgresTestDatabase("floorplan-report-");
      db = createDb(postgres.connectionString);
    }
  }, 30_000);
  afterAll(async () => {
    await db?.$client.end();
    await postgres?.cleanup();
  });

  async function seedCompany() {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Floorplan report co", issuePrefix: `F${companyId.slice(0, 6)}` });
    return companyId;
  }

  async function seedProjectWithWorkspace(companyId: string, overrides: Partial<typeof projectWorkspaces.$inferInsert> = {}) {
    const [project] = await db.insert(projects).values({ companyId, name: "Naoki Card" }).returning();
    await db.insert(projectWorkspaces).values({
      companyId,
      projectId: project!.id,
      name: "primary",
      sourceType: "local_path",
      cwd: "/home/hermes/projects/naoki-card",
      isPrimary: true,
      ...overrides,
    });
    return project!.id;
  }

  it("stores a successful report with its full provenance and returns it scoped to the company", async () => {
    const companyId = await seedCompany();
    const service = floorplanReportService(db);
    const stored = await service.storeReport({
      companyId,
      projectId: null,
      repository: "tt-a1i/floorplan-fixture",
      commitSha: "a".repeat(40),
      floorplanVersion: "1.0.0",
      generatedAt: new Date("2026-01-01T00:00:00.000Z"),
      ok: true,
      findings: { html: "<html></html>" },
    });
    expect(stored.companyId).toBe(companyId);
    expect(stored.commitSha).toBe("a".repeat(40));
    expect(stored.floorplanVersion).toBe("1.0.0");
    expect(stored.ok).toBe(true);

    const fetched = await service.getReport(companyId, stored.id);
    expect(fetched?.id).toBe(stored.id);
    expect(fetched?.findings).toEqual({ html: "<html></html>" });

    const listed = await service.listReports(companyId);
    expect(listed.map(r => r.id)).toContain(stored.id);
  });

  it("stores a refused run with its machine reason and no findings, never fabricating success", async () => {
    const companyId = await seedCompany();
    const service = floorplanReportService(db);
    const stored = await service.storeReport({
      companyId,
      projectId: null,
      repository: "tt-a1i/floorplan-fixture",
      commitSha: null,
      floorplanVersion: "1.0.0",
      generatedAt: new Date("2026-01-01T00:00:00.000Z"),
      ok: false,
      refusalReason: "claude_cli_failed",
    });
    expect(stored.ok).toBe(false);
    expect(stored.refusalReason).toBe("claude_cli_failed");
    expect(stored.findings).toBeNull();
  });

  it("rejects a reported success with no findings payload (would hide a fabricated clean report)", async () => {
    const companyId = await seedCompany();
    const service = floorplanReportService(db);
    await expect(
      service.storeReport({
        companyId,
        projectId: null,
        repository: "tt-a1i/floorplan-fixture",
        commitSha: "b".repeat(40),
        floorplanVersion: "1.0.0",
        generatedAt: new Date(),
        ok: true,
        findings: undefined as unknown as Record<string, unknown>,
      }),
    ).rejects.toBeInstanceOf(FloorplanReportRefusalError);
  });

  it("rejects a reported failure with no refusal reason (would hide why it failed)", async () => {
    const companyId = await seedCompany();
    const service = floorplanReportService(db);
    await expect(
      service.storeReport({
        companyId,
        projectId: null,
        repository: "tt-a1i/floorplan-fixture",
        commitSha: null,
        floorplanVersion: "1.0.0",
        generatedAt: new Date(),
        ok: false,
      }),
    ).rejects.toBeInstanceOf(FloorplanReportRefusalError);
  });

  it("never returns a report belonging to a different company", async () => {
    const companyA = await seedCompany();
    const companyB = await seedCompany();
    const service = floorplanReportService(db);
    const stored = await service.storeReport({
      companyId: companyA,
      projectId: null,
      repository: "tt-a1i/floorplan-fixture",
      commitSha: "c".repeat(40),
      floorplanVersion: "1.0.0",
      generatedAt: new Date(),
      ok: true,
      findings: { html: "" },
    });
    expect(await service.getReport(companyB, stored.id)).toBeNull();
    expect((await service.listReports(companyB)).map(r => r.id)).not.toContain(stored.id);
  });

  it("filters listReports by projectId when given one", async () => {
    const companyId = await seedCompany();
    const service = floorplanReportService(db);
    const projectIdA = await seedProjectWithWorkspace(companyId);
    const projectIdB = await seedProjectWithWorkspace(companyId);
    const reportA = await service.storeReport({
      companyId, projectId: projectIdA, repository: "r", commitSha: null, floorplanVersion: "1.0.0",
      generatedAt: new Date(), ok: true, findings: { html: "a" },
    });
    await service.storeReport({
      companyId, projectId: projectIdB, repository: "r", commitSha: null, floorplanVersion: "1.0.0",
      generatedAt: new Date(), ok: true, findings: { html: "b" },
    });
    const listed = await service.listReports(companyId, projectIdA);
    expect(listed.map(r => r.id)).toEqual([reportA.id]);
  });

  describe("latestOkReportForProject (MON-1803)", () => {
    async function store(companyId: string, projectId: string, ok: boolean) {
      return floorplanReportService(db).storeReport({
        companyId, projectId, repository: "r", commitSha: null, floorplanVersion: "0.11.0", generatedAt: new Date(), ok,
        ...(ok ? { findings: { html: "<html></html>" } } : { refusalReason: "run_failed" }),
      });
    }

    it("returns the project's newest successful report and ignores a newer refused one", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProjectWithWorkspace(companyId);
      await store(companyId, projectId, true);
      const newest = await store(companyId, projectId, true);
      await store(companyId, projectId, false);
      const latest = await floorplanReportService(db).latestOkReportForProject(companyId, projectId);
      expect(latest?.id).toBe(newest.id);
    });

    it("returns null when the project only has refused reports, or none", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProjectWithWorkspace(companyId);
      expect(await floorplanReportService(db).latestOkReportForProject(companyId, projectId)).toBeNull();
      await store(companyId, projectId, false);
      expect(await floorplanReportService(db).latestOkReportForProject(companyId, projectId)).toBeNull();
    });

    it("never returns another project's or another company's report", async () => {
      const companyA = await seedCompany();
      const companyB = await seedCompany();
      const projectA = await seedProjectWithWorkspace(companyA);
      const projectB = await seedProjectWithWorkspace(companyB);
      await store(companyA, projectA, true);
      expect(await floorplanReportService(db).latestOkReportForProject(companyB, projectB)).toBeNull();
      expect(await floorplanReportService(db).latestOkReportForProject(companyB, projectA)).toBeNull();
    });
  });

  it("refuses fail-closed with project_workspace_unavailable when the project has no primary local workspace", async () => {
    const companyId = await seedCompany();
    const [project] = await db.insert(projects).values({ companyId, name: "No workspace" }).returning();
    const result = await triggerFloorplanGeneration(db, { companyId, projectId: project!.id });
    expect(result).toEqual({
      ok: false,
      reason: "project_workspace_unavailable",
      detail: expect.stringContaining("no primary local-path workspace"),
    });
    const service = floorplanReportService(db);
    expect(await service.listReports(companyId)).toEqual([]);
  });

  it("runs the real generator against the project's primary workspace cwd and stores a success report", async () => {
    const companyId = await seedCompany();
    const projectId = await seedProjectWithWorkspace(companyId, { cwd: "/some/repo" });
    mockedRunFloorplanGeneration.mockResolvedValueOnce({
      ok: true,
      html: "<html>map</html>",
      commitSha: "d".repeat(40),
    });

    const result = await triggerFloorplanGeneration(db, { companyId, projectId });
    expect(mockedRunFloorplanGeneration).toHaveBeenCalledWith({ repoPath: "/some/repo" });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.report.commitSha).toBe("d".repeat(40));
    expect(result.report.findings).toEqual({ html: "<html>map</html>" });
    expect(result.report.projectId).toBe(projectId);
  });

  it("stores a refused report when the generator itself refuses, never fabricating success", async () => {
    const companyId = await seedCompany();
    const projectId = await seedProjectWithWorkspace(companyId, { cwd: "/some/repo" });
    mockedRunFloorplanGeneration.mockResolvedValueOnce({
      ok: false,
      reason: "claude_cli_failed",
      detail: "claude exited 1",
    });

    const result = await triggerFloorplanGeneration(db, { companyId, projectId });
    expect(result).toEqual({ ok: false, reason: "claude_cli_failed", detail: "claude exited 1" });
    const service = floorplanReportService(db);
    const listed = await service.listReports(companyId, projectId);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.ok).toBe(false);
    expect(listed[0]?.refusalReason).toBe("claude_cli_failed");
  });
});
