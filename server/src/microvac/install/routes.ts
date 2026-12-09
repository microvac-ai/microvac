import path from "node:path";
import { Router, type Request } from "express";
import { z } from "zod";
import {
  classifyTrust,
  type MicrovacAvailableBundledPlugin,
  type MicrovacPluginInstallPreview,
  type MicrovacPluginSettings,
} from "@paperclipai/shared";
import { badRequest, conflict, forbidden, HttpError, notFound, unprocessable } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { getHiddenSettings } from "../../services/settings-visibility.js";
import { BUNDLED_PLUGINS } from "../kernel/bundled-plugins.js";
import { activePluginSettings, PluginNotFoundError, type PluginSettings } from "../settings/plugin-settings.js";
import type { MicrovacPluginActivity } from "../settings/routes.js";
import { PluginInstaller, PluginInstallError } from "./installer.js";
import { changePluginVersion, PluginLifecycleError, removePlugin } from "./lifecycle.js";
import { nodePluginProbe, type PluginProbe } from "./probe.js";
import { hasMicrovacProvenance, type FetchLike } from "./provenance.js";
import { configActor } from "../config/hooks.js";
import type { ConfigJournal } from "../config/journal.js";
import { journalPluginWrite } from "../config/service.js";

/**
 * Installs a Cordis plugin from the settings screen (ADR 0003). Instance
 * admins only, in two calls: `preview` shows the exact version and its
 * integrity; `install` installs that version only if the registry still
 * serves the reviewed integrity, then adds the entry to `microvac.yml`.
 * `PAPERCLIP_CORDIS_UI_INSTALL=false` turns the feature off; npm install
 * scripts run only with `PAPERCLIP_CORDIS_INSTALL_SCRIPTS=true`.
 *
 * The same router runs the lifecycle of an entry: disable/enable, remove
 * (entry and npm package) and change version (an install, so under the same
 * policy, with a return to the previous version if the new one does not start).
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
  installer: (dir: string, policy: PluginInstallPolicy) => Pick<PluginInstaller, "inspect" | "install" | "restore" | "uninstall" | "installedVersion">;
  probe: (dir: string) => PluginProbe;
  /** Reads provenance attestations from the registry. */
  fetch: FetchLike;
  recordActivity: (activity: MicrovacPluginActivity) => Promise<void>;
  /** Configuration journal (ADR 0013): disabling and enabling land in it. */
  journal?: () => ConfigJournal | null;
}

const specSchema = z.object({ name: z.string().min(1).max(214), version: z.string().min(1).max(64) }).strict();
const installSchema = specSchema.extend({ integrity: z.string().min(1).max(256) }).strict();
const disabledSchema = z.object({ disabled: z.boolean() }).strict();
const bundledEnableSchema = z.object({ name: z.string().min(1).max(214) }).strict();
const versionSchema = z.object({ version: z.string().min(1).max(64), integrity: z.string().min(1).max(256) }).strict();

