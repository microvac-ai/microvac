import express from "express";
import request from "supertest";
import type { Db } from "@paperclipai/db";
import { describe, expect, it, vi } from "vitest";

const companyA = "11111111-1111-4111-8111-111111111111";
const companyB = "22222222-2222-4222-8222-222222222222";

const storeReport = vi.fn();
const getReport = vi.fn();
const listReports = vi.fn();
const runArchifyAnalysis = vi.fn();
const logActivity = vi.fn(async (..._args: unknown[]) => undefined);

vi.mock("../services/archify-report.js", () => ({
  archifyReportService: () => ({ storeReport, getReport, listReports }),
}));
vi.mock("../services/archify-analysis.js", () => ({
  runArchifyAnalysis: (db: unknown, options: unknown) => runArchifyAnalysis(db, options),
}));
vi.mock("../services/index.js", () => ({ logActivity: (db: unknown, input: unknown) => logActivity(db, input) }));

async function loadApp() {
  const { archifyReportRoutes } = await import("./archify-reports.js");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = { type: "agent", companyId: companyA, agentId: "agent-1", source: "agent_key" };
    next();
  });
  app.use("/api", archifyReportRoutes({} as Db));
  return app;
}

describe("archify report routes (MON-1484)", () => {
  it("lists reports scoped to the requester's own company, refusing a different companyId in the path", async () => {
    const app = await loadApp();
    listReports.mockResolvedValueOnce([{ id: "r1" }]);

    const ok = await request(app).get(`/api/companies/${companyA}/archify/reports`);
    expect(ok.status).toBe(200);
    expect(ok.body.reports).toEqual([{ id: "r1" }]);
    expect(listReports).toHaveBeenCalledWith(companyA);

    const crossCompany = await request(app).get(`/api/companies/${companyB}/archify/reports`);
    expect(crossCompany.status).toBe(403);
  });

  it("persists a stored success report and returns it", async () => {
    const app = await loadApp();
    runArchifyAnalysis.mockResolvedValueOnce({ ok: true, report: { id: "r2", ok: true } });

    const response = await request(app)
      .post(`/api/companies/${companyA}/archify/reports`)
      .send({ projectWorkspaceId: "ws-1" });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ id: "r2", ok: true });
    expect(runArchifyAnalysis).toHaveBeenCalledWith({}, { companyId: companyA, projectWorkspaceId: "ws-1" });
    expect(logActivity).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ companyId: companyA, action: "archify_report.requested", details: { ok: true } }),
    );
  });

  it("rejects a run request with no projectWorkspaceId, never calling the orchestration layer", async () => {
    const app = await loadApp();
    const response = await request(app).post(`/api/companies/${companyA}/archify/reports`).send({});
    expect(response.status).toBe(400);
    expect(runArchifyAnalysis).not.toHaveBeenCalled();
  });

  it("surfaces a fail-closed refusal as 422 with only the stable machine reason, never the raw internal detail", async () => {
    const app = await loadApp();
    runArchifyAnalysis.mockResolvedValueOnce({
      ok: false,
      reason: "no_local_checkout",
      detail: "project workspace ws-1 has no local git checkout (cwd) on /opt/archify/runtime (host web-7)",
    });

    const response = await request(app)
      .post(`/api/companies/${companyA}/archify/reports`)
      .send({ projectWorkspaceId: "ws-1" });
    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      error: "Archify analysis was refused",
      reason: "no_local_checkout",
    });
    // The human-readable detail routinely carries server-internal paths
    // (MON-1690 review): it must never reach the client.
    expect(JSON.stringify(response.body)).not.toContain("/opt/archify/runtime");
  });

  it("404s a report id that getReport could not find in this company", async () => {
    const app = await loadApp();
    getReport.mockResolvedValueOnce(null);
    const response = await request(app).get(`/api/companies/${companyA}/archify/reports/missing`);
    expect(response.status).toBe(404);
  });
});
