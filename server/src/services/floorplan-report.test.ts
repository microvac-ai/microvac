import { randomUUID } from "node:crypto";
import { companies, createDb, applyPendingMigrations, type Db } from "@paperclipai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { floorplanReportService, FloorplanReportRefusalError, triggerFloorplanGeneration } from "./floorplan-report.js";

describe("floorplan report service (MON-1753)", () => {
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

  it("stores a successful report with its full provenance and returns it scoped to the company", async () => {
    const companyId = await seedCompany();
    const service = floorplanReportService(db);
    const stored = await service.storeReport({
      companyId,
      repository: "tt-a1i/floorplan-fixture",
      commitSha: "a".repeat(40),
      floorplanVersion: "1.0.0",
      generatedAt: new Date("2026-01-01T00:00:00.000Z"),
      ok: true,
      findings: { nodes: [] },
    });
    expect(stored.companyId).toBe(companyId);
    expect(stored.commitSha).toBe("a".repeat(40));
    expect(stored.floorplanVersion).toBe("1.0.0");
    expect(stored.ok).toBe(true);

    const fetched = await service.getReport(companyId, stored.id);
    expect(fetched?.id).toBe(stored.id);
    expect(fetched?.findings).toEqual({ nodes: [] });

    const listed = await service.listReports(companyId);
    expect(listed.map(r => r.id)).toContain(stored.id);
  });

  it("stores a refused run with its machine reason and no findings, never fabricating success", async () => {
    const companyId = await seedCompany();
    const service = floorplanReportService(db);
    const stored = await service.storeReport({
      companyId,
      repository: "tt-a1i/floorplan-fixture",
      commitSha: null,
      floorplanVersion: "1.0.0",
      generatedAt: new Date("2026-01-01T00:00:00.000Z"),
      ok: false,
      refusalReason: "not_implemented",
    });
    expect(stored.ok).toBe(false);
    expect(stored.refusalReason).toBe("not_implemented");
    expect(stored.findings).toBeNull();
  });

  it("rejects a reported success with no findings payload (would hide a fabricated clean report)", async () => {
    const companyId = await seedCompany();
    const service = floorplanReportService(db);
    await expect(
      service.storeReport({
        companyId,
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
      repository: "tt-a1i/floorplan-fixture",
      commitSha: "c".repeat(40),
      floorplanVersion: "1.0.0",
      generatedAt: new Date(),
      ok: true,
      findings: {},
    });
    expect(await service.getReport(companyB, stored.id)).toBeNull();
    expect((await service.listReports(companyB)).map(r => r.id)).not.toContain(stored.id);
  });

  it("triggerFloorplanGeneration refuses fail-closed with not_implemented and persists nothing (real generator lands in a follow-up tranche)", async () => {
    const companyId = await seedCompany();
    const result = await triggerFloorplanGeneration(db, { companyId });
    expect(result).toEqual({
      ok: false,
      reason: "not_implemented",
      detail: expect.stringContaining("not wired yet"),
    });

    const service = floorplanReportService(db);
    expect(await service.listReports(companyId)).toEqual([]);
  });
});
