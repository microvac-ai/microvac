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
});