function toHttpError(error: unknown): unknown {
  if (error instanceof PluginNotFoundError) return notFound(error.message);
  if (error instanceof PluginLifecycleError) {
    return error.code === "version_rolled_back"
      ? unprocessable(error.message, { code: "plugin_version_rolled_back" })
      : conflict(error.message, { code: `plugin_${error.code}` });
  }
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
  const probeFor = deps.probe ?? nodePluginProbe;
  const fetchImpl: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
  const recordActivity = deps.recordActivity;
  const router = Router();

  /** Changes to the file: instance admins, unless the hosting operator manages the page. */
  const managed = (req: Request) => {
    assertInstanceAdmin(req);
    if (getHiddenSettings().has("instance.cordis-plugins")) {
      throw forbidden("Cordis plugin settings are managed by the hosting operator on this instance", { code: "settings_operator_managed" });
    }
    const settings = settingsOf();
    if (!settings) throw new HttpError(503, "The Microvac kernel is not running");
    const policy = policyOf();
    const dir = path.dirname(settings.filename);
    return { policy, settings, dir, installer: installerFor(dir, policy) };
  };

  /** npm installs: also under the install policy. */
  const allowed = (req: Request) => {
    assertInstanceAdmin(req);
    if (!policyOf().enabled) {
      throw forbidden("Installing plugins from the UI is turned off on this instance", { code: "plugin_ui_install_disabled" });
    }
    return managed(req);
  };

  router.get("/microvac/plugins/install/policy", (req, res) => {
    assertInstanceAdmin(req);
    const policy = policyOf();
    res.json({ enabled: policy.enabled && !getHiddenSettings().has("instance.cordis-plugins"), allowInstallScripts: policy.allowInstallScripts });
  });

  // Packages the server ships but `microvac.yml` does not list yet (Settings > Plugins > Installed, ADR 0011). A read: stays open even when the hosting operator hides the page.
  router.get("/microvac/plugins/bundled-available", (req, res) => {
    assertInstanceAdmin(req);
    const settings = settingsOf();
    if (!settings) throw new HttpError(503, "The Microvac kernel is not running");
    res.json(settings.listAvailableBundled() satisfies MicrovacAvailableBundledPlugin[]);
  });

  // Adds the entry to `microvac.yml` and starts it: no npm install, no restart.
  router.post("/microvac/plugins/bundled/enable", validate(bundledEnableSchema), async (req, res) => {
    const { settings } = managed(req);
    const { name } = req.body as z.infer<typeof bundledEnableSchema>;
    if (!BUNDLED_PLUGINS.includes(name)) {
      throw badRequest(`${name} is not a plugin bundled with the server`);
    }
    if (settings.list().some((plugin) => plugin.name === name)) {
      throw conflict(`${name} is already listed in microvac.yml`);
    }
    const added = await settings.add(name);
    await recordActivity({
      actor: getActorInfo(req),
      action: "microvac.plugin.enabled",
      pluginId: added.id,
      pluginName: name,
      details: { bundled: true },
    });
    res.status(201).json(added);
  });

  router.post("/microvac/plugins/install/preview", validate(specSchema), async (req, res) => {
    const { policy, settings, installer } = allowed(req);
    const { name, version } = req.body as z.infer<typeof specSchema>;
    try {
      const { ecosystem, attestationsUrl, ...info } = await installer.inspect(name, version);
      const microvacProvenance = await hasMicrovacProvenance(fetchImpl, attestationsUrl, name, version, info.integrity);
      res.json({
        ...info,
        trustLevel: classifyTrust({ packageName: name, ecosystem, microvacProvenance }),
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

  router.put("/microvac/plugins/:id/disabled", validate(disabledSchema), async (req, res) => {
    const { settings } = managed(req);
    const id = req.params.id as string;
    const { disabled } = req.body as z.infer<typeof disabledSchema>;
    let updated: MicrovacPluginSettings;
    let previous: MicrovacPluginSettings;
    try {
      previous = settings.get(id);
      updated = await settings.setDisabled(id, disabled);
    } catch (error) {
      throw toHttpError(error);
    }
    const actor = getActorInfo(req);
    await journalPluginWrite(deps.journal?.() ?? null, previous, updated, { actor: configActor(actor), origin: "direct" });
    await recordActivity({
      actor,
      action: disabled ? "microvac.plugin.disabled" : "microvac.plugin.enabled",
      pluginId: id,
      pluginName: updated.name,
      details: {},
    });
    res.json(updated);
  });

  router.delete("/microvac/plugins/:id", async (req, res) => {
    const { settings, installer } = managed(req);
    const id = req.params.id as string;
    let removed: Awaited<ReturnType<typeof removePlugin>>;
    try {
      removed = await removePlugin(settings, installer, id);
    } catch (error) {
      throw toHttpError(error);
    }
    await recordActivity({
      actor: getActorInfo(req),
      action: "microvac.plugin.removed",
      pluginId: id,
      pluginName: removed.plugin.name,
      details: { packageRemoved: removed.packageRemoved },
    });
    res.json(removed);
  });

  router.put("/microvac/plugins/:id/version", validate(versionSchema), async (req, res) => {
    const { settings, installer, dir } = allowed(req);
    const id = req.params.id as string;
    const { version, integrity } = req.body as z.infer<typeof versionSchema>;
    const actor = getActorInfo(req);
    let change: Awaited<ReturnType<typeof changePluginVersion>>;
    try {
      change = await changePluginVersion(settings, installer, probeFor(dir), id, version, integrity);
    } catch (error) {
      if (error instanceof PluginLifecycleError && error.code === "version_rolled_back") {
        const pluginName = settings.get(id).name;
        await recordActivity({ actor, action: "microvac.plugin.version_rolled_back", pluginId: id, pluginName, details: { version } });
      }
      throw toHttpError(error);
    }
    await recordActivity({
      actor,
      action: "microvac.plugin.version_changed",
      pluginId: id,
      pluginName: change.plugin.name,
      details: { from: change.from, to: version, integrity },
    });
    res.json(change.plugin);
  });

  return router;
}
