import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { MicrovacAvailableBundledPlugin, MicrovacPluginSettings } from "@paperclipai/shared";
import { errorHandler } from "../../middleware/index.js";
import { PluginNotFoundError, type PluginSettings } from "../settings/plugin-settings.js";
import type { MicrovacPluginActivity } from "../settings/routes.js";
import { PluginInstallError, type PluginPackageInfo } from "./installer.js";
import { PluginStartError, type PluginProbe } from "./probe.js";
import type { FetchLike } from "./provenance.js";
import { microvacPluginInstallRoutes, pluginInstallPolicyFromEnv, type PluginInstallPolicy } from "./routes.js";

const admin = { type: "board", userId: "admin", source: "session", isInstanceAdmin: true };
const member = { type: "board", userId: "member", source: "session", isInstanceAdmin: false };

const info: PluginPackageInfo = {
  name: "@acme/cordis-ci", version: "1.2.3", description: "CI block reason", integrity: "sha512-reviewed", installScripts: ["postinstall"], ecosystem: "custom", attestationsUrl: null,
};
const added: MicrovacPluginSettings = {
  id: "abc123", name: "@acme/cordis-ci", displayName: "Cordis ci", description: null, version: "1.2.3", source: "npm",
  trustLevel: "custom", integrity: "sha512-reviewed", lastError: null, disabled: false, restartRequired: false,
  state: "running", schema: null, config: {}, secretsSet: [],
};

