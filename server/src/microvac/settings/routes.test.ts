import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { MicrovacBuiltInPlugin, MicrovacPluginSettings } from "@paperclipai/shared";
import { errorHandler } from "../../middleware/index.js";
import { PluginConfigInvalidError, PluginNotFoundError, type PluginSettings } from "./plugin-settings.js";
import { microvacPluginSettingsRoutes, type PluginSettingsActivity } from "./routes.js";

const greeter: MicrovacPluginSettings = {
  id: "greeter",
  name: "cordis:test/greeter",
  displayName: "Greeter",
  description: null,
  version: null,
  source: "builtin",
  trustLevel: "internal",
  integrity: null,
  lastError: null,
  disabled: false,
  restartRequired: false,
  state: "running",
  schema: { type: "object", fields: [{ key: "greeting", node: { type: "string" } }] },
  config: { greeting: "hi" },
  secretsSet: [],
};

const admin = { type: "board", userId: "admin", source: "session", isInstanceAdmin: true };
const member = { type: "board", userId: "member", source: "session", isInstanceAdmin: false };
const agent = { type: "agent", agentId: "a1", companyId: "c1" };

function createApp(actor: unknown, settings: Partial<PluginSettings> | null, builtIns: MicrovacBuiltInPlugin[] | null = []) {
  const recordActivity = vi.fn<(activity: PluginSettingsActivity) => Promise<void>>(async () => {});
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use("/api", microvacPluginSettingsRoutes({} as never, {
      settings: () => settings as PluginSettings | null,
      builtIns: () => (builtIns ? { list: () => builtIns } : null),
      recordActivity,
    }));
  app.use(errorHandler);
  return { app, recordActivity };
}

describe("microvac plugin settings routes", () => {
  it("lists the plugins for an instance admin", async () => {
    const { app } = createApp(admin, { list: () => [greeter] });
    const response = await request(app).get("/api/microvac/plugins");
    expect(response.status).toBe(200);
    expect(response.body).toEqual([greeter]);
  });

  it("refuses everyone but an instance admin", async () => {
    const update = vi.fn();
    for (const actor of [member, agent, { type: "none" }]) {
      const { app } = createApp(actor, { list: () => [greeter], update });
      expect((await request(app).get("/api/microvac/plugins")).status).toBeGreaterThanOrEqual(401);
      expect((await request(app).put("/api/microvac/plugins/greeter/config").send({ config: {} })).status).toBeGreaterThanOrEqual(401);
    }
    expect(update).not.toHaveBeenCalled();
  });

  it("writes a config and records who changed which keys, never the values", async () => {
    const update = vi.fn(async () => ({ ...greeter, config: { greeting: "bonjour" } }));
    const { app, recordActivity } = createApp(admin, { list: () => [greeter], update });
    const response = await request(app).put("/api/microvac/plugins/greeter/config").send({ config: { greeting: "bonjour" } });
    expect(response.status).toBe(200);
    expect(response.body.config).toEqual({ greeting: "bonjour" });
    expect(update).toHaveBeenCalledWith("greeter", { greeting: "bonjour" });
    expect(recordActivity).toHaveBeenCalledTimes(1);
    const [activity] = recordActivity.mock.calls[0];
    expect(activity).toMatchObject({ pluginId: "greeter", pluginName: "cordis:test/greeter", changedKeys: ["greeting"] });
    expect(JSON.stringify(activity)).not.toContain("bonjour");
  });

  it("answers 422 with the schema issues for an invalid config, 404 for an unknown plugin, 400 for a malformed body", async () => {
    const invalid = createApp(admin, {
      list: () => [greeter],
      update: async () => {
        throw new PluginConfigInvalidError("greeter", ["$.tone expected \"dry\" | \"warm\""]);
      },
    });
    const rejected = await request(invalid.app).put("/api/microvac/plugins/greeter/config").send({ config: { tone: "loud" } });
    expect(rejected.status).toBe(422);
    expect(JSON.stringify(rejected.body)).toContain("$.tone");
    expect(invalid.recordActivity).not.toHaveBeenCalled();

    const missing = createApp(admin, {
      list: () => [],
      update: async () => {
        throw new PluginNotFoundError("nope");
      },
    });
    expect((await request(missing.app).put("/api/microvac/plugins/nope/config").send({ config: {} })).status).toBe(404);

    const malformed = createApp(admin, { list: () => [greeter], update: vi.fn() });
    expect((await request(malformed.app).put("/api/microvac/plugins/greeter/config").send({ config: [1] })).status).toBe(400);
  });

  it("refuses writes while the operator hides the page, and keeps reads open", async () => {
    const update = vi.fn();
    const { app } = createApp(admin, { list: () => [greeter], update });
    process.env.PAPERCLIP_HIDDEN_SETTINGS = "instance.cordis-plugins";
    try {
      expect((await request(app).get("/api/microvac/plugins")).status).toBe(200);
      const response = await request(app).put("/api/microvac/plugins/greeter/config").send({ config: {} });
      expect(response.status).toBe(403);
    } finally {
      delete process.env.PAPERCLIP_HIDDEN_SETTINGS;
    }
    expect(update).not.toHaveBeenCalled();
  });

  it("answers 503 while no kernel runs", async () => {
    const { app } = createApp(admin, null, null);
    expect((await request(app).get("/api/microvac/plugins")).status).toBe(503);
    expect((await request(app).get("/api/microvac/plugins/builtins")).status).toBe(503);
  });

  it("lists the built-in plugins for an instance admin only", async () => {
    const paperclip: MicrovacBuiltInPlugin = {
      id: "paperclip-server",
      name: "@paperclipai/server",
      displayName: "Paperclip server",
      description: "The upstream control plane.",
      version: "0.3.1",
      state: "running",
      trustLevel: "internal",
    };
    const { app } = createApp(admin, { list: () => [] }, [paperclip]);
    const response = await request(app).get("/api/microvac/plugins/builtins");
    expect(response.status).toBe(200);
    expect(response.body).toEqual([paperclip]);
    const refused = createApp(member, { list: () => [] }, [paperclip]);
    expect((await request(refused.app).get("/api/microvac/plugins/builtins")).status).toBeGreaterThanOrEqual(401);
  });
});
