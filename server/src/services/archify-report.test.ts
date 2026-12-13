import { randomUUID } from "node:crypto";
import { companies, createDb, applyPendingMigrations, type Db } from "@paperclipai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { archifyReportService, ArchifyReportRefusalError } from "./archify-report.js";

describe("archify report service (MON-1484)", () => {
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

  async function seedCompany() {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Archify report co", issuePrefix: `A${companyId.slice(0, 6)}` });
    return companyId;
  }

  it("stores a successful report with its full provenance and returns it scoped to the company", async () => {
    const companyId = await seedCompany();
    const service = archifyReportService(db);
    const stored = await service.storeReport({
      companyId,
      repository: "tt-a1i/archify-fixture",
      commitSha: "a".repeat(40),
      archifyVersion: "3.3.5",
      analyzedAt: new Date("2026-01-01T00:00:00.000Z"),
      ok: true,
      findings: { issues: [] },
    });
    expect(stored.companyId).toBe(companyId);
    expect(stored.commitSha).toBe("a".repeat(40));
    expect(stored.archifyVersion).toBe("3.3.5");
    expect(stored.ok).toBe(true);

    const fetched = await service.getReport(companyId, stored.id);
    expect(fetched?.id).toBe(stored.id);
    expect(fetched?.findings).toEqual({ issues: [] });

    const listed = await service.listReports(companyId);
    expect(listed.map(r => r.id)).toContain(stored.id);
  });

  it("stores a refused run with its machine reason and no findings, never fabricating success", async () => {
    const companyId = await seedCompany();
    const service = archifyReportService(db);
    const stored = await service.storeReport({
      companyId,
      repository: "tt-a1i/archify-fixture",
      commitSha: null,
      archifyVersion: "3.3.5",
      analyzedAt: new Date("2026-01-01T00:00:00.000Z"),
      ok: false,
      refusalReason: "cgroup_delegation_unavailable",
    });
    expect(stored.ok).toBe(false);
    expect(stored.refusalReason).toBe("cgroup_delegation_unavailable");
    expect(stored.findings).toBeNull();
  });

  it("rejects a reported success with no findings payload (would hide a fabricated clean report)", async () => {
    const companyId = await seedCompany();
    const service = archifyReportService(db);
    await expect(
      service.storeReport({
        companyId,
        repository: "tt-a1i/archify-fixture",
        commitSha: "b".repeat(40),
        archifyVersion: "3.3.5",
        analyzedAt: new Date(),
        ok: true,
        findings: undefined as unknown as Record<string, unknown>,
      }),
    ).rejects.toBeInstanceOf(ArchifyReportRefusalError);
  });

  it("never returns a report belonging to a different company", async () => {
    const companyA = await seedCompany();
    const companyB = await seedCompany();
    const service = archifyReportService(db);
    const stored = await service.storeReport({
      companyId: companyA,
      repository: "tt-a1i/archify-fixture",
      commitSha: "c".repeat(40),
      archifyVersion: "3.3.5",
      analyzedAt: new Date(),
      ok: true,
      findings: {},
    });
    expect(await service.getReport(companyB, stored.id)).toBeNull();
    expect((await service.listReports(companyB)).map(r => r.id)).not.toContain(stored.id);
  });
});
