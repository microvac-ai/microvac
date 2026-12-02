import path from "node:path";
import { Router, type Request } from "express";
import { z } from "zod";
import type { MicrovacPluginInstallPreview, MicrovacPluginSettings } from "@paperclipai/shared";
import { badRequest, conflict, forbidden, HttpError, notFound, unprocessable } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { getHiddenSettings } from "../../services/settings-visibility.js";
import { activePluginSettings, type PluginSettings } from "../settings/plugin-settings.js";
import type { MicrovacPluginActivity } from "../settings/routes.js";
import { PluginInstaller, PluginInstallError } from "./installer.js";

/**
 * Installs a Cordis plugin from the settings screen (ADR 0003). Instance
 * admins only, in two calls: `preview` shows the exact version and its
 * integrity; `install` installs that version only if the registry still
 * serves the reviewed integrity, then adds the entry to `microvac.yml`.
 * `PAPERCLIP_CORDIS_UI_INSTALL=false` turns the feature off; npm install
 * scripts run only with `PAPERCLIP_CORDIS_INSTALL_SCRIPTS=true`.
 */

export interface PluginInstallPolicy {
  enabled: boolean;
  allowInstallScripts: boolean;
}

export function pluginInstallPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): PluginInstallPolicy {
  return {
    enabled: env.PAPERCLIP_CORDIS_UI_INSTALL?.trim().toLowerCase() !== "false",
    allowInstallScripts: env.PAPERCLIP_CORDIS_INSTALL_SCRIPTS?.trim().toLowerCase() === "true",
  };
}

export interface PluginInstallRouteDeps {
  settings: () => PluginSettings | null;
  policy: () => PluginInstallPolicy;
  installer: (dir: string, policy: PluginInstallPolicy) => Pick<PluginInstaller, "inspect" | "install">;
  recordActivity: (activity: MicrovacPluginActivity) => Promise<void>;
}

const specSchema = z.object({ name: z.string().min(1).max(214), version: z.string().min(1).max(64) }).strict();
const installSchema = specSchema.extend({ integrity: z.string().min(1).max(256) }).strict();

function toHttpError(error: unknown): unknown {
  if (!(error instanceof PluginInstallError)) return error;
  switch (error.code) {
    case "invalid_spec":
      return badRequest(error.message);
    case "not_found":
      return notFound(error.message);
    case "integrity_mismatch":
      return conflict(error.message);
    default:
      return unprocessable(error.message);
  }
}

export function microvacPluginInstallRoutes(deps: Pick<PluginInstallRouteDeps, "recordActivity"> & Partial<PluginInstallRouteDeps>) {
  const settingsOf = deps.settings ?? activePluginSettings;
  const policyOf = deps.policy ?? (() => pluginInstallPolicyFromEnv());
  const installerFor: PluginInstallRouteDeps["installer"] =
    deps.installer ?? ((dir, policy) => new PluginInstaller({ dir, allowInstallScripts: policy.allowInstallScripts }));
  const recordActivity = deps.recordActivity;
  const router = Router();

  const allowed = (req: Request) => {
    assertInstanceAdmin(req);
    const policy = policyOf();
    if (!policy.enabled) {
      throw forbidden("Installing Cordis plugins from the UI is turned off on this instance", { code: "plugin_ui_install_disabled" });
    }
    if (getHiddenSettings().has("instance.cordis-plugins")) {
      throw forbidden("Cordis plugin settings are managed by the hosting operator on this instance", { code: "settings_operator_managed" });
    }
    const settings = settingsOf();
    if (!settings) throw new HttpError(503, "The Microvac kernel is not running");
    return { policy, settings, installer: installerFor(path.dirname(settings.filename), policy) };
  };

  router.get("/microvac/plugins/install/policy", (req, res) => {
    assertInstanceAdmin(req);
    const policy = policyOf();
    res.json({ enabled: policy.enabled && !getHiddenSettings().has("instance.cordis-plugins"), allowInstallScripts: policy.allowInstallScripts });
  });

  router.post("/microvac/plugins/install/preview", validate(specSchema), async (req, res) => {
    const { policy, settings, installer } = allowed(req);
    const { name, version } = req.body as z.infer<typeof specSchema>;
    try {
      const info = await installer.inspect(name, version);
      res.json({
        ...info,
        installScriptsBlocked: info.installScripts.length > 0 && !policy.allowInstallScripts,
        alreadyListed: settings.list().some((plugin) => plugin.name === name),
      } satisfies MicrovacPluginInstallPreview);
    } catch (error) {
      throw toHttpError(error);
    }
  });

  router.post("/microvac/plugins/install", validate(installSchema), async (req, res) => {
    const { settings, installer } = allowed(req);
    const { name, version, integrity } = req.body as z.infer<typeof installSchema>;
    if (settings.list().some((plugin) => plugin.name === name)) {
      throw conflict(`${name} is already listed in microvac.yml; change its version in the file`);
    }
    let added: MicrovacPluginSettings;
    try {
      await installer.install(name, version, integrity);
      added = await settings.add(name);
    } catch (error) {
      throw toHttpError(error);
    }
    await recordActivity({
      actor: getActorInfo(req),
      action: "microvac.plugin.installed",
      pluginId: added.id,
      pluginName: name,
      details: { version, integrity },
    });
    res.status(201).json(added);
  });

  return router;
}
