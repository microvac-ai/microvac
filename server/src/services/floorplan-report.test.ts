import { describe, expect, it, vi } from "vitest";
import {
  floorplanReportService,
  FloorplanReportRefusalError,
  type StoreFloorplanReportInput,
} from "./floorplan-report.js";

function makeDb(insertedRow: unknown) {
  const returning = vi.fn().mockResolvedValue([insertedRow]);
  const values = vi.fn().mockReturnValue({ returning });
  const insert = vi.fn().mockReturnValue({ values });
  const where = vi.fn().mockResolvedValue(insertedRow ? [insertedRow] : []);
  const from = vi.fn().mockReturnValue({ where });
  const select = vi.fn().mockReturnValue({ from });
  return { insert, select, values, returning, where, from } as unknown as Parameters<typeof floorplanReportService>[0];
}

const baseInput: StoreFloorplanReportInput = {
  companyId: "company-1",
  repository: "owner/repo",
  commitSha: "abc123",
  floorplanVersion: "1.0.0",
  generatedAt: new Date("2026-01-01T00:00:00Z"),
  ok: true,
  mapHtml: "<html></html>",
  healthCheck: { findings: [] },
};

describe("floorplanReportService (MON-1753)", () => {
  it("refuses to store an ok report with no map html", async () => {
    const svc = floorplanReportService(makeDb(null));
    await expect(svc.storeReport({ ...baseInput, mapHtml: undefined })).rejects.toThrow(FloorplanReportRefusalError);
  });

  it("refuses to store an ok report with no health check", async () => {
    const svc = floorplanReportService(makeDb(null));
    await expect(svc.storeReport({ ...baseInput, healthCheck: undefined })).rejects.toThrow(
      FloorplanReportRefusalError,
    );
  });

  it("refuses to store a failed report with no refusal reason", async () => {
    const svc = floorplanReportService(makeDb(null));
    await expect(
      svc.storeReport({ ...baseInput, ok: false, mapHtml: undefined, healthCheck: undefined }),
    ).rejects.toThrow(FloorplanReportRefusalError);
  });

  it("refuses to store a failed report that still carries a payload", async () => {
    const svc = floorplanReportService(makeDb(null));
    await expect(svc.storeReport({ ...baseInput, ok: false, refusalReason: "not_implemented" })).rejects.toThrow(
      FloorplanReportRefusalError,
    );
  });

  it("stores and round-trips a valid ok report", async () => {
    const row = {
      id: "r1",
      companyId: "company-1",
      repository: "owner/repo",
      commitSha: "abc123",
      floorplanVersion: "1.0.0",
      generatedAt: baseInput.generatedAt,
      ok: true,
      refusalReason: null,
      mapHtml: "<html></html>",
      healthCheck: { findings: [] },
      createdAt: new Date("2026-01-01T00:00:01Z"),
    };
    const svc = floorplanReportService(makeDb(row));
    const result = await svc.storeReport(baseInput);
    expect(result).toEqual(row);
  });

  it("stores a refused report and lets it be read back", async () => {
    const row = {
      id: "r2",
      companyId: "company-1",
      repository: "unresolved",
      commitSha: null,
      floorplanVersion: "unresolved",
      generatedAt: baseInput.generatedAt,
      ok: false,
      refusalReason: "not_implemented",
      mapHtml: null,
      healthCheck: null,
      createdAt: new Date("2026-01-01T00:00:01Z"),
    };
    const svc = floorplanReportService(makeDb(row));
    const result = await svc.storeReport({
      companyId: "company-1",
      repository: "unresolved",
      commitSha: null,
      floorplanVersion: "unresolved",
      generatedAt: baseInput.generatedAt,
      ok: false,
      refusalReason: "not_implemented",
    });
    expect(result.ok).toBe(false);
    expect(result.refusalReason).toBe("not_implemented");

    const fetched = await svc.getReport("company-1", "r2");
    expect(fetched).toEqual(row);
  });
});
