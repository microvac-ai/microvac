import express from "express";
import request from "supertest";
import type { Db } from "@paperclipai/db";
import { describe, expect, it, vi } from "vitest";

const companyA = "11111111-1111-4111-8111-111111111111";
const companyB = "22222222-2222-4222-8222-222222222222";
const projectId = "33333333-3333-4333-8333-333333333333";

const storeReport = vi.fn();
const getReport = vi.fn();
const listReports = vi.fn();
const triggerFloorplanGeneration = vi.fn();
const logActivity = vi.fn(async (..._args: unknown[]) => undefined);

vi.mock("../services/floorplan-report.js", () => ({
  floorplanReportService: () => ({ storeReport, getReport, listReports }),
  triggerFloorplanGeneration: (db: unknown, options: unknown) => triggerFloorplanGeneration(db, options),
}));
vi.mock("../services/index.js", () => ({ logActivity: (db: unknown, input: unknown) => logActivity(db, input) }));

async function loadApp() {
  const { floorplanReportRoutes } = await import("./floorplan-reports.js");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = { type: "agent", companyId: companyA, agentId: "agent-1", source: "agent_key" };
    next();
  });
  app.use("/api", floorplanReportRoutes({} as Db));
  return app;
}

describe("floorplan report routes (MON-1753, real generation wired MON-1763)", () => {
  it("lists reports scoped to the requester's own company, refusing a different companyId in the path", async () => {
    const app = await loadApp();
    listReports.mockResolvedValueOnce([{ id: "r1" }]);

    const ok = await request(app).get(`/api/companies/${companyA}/floorplan/reports`);
    expect(ok.status).toBe(200);
    expect(ok.body.reports).toEqual([{ id: "r1" }]);
    expect(listReports).toHaveBeenCalledWith(companyA, undefined);

    const crossCompany = await request(app).get(`/api/companies/${companyB}/floorplan/reports`);
    expect(crossCompany.status).toBe(403);
  });

  it("passes a projectId query filter through to listReports", async () => {
    const app = await loadApp();
    listReports.mockResolvedValueOnce([{ id: "r1" }]);

    const response = await request(app).get(`/api/companies/${companyA}/floorplan/reports?projectId=${projectId}`);
    expect(response.status).toBe(200);
    expect(listReports).toHaveBeenCalledWith(companyA, projectId);
  });

  it("requires a projectId to trigger generation", async () => {
    const app = await loadApp();
    const response = await request(app).post(`/api/companies/${companyA}/floorplan/reports`).send({});
    expect(response.status).toBe(400);
    expect(triggerFloorplanGeneration).not.toHaveBeenCalled();
  });

  it("surfaces a refusal as 422, never a fabricated report", async () => {
    const app = await loadApp();
    triggerFloorplanGeneration.mockResolvedValueOnce({
      ok: false,
      reason: "claude_cli_failed",
      detail: "claude exited 1 (see server log)",
    });

    const response = await request(app)
      .post(`/api/companies/${companyA}/floorplan/reports`)
      .send({ projectId });
    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      error: "Floorplan generation was refused",
      reason: "claude_cli_failed",
    });
    expect(triggerFloorplanGeneration).toHaveBeenCalledWith({}, { companyId: companyA, projectId });
    expect(logActivity).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        companyId: companyA,
        action: "floorplan_report.requested",
        details: { ok: false, reason: "claude_cli_failed" },
      }),
    );
    // The human-readable detail stays server-side, never reaches the client.
    expect(JSON.stringify(response.body)).not.toContain("see server log");
  });

  it("persists a stored success report and returns it", async () => {
    const app = await loadApp();
    triggerFloorplanGeneration.mockResolvedValueOnce({ ok: true, report: { id: "r2", ok: true } });

    const response = await request(app)
      .post(`/api/companies/${companyA}/floorplan/reports`)
      .send({ projectId });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ id: "r2", ok: true });
    expect(logActivity).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ companyId: companyA, action: "floorplan_report.requested", details: { ok: true } }),
    );
  });

  it("404s a report id that getReport could not find in this company", async () => {
    const app = await loadApp();
    getReport.mockResolvedValueOnce(null);
    const response = await request(app).get(`/api/companies/${companyA}/floorplan/reports/missing`);
    expect(response.status).toBe(404);
  });
});
