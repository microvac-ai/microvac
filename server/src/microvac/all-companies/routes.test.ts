import express, { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../../middleware/index.js";
import { microvacAllCompaniesRoutes, type AllCompaniesCompany } from "./routes.js";

const companies: AllCompaniesCompany[] = [
  { id: "c1", name: "Monolith", issuePrefix: "MON", status: "active", logoUrl: null },
  { id: "c2", name: "Engawa", issuePrefix: "ENG", status: "active", logoUrl: "https://example.test/engawa.png" },
  { id: "c3", name: "Hidden", issuePrefix: "HID", status: "active", logoUrl: null },
  { id: "c4", name: "Old", issuePrefix: "OLD", status: "archived", logoUrl: null },
];

const board = (companyIds: string[]) => ({
  type: "board",
  userId: "u1",
  source: "session",
  isInstanceAdmin: false,
  companyIds,
  memberships: companyIds.map((companyId) => ({ companyId, status: "active", membershipRole: "owner" })),
});

const issue = (companyId: string, id: string, updatedAt: string, createdAt = updatedAt) => ({ id, companyId, updatedAt, createdAt });

/** Stand-ins for the upstream per-company routes the aggregate reads through. */
function fakeUpstream(calls: string[], failedCompany?: string, decisionCount = 0) {
  const api = Router();
  const issues: Record<string, ReturnType<typeof issue>[]> = {
    c1: [issue("c1", "m3", "2026-12-08T10:00:00Z"), issue("c1", "m2", "2026-12-06T10:00:00Z"), issue("c1", "m1", "2026-12-01T10:00:00Z")],
    c2: [issue("c2", "e2", "2026-12-07T10:00:00Z"), issue("c2", "e1", "2026-12-05T10:00:00Z")],
    c3: [issue("c3", "h1", "2026-12-09T10:00:00Z")],
  };
  api.get("/companies/:companyId/issues", (req, res) => {
    const companyId = String(req.params.companyId);
    // The upstream route keeps its own company check.
    if (!(req.actor.companyIds ?? []).includes(companyId)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    calls.push(req.originalUrl);
    const limit = req.query.limit === undefined ? 500 : Number(req.query.limit);
    const offset = Number(req.query.offset ?? 0);
    const rows = [...(issues[companyId] ?? [])];
    if (req.query.sortDir === "asc") rows.reverse();
    res.json(rows.slice(offset, offset + limit));
  });
  api.get("/companies/:companyId/attention", (req, res) => {
    const companyId = String(req.params.companyId);
    calls.push(req.originalUrl);
    const view = String(req.query.view);
    if (companyId === failedCompany && view === "unassigned") {
      res.status(500).json({ error: "boom" });
      return;
    }
    const byView: Record<string, { id: string; companyId: string; activityAt: string }[]> = {
      mine: [{ id: `${companyId}-a`, companyId, activityAt: companyId === "c1" ? "2026-12-08T09:00:00Z" : "2026-12-08T11:00:00Z" }],
      unassigned: [{ id: `${companyId}-a`, companyId, activityAt: "2026-12-01T00:00:00Z" }],
      company: [{ id: `${companyId}-b`, companyId, activityAt: "2026-12-02T00:00:00Z" }],
    };
    const extra = view === "company" ? Array.from({ length: decisionCount }, (_, index) => ({ id: `${companyId}-extra-${index}`, companyId, activityAt: "2026-12-01T00:00:00Z" })) : [];
    res.json({ items: [...(byView[view] ?? []), ...extra] });
  });
  api.get("/companies/:companyId/goals", (req, res) => {
    res.json([{ id: `${req.params.companyId}-g`, companyId: req.params.companyId }]);
  });
  api.get("/companies/:companyId/dashboard", (req, res) => {
    calls.push(req.originalUrl);
    if (req.params.companyId === "c2") {
      res.status(500).json({ error: "boom" });
      return;
    }
    res.json({ companyId: req.params.companyId, tasks: { open: 1 } });
  });
  api.get("/companies/:companyId/home-dashboard", (req, res) => {
    calls.push(req.originalUrl);
    if (req.params.companyId === "c2") {
      res.status(500).json({ error: "boom" });
      return;
    }
    res.json({ companyId: req.params.companyId, rows: [] });
  });
  const sidebarBadgesByCompany: Record<string, { inbox: number; approvals: number; failedRuns: number; joinRequests: number; unreadIssueIds: string[] }> = {
    c1: { inbox: 3, approvals: 1, failedRuns: 1, joinRequests: 0, unreadIssueIds: ["m1", "m2"] },
    c2: { inbox: 2, approvals: 0, failedRuns: 0, joinRequests: 2, unreadIssueIds: ["e1"] },
    c3: { inbox: 5, approvals: 0, failedRuns: 0, joinRequests: 0, unreadIssueIds: ["h1"] },
  };
  api.get("/companies/:companyId/sidebar-badges", (req, res) => {
    const companyId = String(req.params.companyId);
    calls.push(req.originalUrl);
    res.json(sidebarBadgesByCompany[companyId] ?? { inbox: 0, approvals: 0, failedRuns: 0, joinRequests: 0, unreadIssueIds: [] });
  });
  return api;
}

function createApp(actor: unknown, calls: string[] = [], failedCompany?: string, decisionCount = 0) {
  const app = express();
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  const api = Router();
  api.use(microvacAllCompaniesRoutes({ api: fakeUpstream(calls, failedCompany, decisionCount), listCompanies: async () => companies }));
  app.use("/api", api);
  app.use(errorHandler);
  return app;
}

describe("GET /api/microvac/all-companies/issues", () => {
  it("merges the accessible companies' tasks in one order, newest first", async () => {
    const res = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/all-companies/issues?limit=3");
    expect(res.status).toBe(200);
    expect(res.body.items.map((row: { id: string }) => row.id)).toEqual(["m3", "e2", "m2"]);
    expect(res.body.nextOffset).toBe(3);
  });

  it("pages across companies without gaps or repeats", async () => {
    const app = createApp(board(["c1", "c2"]));
    const second = await request(app).get("/api/microvac/all-companies/issues?limit=3&offset=3");
    expect(second.body.items.map((row: { id: string }) => row.id)).toEqual(["e1", "m1"]);
    expect(second.body.nextOffset).toBeNull();
  });

  it("follows the requested sort direction", async () => {
    const res = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/all-companies/issues?limit=2&sortDir=asc");
    expect(res.body.items.map((row: { id: string }) => row.id)).toEqual(["m1", "e1"]);
  });

  it("reads only the companies the person belongs to, never archived ones", async () => {
    const calls: string[] = [];
    const res = await request(createApp(board(["c1", "c4"]), calls)).get("/api/microvac/all-companies/issues?limit=10");
    expect(res.body.items.map((row: { companyId: string }) => row.companyId)).toEqual(["c1", "c1", "c1"]);
    expect(calls.every((call) => call.startsWith("/api/companies/c1/"))).toBe(true);
  });

  it("forwards the list filters and asks each company for enough rows", async () => {
    const calls: string[] = [];
    await request(createApp(board(["c1"]), calls))
      .get("/api/microvac/all-companies/issues?limit=5&offset=10&status=todo,in_progress&touchedByUserId=me&q=foo&view=index&unknown=x");
    const url = new URL(calls[0]!, "http://x");
    expect(url.searchParams.get("status")).toBe("todo,in_progress");
    expect(url.searchParams.get("touchedByUserId")).toBe("me");
    expect(url.searchParams.get("q")).toBe("foo");
    expect(url.searchParams.get("view")).toBe("index");
    expect(url.searchParams.get("unknown")).toBeNull();
    expect(url.searchParams.get("offset")).toBe("0");
    expect(url.searchParams.get("limit")).toBe("16");
  });

  it("rejects a window past the upstream list limit", async () => {
    const res = await request(createApp(board(["c1"]))).get("/api/microvac/all-companies/issues?limit=100&offset=950");
    expect(res.status).toBe(400);
  });

  it("refuses agent keys, which never span companies", async () => {
    const res = await request(createApp({ type: "agent", agentId: "a1", companyId: "c1" })).get("/api/microvac/all-companies/issues");
    expect(res.status).toBe(403);
  });
});

describe("GET /api/microvac/all-companies/decisions", () => {
  it("returns healthy companies and identifies a company whose feed fails", async () => {
    const res = await request(createApp(board(["c1", "c2"]), [], "c1")).get("/api/microvac/all-companies/decisions");
    expect(res.status).toBe(200);
    expect(res.body.items.map((row: { id: string }) => row.id)).toEqual(["c2-a", "c2-b"]);
    expect(res.body.failedCompanies).toEqual([{ id: "c1", name: "Monolith", issuePrefix: "MON" }]);
  });
  it("pages beyond 1000 decisions without losing the remaining rows", async () => {
    const app = createApp(board(["c1"]), [], undefined, 1201);
    const res = await request(app).get("/api/microvac/all-companies/decisions?limit=200&offset=1200");
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(3);
    expect(res.body.nextOffset).toBeNull();
  });
  it("forwards dismissed-card inclusion only to accessible, active companies", async () => {
    const calls: string[] = [];
    const res = await request(createApp(board(["c1", "c4"]), calls)).get("/api/microvac/all-companies/decisions?includeDismissed=true");
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
    expect(calls.every((call) => call.startsWith("/api/companies/c1/") && new URL(call, "http://x").searchParams.get("includeDismissed") === "true")).toBe(true);
  });

  it("merges the three decision feeds of every company, once per card, by latest activity, with company identity", async () => {
    const res = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/all-companies/decisions");
    expect(res.status).toBe(200);
    expect(res.body.items.map((row: { id: string }) => row.id)).toEqual(["c2-a", "c1-a", "c1-b", "c2-b"]);
    expect(
      res.body.items.map((row: { id: string; companyName: string; companyIssuePrefix: string; companyLogoUrl: string | null }) => [
        row.id,
        row.companyName,
        row.companyIssuePrefix,
        row.companyLogoUrl,
      ]),
    ).toEqual([
      ["c2-a", "Engawa", "ENG", "https://example.test/engawa.png"],
      ["c1-a", "Monolith", "MON", null],
      ["c1-b", "Monolith", "MON", null],
      ["c2-b", "Engawa", "ENG", "https://example.test/engawa.png"],
    ]);
  });
});

describe("GET /api/microvac/all-companies/blocked", () => {
  it("merges each company's block-reason and blocked-status tasks, tagged by company", async () => {
    const res = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/all-companies/blocked");
    expect(res.status).toBe(200);
    expect([...new Set(res.body.items.map((row: { id: string }) => row.id))].sort()).toEqual(["e1", "e2", "m1", "m2", "m3"]);
  });

  it("reads only the companies the person belongs to, never archived ones", async () => {
    const calls: string[] = [];
    const res = await request(createApp(board(["c1", "c4"]), calls)).get("/api/microvac/all-companies/blocked");
    expect(res.status).toBe(200);
    expect(calls.every((call) => call.startsWith("/api/companies/c1/"))).toBe(true);
  });

  it("forwards blockReason=* and status=blocked with includeBlockedBy", async () => {
    const calls: string[] = [];
    await request(createApp(board(["c1"]), calls)).get("/api/microvac/all-companies/blocked");
    const urls = calls.map((call) => new URL(call, "http://x"));
    expect(urls.some((url) => url.searchParams.get("blockReason") === "*" && url.searchParams.get("includeBlockedBy") === "true")).toBe(true);
    expect(urls.some((url) => url.searchParams.get("status") === "blocked" && url.searchParams.get("includeBlockedBy") === "true")).toBe(true);
  });

  it("refuses agent keys, which never span companies", async () => {
    const res = await request(createApp({ type: "agent", agentId: "a1", companyId: "c1" })).get("/api/microvac/all-companies/blocked");
    expect(res.status).toBe(403);
  });
});

describe("GET /api/microvac/all-companies/sidebar-badges", () => {
  it("sums each company's badge counters and merges their unread issue ids", async () => {
    const res = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/all-companies/sidebar-badges");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      inbox: 5,
      approvals: 1,
      failedRuns: 1,
      joinRequests: 2,
      unreadIssueIds: ["m1", "m2", "e1"],
    });
  });

  it("reads only the companies the person belongs to, never archived ones", async () => {
    const calls: string[] = [];
    const res = await request(createApp(board(["c1", "c4"]), calls)).get("/api/microvac/all-companies/sidebar-badges");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ inbox: 3, approvals: 1, failedRuns: 1, joinRequests: 0, unreadIssueIds: ["m1", "m2"] });
    expect(calls.every((call) => call.startsWith("/api/companies/c1/"))).toBe(true);
  });

  it("refuses agent keys, which never span companies", async () => {
    const res = await request(createApp({ type: "agent", agentId: "a1", companyId: "c1" })).get("/api/microvac/all-companies/sidebar-badges");
    expect(res.status).toBe(403);
  });
});

