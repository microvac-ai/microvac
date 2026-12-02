import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MICROVAC_MARKETPLACE_SOURCES,
  type MicrovacMarketplaceSearch,
  type MicrovacMarketplaceSource,
  type MicrovacPluginSettings,
} from "@paperclipai/shared";
import { errorHandler } from "../../middleware/index.js";
import type { PluginSettings } from "../settings/plugin-settings.js";
import type { MicrovacPluginActivity } from "../settings/routes.js";
import type { MarketplaceCatalog } from "./catalog.js";
import type { CompatibilityResult, MarketplaceCompatibility } from "./compatibility.js";
import { microvacMarketplaceRoutes } from "./routes.js";
import { MARKETPLACE_ENTRY_NAME } from "./sources.js";

const admin = { type: "board", userId: "admin", source: "session", isInstanceAdmin: true };
const member = { type: "board", userId: "member", source: "session", isInstanceAdmin: false };

function plugin(id: string, name: string, extra: Partial<MicrovacPluginSettings> = {}): MicrovacPluginSettings {
  return {
    id, name, displayName: name, description: null, version: null, source: "builtin", trustLevel: "internal", integrity: null,
    lastError: null, disabled: false, restartRequired: false, state: "running", schema: null, config: {}, secretsSet: [], ...extra,
  };
}

function createApp(
  actor: object,
  entries: MicrovacPluginSettings[] = [],
  configs: Record<string, Record<string, unknown>> = {},
  verdicts: MarketplaceCompatibility | null = null,
) {
  const list = [...entries];
  const settings = {
    list: () => list,
    runtimeConfig: (id: string) => configs[id] ?? {},
    add: vi.fn(async (name: string) => {
      const added = plugin("mkt", name);
      list.push(added);
      return added;
    }),
    update: vi.fn(async (id: string, config: Record<string, unknown>) => {
      configs[id] = config;
      return list.find((entry) => entry.id === id)!;
    }),
  };
  const catalog = {
    search: vi.fn(async (..._args: Parameters<MarketplaceCatalog["search"]>): Promise<MicrovacMarketplaceSearch> => ({ listings: [], errors: [], hiddenIncompatible: 0 })),
    latestVersion: vi.fn(async (name: string) => ({ "@acme/ci": "2.0.0", "@acme/same": "1.0.0" })[name] ?? null),
  };
  const recordActivity = vi.fn<(activity: MicrovacPluginActivity) => Promise<void>>(async () => {});
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use("/api", microvacMarketplaceRoutes({ settings: () => settings as unknown as PluginSettings, catalog, compatibility: () => verdicts, recordActivity }));
  app.use(errorHandler);
  return { app, settings, catalog, recordActivity, configs };
}

const custom: MicrovacMarketplaceSource = {
  id: "acme-index", kind: "index", label: "Acme index", keyword: "", url: "https://plugins.acme.dev/index.json",
  ecosystem: "custom", packageKind: "microvac", enabled: true,
};

afterEach(() => {
  delete process.env.PAPERCLIP_HIDDEN_SETTINGS;
});