function createApp(
  actor: unknown,
  options: {
    policy?: Partial<PluginInstallPolicy>;
    listed?: string[];
    install?: () => Promise<PluginPackageInfo>;
    probe?: PluginProbe;
    installed?: Record<string, string>;
    inspect?: () => Promise<typeof info>;
    fetch?: FetchLike;
    availableBundled?: MicrovacAvailableBundledPlugin[];
  } = {},
) {
  const recordActivity = vi.fn<(activity: MicrovacPluginActivity) => Promise<void>>(async () => {});
  const add = vi.fn(async () => added);
  const install = vi.fn(options.install ?? (async () => info));
  const inspect = vi.fn(options.inspect ?? (async () => info));
  const installerDirs: string[] = [];
  const installed: Record<string, string> = options.installed ?? { "@acme/cordis-ci": "1.2.3" };
  const restore = vi.fn(async (name: string, version: string) => {
    installed[name] = version;
  });
  const uninstall = vi.fn(async (name: string) => {
    delete installed[name];
  });
  const installedVersion = vi.fn(async (name: string) => installed[name] ?? null);
  const probe = vi.fn(options.probe ?? (async () => {}));
  const entries = new Map((options.listed ?? []).map((name, index) => [index === 0 ? added.id : `${added.id}-${index}`, { ...added, name }]));
  const settings = {
    filename: "/data/instance/microvac.yml",
    list: () => [...entries.entries()].map(([id, plugin]) => ({ ...plugin, id })),
    add,
    get: (id: string) => {
      const plugin = entries.get(id);
      if (!plugin) throw new PluginNotFoundError(id);
      return { ...plugin, id };
    },
    setDisabled: vi.fn(async (id: string, disabled: boolean) => ({ ...settings.get(id), disabled })),
    remove: vi.fn(async (id: string) => {
      const plugin = settings.get(id);
      entries.delete(id);
      return plugin;
    }),
    runtimeConfig: () => ({ token: "secret" }),
    markRestartRequired: vi.fn((id: string) => {
      entries.set(id, { ...settings.get(id), restartRequired: true });
    }),
    listAvailableBundled: vi.fn((): MicrovacAvailableBundledPlugin[] => options.availableBundled ?? []),
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use(
    "/api",
    microvacPluginInstallRoutes({
      settings: () => settings as unknown as PluginSettings,
      policy: () => ({ enabled: true, allowInstallScripts: false, ...options.policy }),
      installer: (dir) => {
        installerDirs.push(dir);
        return { inspect, install, restore, uninstall, installedVersion };
      },
      probe: () => probe,
      fetch: options.fetch ?? (async () => ({ ok: false, status: 404, json: async () => ({}) })),
      recordActivity,
    }),
  );
  app.use(errorHandler);
  return { app, recordActivity, add, install, installerDirs, settings, restore, uninstall, probe, installed };
}

const spec = { name: "@acme/cordis-ci", version: "1.2.3" };

describe("microvac plugin install routes", () => {
  it("states the trust level: community from keywords, official Microvac only with microvac-ai provenance", async () => {
    const community = createApp(admin, { inspect: async () => ({ ...info, ecosystem: "microvac" as const }) });
    expect((await request(community.app).post("/api/microvac/plugins/install/preview").send(spec)).body.trustLevel).toBe("community-microvac");

    const integrity = `sha512-${Buffer.from("tgz").toString("base64")}`;
    const statement = {
      subject: [{ name: "pkg:npm/@microvac/plugin-ci@1.2.3", digest: { sha512: Buffer.from("tgz").toString("hex") } }],
      predicate: { buildDefinition: { externalParameters: { workflow: { repository: "https://github.com/microvac-ai/plugins" } } } },
    };
    const official = createApp(admin, {
      inspect: async () => ({ ...info, name: "@microvac/plugin-ci", integrity, attestationsUrl: "https://registry.npmjs.org/-/npm/v1/attestations/x" }),
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          attestations: [{ predicateType: "https://slsa.dev/provenance/v1", bundle: { dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") } } }],
        }),
      }),
    });
    const response = await request(official.app).post("/api/microvac/plugins/install/preview").send({ name: "@microvac/plugin-ci", version: "1.2.3" });
    expect(response.body.trustLevel).toBe("official-microvac");
  });

  it("previews the exact version, its integrity and the skipped install scripts", async () => {
    const { app, installerDirs } = createApp(admin);
    const response = await request(app).post("/api/microvac/plugins/install/preview").send(spec);
    expect(response.status).toBe(200);
    const { ecosystem: _ecosystem, attestationsUrl: _attestationsUrl, ...shown } = info;
    expect(response.body).toEqual({ ...shown, installScriptsBlocked: true, alreadyListed: false, trustLevel: "custom" });
    expect(installerDirs).toEqual(["/data/instance"]);
  });

  it("installs the reviewed version, adds it to microvac.yml and records it", async () => {
    const { app, add, install, recordActivity } = createApp(admin);
    const response = await request(app).post("/api/microvac/plugins/install").send({ ...spec, integrity: info.integrity });
    expect(response.status).toBe(201);
    expect(response.body).toEqual(added);
    expect(install).toHaveBeenCalledWith("@acme/cordis-ci", "1.2.3", "sha512-reviewed");
    expect(add).toHaveBeenCalledWith("@acme/cordis-ci");
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "microvac.plugin.installed", pluginId: "abc123", pluginName: "@acme/cordis-ci", details: { version: "1.2.3", integrity: "sha512-reviewed" },
    }));
  });

  it("refuses non admins, a disabled feature and an operator-managed page", async () => {
    expect((await request(createApp(member).app).post("/api/microvac/plugins/install/preview").send(spec)).status).toBe(403);
    const disabled = await request(createApp(admin, { policy: { enabled: false } }).app).post("/api/microvac/plugins/install").send({ ...spec, integrity: "x" });
    expect(disabled.status).toBe(403);
    expect(disabled.body.details).toEqual({ code: "plugin_ui_install_disabled" });
  });

  it("refuses a package microvac.yml already lists", async () => {
    const { app, install } = createApp(admin, { listed: ["@acme/cordis-ci"] });
    expect((await request(app).post("/api/microvac/plugins/install").send({ ...spec, integrity: "x" })).status).toBe(409);
    expect(install).not.toHaveBeenCalled();
  });

  it("maps installer errors to HTTP statuses and records nothing", async () => {
    const cases: [PluginInstallError["code"], number][] = [["invalid_spec", 400], ["not_found", 404], ["integrity_mismatch", 409], ["install_failed", 422]];
    for (const [code, status] of cases) {
      const { app, add, recordActivity } = createApp(admin, { install: async () => { throw new PluginInstallError(code, code); } });
      expect((await request(app).post("/api/microvac/plugins/install").send({ ...spec, integrity: "x" })).status).toBe(status);
      expect(add).not.toHaveBeenCalled();
      expect(recordActivity).not.toHaveBeenCalled();
    }
  });

  it("rejects unknown body fields", async () => {
    const { app } = createApp(admin);
    expect((await request(app).post("/api/microvac/plugins/install/preview").send({ ...spec, registry: "https://evil" })).status).toBe(400);
  });

  it("reads the policy from the environment: on by default, install scripts off by default", () => {
    expect(pluginInstallPolicyFromEnv({})).toEqual({ enabled: true, allowInstallScripts: false });
    expect(pluginInstallPolicyFromEnv({ PAPERCLIP_CORDIS_UI_INSTALL: "false", PAPERCLIP_CORDIS_INSTALL_SCRIPTS: "true" })).toEqual({ enabled: false, allowInstallScripts: true });
  });
});