describe("GET /api/microvac/all-companies/goals", () => {
  it("lists every accessible company's goals", async () => {
    const res = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/all-companies/goals");
    expect(res.body.items.map((row: { id: string }) => row.id)).toEqual(["c1-g", "c2-g"]);
  });
});

describe("GET /api/microvac/all-companies/dashboard", () => {
  it("fails as a whole when one company cannot be read", async () => {
    const res = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/all-companies/dashboard");
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("ENG");
  });

  it("returns one summary per company", async () => {
    const res = await request(createApp(board(["c1"]))).get("/api/microvac/all-companies/dashboard");
    expect(res.body.items).toEqual([{
      companyId: "c1", tasks: { open: 1 },
      companyName: "Monolith", companyIssuePrefix: "MON", companyLogoUrl: null,
    }]);
  });

  it("reads each company's classic dashboard summary", async () => {
    const calls: string[] = [];
    await request(createApp(board(["c1"]), calls)).get("/api/microvac/all-companies/dashboard?groupBy=agent&since=24h");
    expect(calls).toContain("/api/companies/c1/dashboard");
    expect(calls.some((call) => call.includes("home-dashboard"))).toBe(false);
  });
});

describe("GET /api/microvac/all-companies/home-dashboard", () => {
  it("fails as a whole when one company cannot be read", async () => {
    const res = await request(createApp(board(["c1", "c2"]))).get("/api/microvac/all-companies/home-dashboard");
    expect(res.status).toBe(502);
  });

  it("returns one home block per company with its metadata", async () => {
    const res = await request(createApp(board(["c1"]))).get("/api/microvac/all-companies/home-dashboard");
    expect(res.body.items).toEqual([{
      companyId: "c1", rows: [],
      companyName: "Monolith", companyIssuePrefix: "MON", companyLogoUrl: null,
    }]);
  });

  it("forwards groupBy and since to each company's home read", async () => {
    const calls: string[] = [];
    await request(createApp(board(["c1"]), calls)).get("/api/microvac/all-companies/home-dashboard?groupBy=agent&since=24h");
    expect(calls).toContain("/api/companies/c1/home-dashboard?groupBy=agent&since=24h");
  });
});