describe("marketplace routes", () => {
  it("serves the default sources while microvac.yml has no marketplace entry", async () => {
    const { app } = createApp(admin);
    expect((await request(app).get("/api/microvac/marketplace/sources")).body).toEqual(DEFAULT_MICROVAC_MARKETPLACE_SOURCES);
  });

  it("saves the sources into a new marketplace entry and logs it", async () => {
    const { app, settings, configs, recordActivity } = createApp(admin);
    const sources = [...DEFAULT_MICROVAC_MARKETPLACE_SOURCES.map((source) => ({ ...source, enabled: source.id !== "dsh-index" })), custom];
    const response = await request(app).put("/api/microvac/marketplace/sources").send({ sources });
    expect(response.status).toBe(200);
    expect(settings.add).toHaveBeenCalledWith(MARKETPLACE_ENTRY_NAME);
    expect(configs.mkt).toEqual({ sources });
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "microvac.plugin.config_updated", pluginName: MARKETPLACE_ENTRY_NAME }));
    expect((await request(app).get("/api/microvac/marketplace/sources")).body).toEqual(sources);
  });

  it("updates the existing entry rather than adding another", async () => {
    const { app, settings, configs } = createApp(admin, [plugin("m1", MARKETPLACE_ENTRY_NAME)], { m1: { sources: [] } });
    expect((await request(app).get("/api/microvac/marketplace/sources")).body).toEqual([]);
    await request(app).put("/api/microvac/marketplace/sources").send({ sources: [custom] });
    expect(settings.add).not.toHaveBeenCalled();
    expect(configs.m1).toEqual({ sources: [custom] });
  });

  it("falls back to the defaults when a hand-edited list is invalid", async () => {
    const { app } = createApp(admin, [plugin("m1", MARKETPLACE_ENTRY_NAME)], { m1: { sources: [{ id: "x", kind: "ftp" }] } });
    expect((await request(app).get("/api/microvac/marketplace/sources")).body).toEqual(DEFAULT_MICROVAC_MARKETPLACE_SOURCES);
  });

  it("refuses an index that is not https, a bad keyword and duplicate ids", async () => {
    const { app, settings } = createApp(admin);
    for (const sources of [
      [{ ...custom, url: "http://plugins.acme.dev/index.json" }],
      [{ ...custom, url: "file:///etc/passwd" }],
      [{ ...custom, kind: "npm-keyword", keyword: "Bad Keyword" }],
      [custom, custom],
    ]) {
      expect((await request(app).put("/api/microvac/marketplace/sources").send({ sources })).status).toBe(400);
    }
    expect(settings.add).not.toHaveBeenCalled();
  });

  it("searches the saved sources with the query", async () => {
    const { app, catalog } = createApp(admin);
    await request(app).get("/api/microvac/marketplace").query({ q: "jira" });
    expect(catalog.search).toHaveBeenCalledWith(DEFAULT_MICROVAC_MARKETPLACE_SOURCES, "jira", { compatibility: undefined, includeIncompatible: false });
  });

  it("asks the crawl for a pass, judges DSH listings with its verdicts, and shows the incompatible ones on request", async () => {
    const verdicts = {
      get: vi.fn((): CompatibilityResult => ({ compatibility: "incompatible", missing: ["@deepseek-ai/dsh-llm"] })),
      refresh: vi.fn(),
    };
    const { app, catalog } = createApp(admin, [], {}, verdicts);
    await request(app).get("/api/microvac/marketplace").query({ q: "pet", incompatible: "true" });
    const options = catalog.search.mock.calls[0]![2]!;
    expect(options.includeIncompatible).toBe(true);
    expect(options.compatibility!("dsh-pet", "0.4.9")).toEqual({ compatibility: "incompatible", missing: ["@deepseek-ai/dsh-llm"] });
    expect(verdicts.get).toHaveBeenCalledWith("dsh-pet", "0.4.9");
    expect(verdicts.refresh).toHaveBeenCalledTimes(1);
    expect((await request(app).get("/api/microvac/marketplace").query({ incompatible: "yes" })).status).toBe(400);
  });

  it("reports newer versions of npm-installed plugins only", async () => {
    const { app, catalog } = createApp(admin, [
      plugin("ci", "@acme/ci", { source: "npm", version: "1.0.0" }),
      plugin("same", "@acme/same", { source: "npm", version: "1.0.0" }),
      plugin("bundled", "@microvac/plugin-issue-defaults", { source: "bundled", version: "0.1.0" }),
    ]);
    expect((await request(app).get("/api/microvac/marketplace/updates")).body).toEqual({ ci: "2.0.0" });
    expect(catalog.latestVersion).toHaveBeenCalledTimes(2);
  });

  it("is for instance admins only, and closed when the operator manages the page", async () => {
    const { app } = createApp(member);
    for (const path of ["/api/microvac/marketplace", "/api/microvac/marketplace/sources", "/api/microvac/marketplace/updates"]) {
      expect((await request(app).get(path)).status).toBe(403);
    }
    process.env.PAPERCLIP_HIDDEN_SETTINGS = "instance.cordis-plugins";
    const managed = createApp(admin);
    const response = await request(managed.app).put("/api/microvac/marketplace/sources").send({ sources: [custom] });
    expect(response.status).toBe(403);
    expect(response.body.details).toEqual({ code: "settings_operator_managed" });
  });
});