describe("microvac bundled plugin routes", () => {
  it("lists packages the server ships that microvac.yml does not list yet", async () => {
    const available: MicrovacAvailableBundledPlugin[] = [
      { name: "@microvac/plugin-wayfinder", displayName: "Wayfinder", description: "Guided initiatives", version: "0.2.0-rc.7" },
    ];
    const { app } = createApp(admin, { availableBundled: available });
    const response = await request(app).get("/api/microvac/plugins/bundled-available");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(available);
  });

  it("reads the list even on an operator-managed page, but refuses non admins", async () => {
    const previous = process.env.PAPERCLIP_HIDDEN_SETTINGS;
    process.env.PAPERCLIP_HIDDEN_SETTINGS = "instance.cordis-plugins";
    try {
      expect((await request(createApp(admin).app).get("/api/microvac/plugins/bundled-available")).status).toBe(200);
    } finally {
      if (previous === undefined) delete process.env.PAPERCLIP_HIDDEN_SETTINGS;
      else process.env.PAPERCLIP_HIDDEN_SETTINGS = previous;
    }
    expect((await request(createApp(member).app).get("/api/microvac/plugins/bundled-available")).status).toBe(403);
  });

  it("enables a bundled package: adds the entry to microvac.yml and records it, without an npm install", async () => {
    const { app, add, install, recordActivity } = createApp(admin);
    const response = await request(app).post("/api/microvac/plugins/bundled/enable").send({ name: "@microvac/plugin-wayfinder" });
    expect(response.status).toBe(201);
    expect(response.body).toEqual(added);
    expect(add).toHaveBeenCalledWith("@microvac/plugin-wayfinder");
    expect(install).not.toHaveBeenCalled();
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "microvac.plugin.enabled", pluginId: "abc123", pluginName: "@microvac/plugin-wayfinder", details: { bundled: true },
    }));
  });

  it("refuses a name the server does not ship, and a package microvac.yml already lists", async () => {
    const { app, add } = createApp(admin, { listed: ["@microvac/plugin-wayfinder"] });
    const unknown = await request(app).post("/api/microvac/plugins/bundled/enable").send({ name: "@acme/not-bundled" });
    expect(unknown.status).toBe(400);
    const already = await request(app).post("/api/microvac/plugins/bundled/enable").send({ name: "@microvac/plugin-wayfinder" });
    expect(already.status).toBe(409);
    expect(add).not.toHaveBeenCalled();
  });

  it("refuses non admins", async () => {
    const response = await request(createApp(member).app).post("/api/microvac/plugins/bundled/enable").send({ name: "@microvac/plugin-wayfinder" });
    expect(response.status).toBe(403);
  });
});

