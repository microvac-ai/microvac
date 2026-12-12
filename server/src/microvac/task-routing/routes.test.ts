import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

const logActivity = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../services/activity-log.js", () => ({ logActivity }));

import { errorHandler } from "../../middleware/index.js";
import { DEFAULT_TASK_ROUTING_SETTINGS, microvacTaskRoutingRoutes } from "./routes.js";
import { TaskRoutingSettingsStore } from "./settings-store.js";

const board = (userId: string, companyIds = ["c1"]) => ({
  type: "board",
  userId,
  source: "session",
  isInstanceAdmin: false,
  companyIds,
  memberships: companyIds.map((companyId) => ({ companyId, status: "active", membershipRole: "owner" })),
});
const agent = { type: "agent", agentId: "a1", companyId: "c1", source: "agent_key" };

const settings = {
  ...DEFAULT_TASK_ROUTING_SETTINGS,
  enabled: true,
  hesitation: "fallback-agent",
  fallbackAgentId: "6f1c1b4e-5b0b-4bd2-9f54-0d3a2a4a2b10",
  allowlist: [{ model: "claude-sonnet-5", effort: "low", whenToUse: "Routine work" }],
};

const KAEL = "0b1c1b4e-5b0b-4bd2-9f54-0d3a2a4a2b11";
const NEFALD = "1c2d1b4e-5b0b-4bd2-9f54-0d3a2a4a2b12";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  logActivity.mockClear();
});

function createApp(actor: unknown, options: { running?: boolean; canManage?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "microvac-task-routing-routes-"));
  dirs.push(dir);
  const store = new TaskRoutingSettingsStore(path.join(dir, "microvac-task-routing.json"));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use(
    "/api",
    microvacTaskRoutingRoutes({} as never, {
      attachPort: false,
      store: () => (options.running === false ? null : store),
      canManage: async () => options.canManage !== false,
      scope: {
        agentName: async (companyId: string, agentId: string) => (companyId === "c1" && agentId === KAEL ? "Kael" : null),
        projectIds: async (companyId: string, ids: string[]) => (companyId === "c1" ? ids.filter((id) => id === NEFALD) : []),
      },
    }),
  );
  app.use(errorHandler);
  return { app, store };
}

