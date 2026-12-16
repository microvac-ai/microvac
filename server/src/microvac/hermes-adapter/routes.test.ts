import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { errorHandler } from "../../middleware/index.js";
import type { HermesAdapterLifecycle } from "./lifecycle.js";
import { microvacHermesAdapterRoutes } from "./routes.js";

const instanceAdmin = { type: "board", userId: "u1", source: "local_implicit", isInstanceAdmin: true, companyIds: [] };
const ordinaryUser = { type: "board", userId: "u2", source: "session", isInstanceAdmin: false, companyIds: ["c1"] };

function fakeLifecycle(overrides: Partial<HermesAdapterLifecycle> = {}): HermesAdapterLifecycle {
  return {
    enabled: true,
    setEnabled: vi.fn(async () => ({ changed: true })),
    describe: vi.fn(() => ({
      id: "hermes-adapter",
      name: "@paperclipai/hermes-paperclip-adapter",
      displayName: "Hermes adapter",
      description: "desc",
      version: "1.2.3",
      trustLevel: "internal",
      state: "running",
      enabled: true,
      changedAt: null,
      changedBy: null,
    })),
    ...overrides,
  } as unknown as HermesAdapterLifecycle;
}

function createApp(actor: unknown, deps: Parameters<typeof microvacHermesAdapterRoutes>[1]) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use("/api", microvacHermesAdapterRoutes({} as never, deps));
  app.use(errorHandler);
  return app;
}

describe("GET /api/microvac/plugins/hermes-adapter", () => {
  it("returns the plugin's settings with its affected agents, for an instance admin", async () => {
    const lifecycle = fakeLifecycle();
    const res = await request(
      createApp(instanceAdmin, {
        lifecycle: () => lifecycle,
        recordActivity: vi.fn(),
        affectedAgents: async () => [{ id: "a1", name: "Agent One", companyId: "c1", companyName: "Acme", adapterType: "hermes_local" }],
      }),
    ).get("/api/microvac/plugins/hermes-adapter");
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("hermes-adapter");
    expect(res.body.affectedAgents).toEqual([
      { id: "a1", name: "Agent One", companyId: "c1", companyName: "Acme", adapterType: "hermes_local" },
    ]);
  });

  it("refuses a non-instance-admin", async () => {
    const res = await request(
      createApp(ordinaryUser, { lifecycle: () => fakeLifecycle(), recordActivity: vi.fn(), affectedAgents: async () => [] }),
    ).get("/api/microvac/plugins/hermes-adapter");
    expect(res.status).toBe(403);
  });

  it("returns 503 when the kernel is not running", async () => {
    const res = await request(
      createApp(instanceAdmin, { lifecycle: () => null, recordActivity: vi.fn(), affectedAgents: async () => [] }),
    ).get("/api/microvac/plugins/hermes-adapter");
    expect(res.status).toBe(503);
  });
});

describe("PUT /api/microvac/plugins/hermes-adapter/enabled", () => {
  it("switches the plugin off, records the activity once, and returns the refreshed settings", async () => {
    const lifecycle = fakeLifecycle();
    const recordActivity = vi.fn(async () => {});
    const res = await request(
      createApp(instanceAdmin, {
        lifecycle: () => lifecycle,
        recordActivity,
        affectedAgents: async () => [],
      }),
    )
      .put("/api/microvac/plugins/hermes-adapter/enabled")
      .send({ enabled: false });
    expect(res.status).toBe(200);
    expect(lifecycle.setEnabled).toHaveBeenCalledWith(false, { type: "user", id: "u1" });
    expect(recordActivity).toHaveBeenCalledTimes(1);
    expect(recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ action: "microvac.plugin.disabled", pluginId: "hermes-adapter" }),
    );
  });

  it("records enabling with the enabled action", async () => {
    const lifecycle = fakeLifecycle();
    const recordActivity = vi.fn(async () => {});
    await request(
      createApp(instanceAdmin, { lifecycle: () => lifecycle, recordActivity, affectedAgents: async () => [] }),
    )
      .put("/api/microvac/plugins/hermes-adapter/enabled")
      .send({ enabled: true });
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "microvac.plugin.enabled" }));
  });

  it("rejects a body with an extra field", async () => {
    const res = await request(
      createApp(instanceAdmin, { lifecycle: () => fakeLifecycle(), recordActivity: vi.fn(), affectedAgents: async () => [] }),
    )
      .put("/api/microvac/plugins/hermes-adapter/enabled")
      .send({ enabled: false, extra: true });
    expect(res.status).toBe(400);
  });

  it("refuses a non-instance-admin", async () => {
    const res = await request(
      createApp(ordinaryUser, { lifecycle: () => fakeLifecycle(), recordActivity: vi.fn(), affectedAgents: async () => [] }),
    )
      .put("/api/microvac/plugins/hermes-adapter/enabled")
      .send({ enabled: false });
    expect(res.status).toBe(403);
  });
});