describe("microvac plugin lifecycle routes", () => {
  const listed = ["@acme/cordis-ci"];

  it("disables and enables an entry, and records each change", async () => {
    const { app, settings, recordActivity } = createApp(admin, { listed });
    const off = await request(app).put("/api/microvac/plugins/abc123/disabled").send({ disabled: true });
    expect(off.status).toBe(200);
    expect(off.body.disabled).toBe(true);
    expect(settings.setDisabled).toHaveBeenCalledWith("abc123", true);
    await request(app).put("/api/microvac/plugins/abc123/disabled").send({ disabled: false }).expect(200);
    expect(recordActivity.mock.calls.map(([activity]) => activity.action)).toEqual(["microvac.plugin.disabled", "microvac.plugin.enabled"]);
  });

  it("disables and removes even when UI installs are off, but not on an operator-managed page or for non admins", async () => {
    const { app } = createApp(admin, { listed, policy: { enabled: false } });
    await request(app).put("/api/microvac/plugins/abc123/disabled").send({ disabled: true }).expect(200);
    await request(app).delete("/api/microvac/plugins/abc123").expect(200);
    await request(createApp(member, { listed }).app).delete("/api/microvac/plugins/abc123").expect(403);
    const previous = process.env.PAPERCLIP_HIDDEN_SETTINGS;
    process.env.PAPERCLIP_HIDDEN_SETTINGS = "instance.cordis-plugins";
    try {
      const managed = await request(createApp(admin, { listed }).app).put("/api/microvac/plugins/abc123/disabled").send({ disabled: true });
      expect(managed.status).toBe(403);
      expect(managed.body.details).toEqual({ code: "settings_operator_managed" });
    } finally {
      if (previous === undefined) delete process.env.PAPERCLIP_HIDDEN_SETTINGS;
      else process.env.PAPERCLIP_HIDDEN_SETTINGS = previous;
    }
  });

  it("removes the entry and its npm package, and records it", async () => {
    const { app, uninstall, recordActivity } = createApp(admin, { listed });
    const response = await request(app).delete("/api/microvac/plugins/abc123");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ plugin: { ...added, name: "@acme/cordis-ci" }, packageRemoved: true });
    expect(uninstall).toHaveBeenCalledWith("@acme/cordis-ci");
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "microvac.plugin.removed", details: { packageRemoved: true } }));
  });

  it("answers 404 for an unknown entry", async () => {
    const { app } = createApp(admin, { listed });
    await request(app).delete("/api/microvac/plugins/nope").expect(404);
    await request(app).put("/api/microvac/plugins/nope/disabled").send({ disabled: true }).expect(404);
    await request(app).put("/api/microvac/plugins/nope/version").send({ version: "2.0.0", integrity: "x" }).expect(404);
  });

  it("changes the version after checking the reviewed integrity and that it starts, then flags the restart", async () => {
    const { app, install, probe, recordActivity } = createApp(admin, { listed });
    const response = await request(app).put("/api/microvac/plugins/abc123/version").send({ version: "2.0.0", integrity: "sha512-new" });
    expect(response.status).toBe(200);
    expect(response.body.restartRequired).toBe(true);
    expect(install).toHaveBeenCalledWith("@acme/cordis-ci", "2.0.0", "sha512-new");
    expect(probe).toHaveBeenCalledWith("@acme/cordis-ci", { token: "secret" });
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "microvac.plugin.version_changed", details: { from: "1.2.3", to: "2.0.0", integrity: "sha512-new" },
    }));
  });

  it("goes back to the previous version when the new one does not start, and says why", async () => {
    const { app, restore, recordActivity, installed } = createApp(admin, {
      listed,
      probe: async () => {
        throw new PluginStartError("@acme/cordis-ci does not start: Error: boom");
      },
    });
    const response = await request(app).put("/api/microvac/plugins/abc123/version").send({ version: "2.0.0", integrity: "sha512-new" });
    expect(response.status).toBe(422);
    expect(response.body.error).toContain("back on 1.2.3");
    expect(response.body.error).toContain("Error: boom");
    expect(response.body.details).toEqual({ code: "plugin_version_rolled_back" });
    expect(restore).toHaveBeenCalledWith("@acme/cordis-ci", "1.2.3");
    expect(installed["@acme/cordis-ci"]).toBe("1.2.3");
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "microvac.plugin.version_rolled_back", details: { version: "2.0.0" } }));
  });

  it("refuses a version change when UI installs are off, or for a package Microvac ships", async () => {
    const off = await request(createApp(admin, { listed, policy: { enabled: false } }).app)
      .put("/api/microvac/plugins/abc123/version").send({ version: "2.0.0", integrity: "x" });
    expect(off.status).toBe(403);
    const shipped = await request(createApp(admin, { listed, installed: {} }).app)
      .put("/api/microvac/plugins/abc123/version").send({ version: "2.0.0", integrity: "x" });
    expect(shipped.status).toBe(409);
    expect(shipped.body.details).toEqual({ code: "plugin_not_installed" });
  });
});