describe("task routing settings routes", () => {
  it("gives the defaults to a company without settings", async () => {
    const { app } = createApp(board("u1"));
    const response = await request(app).get("/api/companies/c1/microvac/task-routing");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ settings: DEFAULT_TASK_ROUTING_SETTINGS, canManage: true });
  });

  it("saves allowlist entries reserved to some agents", async () => {
    const { app, store } = createApp(board("u1"));
    const reserved = { ...settings, allowlist: [{ model: "gpt-6-luna", effort: "medium", provider: "openai-codex", agentIds: [KAEL] }] };
    const saved = await request(app).put("/api/companies/c1/microvac/task-routing").send(reserved);
    expect(saved.status).toBe(200);
    expect(await store.get("c1")).toEqual(reserved);
    const invalid = await request(app)
      .put("/api/companies/c1/microvac/task-routing")
      .send({ ...settings, allowlist: [{ model: "m", effort: null, agentIds: ["takumi"] }] });
    expect(invalid.status).toBe(400);
  });

  it("saves a company's settings and logs the change", async () => {
    const { app, store } = createApp(board("u1"));
    const saved = await request(app).put("/api/companies/c1/microvac/task-routing").send(settings);
    expect(saved.status).toBe(200);
    expect(await store.get("c1")).toEqual(settings);
    expect(await store.get("c2")).toBeNull();
    expect(logActivity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ companyId: "c1", action: "task_routing.settings_updated", entityType: "company" }),
    );
    expect((await request(app).get("/api/companies/c1/microvac/task-routing")).body.settings).toEqual(settings);
  });

  it("rejects malformed settings", async () => {
    const { app } = createApp(board("u1"));
    const response = await request(app)
      .put("/api/companies/c1/microvac/task-routing")
      .send({ ...settings, minProbability: 2 });
    expect(response.status).toBe(400);
  });

  it("keeps changes to members who manage AI connections", async () => {
    const { app } = createApp(board("u1"), { canManage: false });
    expect((await request(app).get("/api/companies/c1/microvac/task-routing")).body.canManage).toBe(false);
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send(settings)).status).toBe(403);
  });

  it("refuses agents and other companies", async () => {
    expect((await request(createApp(agent).app).put("/api/companies/c1/microvac/task-routing").send(settings)).status).toBe(403);
    expect((await request(createApp(agent).app).get("/api/companies/c2/microvac/task-routing")).status).toBe(403);
  });

  it("answers 409 when task routing is off on the instance", async () => {
    const { app } = createApp(board("u1"), { running: false });
    expect((await request(app).get("/api/companies/c1/microvac/task-routing")).status).toBe(409);
  });

  it("keeps the reservations when the company settings are saved", async () => {
    const { app, store } = createApp(board("u1"));
    await store.setReservedProjects("c1", KAEL, [NEFALD]);
    await request(app).put("/api/companies/c1/microvac/task-routing").send({ ...settings, reservedProjects: false });
    expect(await store.reservedProjects("c1", KAEL)).toEqual([NEFALD]);
    const read = await request(app).get("/api/companies/c1/microvac/task-routing");
    expect(read.body.settings.reservedProjects).toBe(false);
    expect(read.body.settings).not.toHaveProperty("reservations");
  });

  it("accepts the settings of a client that does not know the reserved projects switch", async () => {
    const { reservedProjects: _omitted, ...older } = settings;
    const { app, store } = createApp(board("u1"));
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send(older)).status).toBe(200);
    expect((await store.get("c1"))?.reservedProjects).toBe(true);
  });

  it("puts the project first by default and saves the decision order (ADR 0025)", async () => {
    expect(DEFAULT_TASK_ROUTING_SETTINGS.decisionOrder).toBe("project-first");
    const { decisionOrder: _omitted, ...older } = settings;
    const { app, store } = createApp(board("u1"));
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send(older)).status).toBe(200);
    expect((await store.get("c1"))?.decisionOrder).toBe("project-first");
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send({ ...settings, decisionOrder: "together" })).status).toBe(200);
    expect((await request(app).get("/api/companies/c1/microvac/task-routing")).body.settings.decisionOrder).toBe("together");
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send({ ...settings, decisionOrder: "agent-first" })).status).toBe(400);
  });

  it("saves the pinned-model agents, the quota limit and the allowlist providers (MON-1368)", async () => {
    const { app, store } = createApp(board("u1"));
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send(settings)).status).toBe(200);
    expect(await store.get("c1")).toMatchObject({ pinnedModelAgentIds: [], quotaLimit: 90 });
    const pinned = "11111111-1111-4111-8111-111111111111";
    const next = {
      ...settings,
      pinnedModelAgentIds: [pinned],
      quotaLimit: 85,
      allowlist: [{ model: "gpt-6.1-terra", effort: "medium", provider: "openai-codex" }],
    };
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send(next)).status).toBe(200);
    expect((await request(app).get("/api/companies/c1/microvac/task-routing")).body.settings).toMatchObject({
      pinnedModelAgentIds: [pinned],
      quotaLimit: 85,
      allowlist: [{ model: "gpt-6.1-terra", effort: "medium", provider: "openai-codex" }],
    });
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send({ ...settings, quotaLimit: 0 })).status).toBe(400);
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send({ ...settings, pinnedModelAgentIds: ["rei"] })).status).toBe(400);
  });

  it("saves whether routing chooses the model of tasks created assigned, on by default (MON-1664)", async () => {
    const { app, store } = createApp(board("u1"));
    const { routeModelForAssigned: _omitted, ...older } = settings as typeof settings & { routeModelForAssigned?: boolean };
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send(older)).status).toBe(200);
    expect((await store.get("c1"))?.routeModelForAssigned).toBe(true);
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send({ ...settings, routeModelForAssigned: false })).status).toBe(200);
    expect((await request(app).get("/api/companies/c1/microvac/task-routing")).body.settings.routeModelForAssigned).toBe(false);
    expect((await request(app).put("/api/companies/c1/microvac/task-routing").send({ ...settings, routeModelForAssigned: "yes" })).status).toBe(400);
  });
});

describe("reserved projects routes (ADR 0021)", () => {
  const url = `/api/companies/c1/microvac/task-routing/agents/${KAEL}/reserved-projects`;

  it("reads and saves an agent's reserved projects, and logs the change", async () => {
    const { app, store } = createApp(board("u1"));
    expect((await request(app).get(url)).body).toEqual({ projectIds: [], enabled: true, canManage: true });
    const saved = await request(app).put(url).send({ projectIds: [NEFALD, NEFALD] });
    expect(saved.status).toBe(200);
    expect(saved.body.projectIds).toEqual([NEFALD]);
    expect(await store.reservedProjects("c1", KAEL)).toEqual([NEFALD]);
    expect(logActivity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "task_routing.reserved_projects_updated",
        entityType: "agent",
        entityId: KAEL,
        details: { projectIds: [NEFALD], _previous: { projectIds: [] } },
      }),
    );
    await request(app).put(url).send({ projectIds: [] });
    expect((await store.get("c1"))?.reservations).toEqual({});
  });

  it("rejects unknown agents and projects of another company", async () => {
    const { app } = createApp(board("u1"));
    expect((await request(app).put(url.replace(KAEL, NEFALD)).send({ projectIds: [] })).status).toBe(404);
    const unknown = await request(app).put(url).send({ projectIds: [KAEL] });
    expect(unknown.status).toBe(422);
  });

  it("keeps changes to members who manage AI connections, never agents", async () => {
    expect((await request(createApp(board("u1"), { canManage: false }).app).put(url).send({ projectIds: [NEFALD] })).status).toBe(403);
    expect((await request(createApp(agent).app).put(url).send({ projectIds: [NEFALD] })).status).toBe(403);
    expect((await request(createApp(board("u2", ["c2"])).app).get(url)).status).toBe(403);
  });
});
