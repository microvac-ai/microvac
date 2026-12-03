import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { errorHandler } from "../../middleware/index.js";
import { microvacUpdatesRoutes } from "./routes.js";
import type { MicrovacCoreUpdates } from "./service.js";

const admin = { type: "board", userId: "u1", source: "session", isInstanceAdmin: true };
const member = { type: "board", userId: "u2", source: "session", isInstanceAdmin: false };

function createApp(actor: unknown, updates: Partial<MicrovacCoreUpdates> | null) {
  const record = vi.fn(async () => {});
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use("/api", microvacUpdatesRoutes({} as never, { updates: () => updates as MicrovacCoreUpdates | null, record }));
  app.use(errorHandler);
  return { app, record };
}

const status = { installMode: "managed", run: { id: "r1", fromVersion: "0.1.0-rc.20", targetVersion: "0.1.0-rc.21", state: "running" } };

describe("microvac updates routes", () => {
  it("is reserved to instance admins", async () => {
    const { app } = createApp(member, { status: vi.fn(async () => status) } as never);
    expect((await request(app).get("/api/microvac/updates")).status).toBe(403);
    expect((await request(app).post("/api/microvac/updates/apply")).status).toBe(403);
  });

  it("starts an update and records it in the activity log", async () => {
    const apply = vi.fn(async () => status);
    const { app, record } = createApp(admin, { apply } as never);
    const response = await request(app).post("/api/microvac/updates/apply");
    expect(response.status).toBe(202);
    expect(apply).toHaveBeenCalledWith({ trigger: "manual" });
    expect(record).toHaveBeenCalledWith(expect.anything(), "microvac.core_update.started", { runId: "r1", from: "0.1.0-rc.20", to: "0.1.0-rc.21", state: "running" });
  });

  it("requires the admin to acknowledge data loss before going back", async () => {
    const restore = vi.fn(async () => status);
    const { app, record } = createApp(admin, { restore, rollback: vi.fn(async () => status) } as never);
    expect((await request(app).post("/api/microvac/updates/rollback").send({})).status).toBe(400);
    expect((await request(app).post("/api/microvac/updates/restore").send({ version: "0.1.0-rc.18" })).status).toBe(400);
    expect(record).not.toHaveBeenCalled();
    const response = await request(app).post("/api/microvac/updates/restore").send({ version: "0.1.0-rc.18", acknowledgeDataLoss: true });
    expect(response.status).toBe(202);
    expect(restore).toHaveBeenCalledWith("0.1.0-rc.18");
    expect(record).toHaveBeenCalledWith(expect.anything(), "microvac.core_update.restore_started", expect.objectContaining({ runId: "r1" }));
  });

  it("validates settings", async () => {
    const updateSettings = vi.fn(async () => status);
    const { app, record } = createApp(admin, { updateSettings } as never);
    expect((await request(app).patch("/api/microvac/updates/settings").send({ window: "3h" })).status).toBe(400);
    expect((await request(app).patch("/api/microvac/updates/settings").send({ channel: "nightly" })).status).toBe(400);
    expect((await request(app).patch("/api/microvac/updates/settings").send({ autoUpdate: true, window: "04:30" })).status).toBe(200);
    expect(updateSettings).toHaveBeenCalledWith({ autoUpdate: true, window: "04:30" });
    expect(record).toHaveBeenCalledWith(expect.anything(), "microvac.core_update.settings_updated", { changed: ["autoUpdate", "window"], autoUpdate: true, window: "04:30" });
  });

  it("answers 409 when the service does not run", async () => {
    const { app } = createApp(admin, null);
    const response = await request(app).get("/api/microvac/updates");
    expect(response.status).toBe(409);
  });
});
