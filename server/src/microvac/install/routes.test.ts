import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { MicrovacPluginSettings } from "@paperclipai/shared";
import { errorHandler } from "../../middleware/index.js";
import type { PluginSettings } from "../settings/plugin-settings.js";
import type { MicrovacPluginActivity } from "../settings/routes.js";
import { PluginInstallError, type PluginPackageInfo } from "./installer.js";
import { microvacPluginInstallRoutes, pluginInstallPolicyFromEnv, type PluginInstallPolicy } from "./routes.js";

const admin = { type: "board", userId: "admin", source: "session", isInstanceAdmin: true };
const member = { type: "board", userId: "member", source: "session", isInstanceAdmin: false };

const info: PluginPackageInfo = {
  name: "@acme/cordis-ci", version: "1.2.3", description: "CI block reason", integrity: "sha512-reviewed", installScripts: ["postinstall"],
};
const added: MicrovacPluginSettings = {
  id: "abc123", name: "@acme/cordis-ci", displayName: "Cordis ci", description: null, version: "1.2.3", source: "npm",
  trustLevel: "custom", integrity: "sha512-reviewed", lastError: null, disabled: false,
  state: "running", schema: null, config: {}, secretsSet: [],
};

function createApp(
  actor: unknown,
  options: { policy?: Partial<PluginInstallPolicy>; listed?: string[]; install?: () => Promise<PluginPackageInfo> } = {},
) {
  const recordActivity = vi.fn<(activity: MicrovacPluginActivity) => Promise<void>>(async () => {});
  const add = vi.fn(async () => added);
  const install = vi.fn(options.install ?? (async () => info));
  const inspect = vi.fn(async () => info);
  const installerDirs: string[] = [];
  const settings = { filename: "/data/instance/microvac.yml", list: () => (options.listed ?? []).map((name) => ({ ...added, name })), add };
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
        return { inspect, install };
      },
      recordActivity,
    }),
  );
  app.use(errorHandler);
  return { app, recordActivity, add, install, installerDirs };
}

const spec = { name: "@acme/cordis-ci", version: "1.2.3" };

describe("microvac plugin install routes", () => {
  it("previews the exact version, its integrity and the skipped install scripts", async () => {
    const { app, installerDirs } = createApp(admin);
    const response = await request(app).post("/api/microvac/plugins/install/preview").send(spec);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ...info, installScriptsBlocked: true, alreadyListed: false });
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
