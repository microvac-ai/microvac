import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID as CI } from "@paperclipai/shared";
import { errorHandler } from "../../middleware/index.js";
import { microvacGlobalPolicyRoutes } from "./routes.js";
import { GLOBAL_POLICIES_FILENAME, GlobalPolicyStore } from "./store.js";

const admin = { type: "board", userId: "u1", source: "session", isInstanceAdmin: true };
const member = { type: "board", userId: "u2", source: "session", isInstanceAdmin: false };
const agent = { type: "agent", agentId: "a1", companyId: "c1", source: "agent_key" };

describe("microvac global policy routes", () => {
  let directory: string;
  let store: GlobalPolicyStore;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "global-policy-routes-"));
    store = new GlobalPolicyStore(path.join(directory, GLOBAL_POLICIES_FILENAME));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  function createApp(actor: unknown, current: GlobalPolicyStore | null = store) {
    const record = vi.fn(async () => {});
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = actor as never;
      next();
    });
    app.use("/api", microvacGlobalPolicyRoutes({} as never, { store: () => current, record }));
    app.use(errorHandler);
    return { app, record };
  }

  it.each([["a board member", member], ["an agent", agent]])("is reserved to instance admins: %s gets 403", async (_label, actor) => {
    const { app, record } = createApp(actor);
    expect((await request(app).get("/api/microvac/global-policies")).status).toBe(403);
    expect((await request(app).get("/api/microvac/global-policies/changes")).status).toBe(403);
    expect((await request(app).patch(`/api/microvac/global-policies/${CI}`).send({ enabled: false })).status).toBe(403);
    expect(store.isEnabled(CI)).toBe(true);
    expect(store.changes()).toEqual([]);
    expect(record).not.toHaveBeenCalled();
  });

  it("lists the catalog with the CI policy on by default", async () => {
    const { app } = createApp(admin);
    const response = await request(app).get("/api/microvac/global-policies");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ revision: 0, policies: [{ id: CI, enabled: true, enforcement: "server", changedBy: null }] });
  });

  it("switches a policy, journals the admin, and writes the activity log once", async () => {
    const { app, record } = createApp(admin);
    const response = await request(app).patch(`/api/microvac/global-policies/${CI}`).send({ enabled: false, expectedRevision: 0 });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      changed: true,
      revision: 1,
      policy: { id: CI, enabled: false, changedBy: { type: "user", id: "u1" } },
      change: { number: 1, policyId: CI, enabled: false, previousEnabled: true, actor: { type: "user", id: "u1" } },
    });
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(expect.anything(), response.body.change);

    const changes = await request(app).get("/api/microvac/global-policies/changes?limit=10");
    expect(changes.status).toBe(200);
    expect(changes.body.changes).toEqual([response.body.change]);
  });

  it("records nothing when the state does not change", async () => {
    const { app, record } = createApp(admin);
    const response = await request(app).patch(`/api/microvac/global-policies/${CI}`).send({ enabled: true });
    expect(response.body).toMatchObject({ changed: false, change: null });
    expect(record).not.toHaveBeenCalled();
  });

  it("answers 409 on a stale revision, 404 on an unknown policy, 400 on a bad body", async () => {
    const { app, record } = createApp(admin);
    await request(app).patch(`/api/microvac/global-policies/${CI}`).send({ enabled: false });
    const stale = await request(app).patch(`/api/microvac/global-policies/${CI}`).send({ enabled: true, expectedRevision: 0 });
    expect(stale.status).toBe(409);
    expect((await request(app).patch("/api/microvac/global-policies/unknown").send({ enabled: true })).status).toBe(404);
    expect((await request(app).patch(`/api/microvac/global-policies/${CI}`).send({ enabled: "no" })).status).toBe(400);
    expect((await request(app).patch(`/api/microvac/global-policies/${CI}`).send({ enabled: true, extra: 1 })).status).toBe(400);
    expect((await request(app).get("/api/microvac/global-policies/changes?limit=0")).status).toBe(400);
    expect(record).toHaveBeenCalledTimes(1);
    expect(store.isEnabled(CI)).toBe(false);
  });

  it("answers 409 when the store is not mounted", async () => {
    const { app } = createApp(admin, null);
    const response = await request(app).get("/api/microvac/global-policies");
    expect(response.status).toBe(409);
  });
});
