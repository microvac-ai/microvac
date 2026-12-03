import { Router, type Request } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import type { MicrovacBuiltInPlugin, MicrovacPluginSettings } from "@paperclipai/shared";
import { forbidden, HttpError, notFound, unprocessable } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { instanceSettingsService, logActivity } from "../../services/index.js";
import { getHiddenSettings } from "../../services/settings-visibility.js";
import { activePluginSettings, PluginConfigInvalidError, PluginNotFoundError, type PluginSettings } from "./plugin-settings.js";
import { microvacPluginInstallRoutes, type PluginInstallRouteDeps } from "../install/routes.js";
import { activeBuiltInPlugins, type BuiltInPlugins } from "../kernel/builtins.js";
import { microvacMarketplaceRoutes, type MarketplaceRouteDeps } from "../marketplace/routes.js";
import { configActor } from "../config/hooks.js";
import { activeConfigJournal, type ConfigJournal } from "../config/journal.js";
import { journalPluginWrite, secretsSentIn } from "../config/service.js";

/** A change to a kernel plugin, as recorded in the activity log; never a config value. */
export interface MicrovacPluginActivity {
  actor: ReturnType<typeof getActorInfo>;
  action:
    | "microvac.plugin.config_updated"
    | "microvac.plugin.installed"
    | "microvac.plugin.disabled"
    | "microvac.plugin.enabled"
    | "microvac.plugin.removed"
    | "microvac.plugin.version_changed"
    | "microvac.plugin.version_rolled_back";
  pluginId: string;
  pluginName: string;
  details: Record<string, unknown>;
}

/** A plugin config change: which keys changed, never their values. */
export interface PluginSettingsActivity {
  actor: ReturnType<typeof getActorInfo>;
  pluginId: string;
  pluginName: string;
  changedKeys: string[];
}

export interface PluginSettingsRouteDeps {
  settings: () => PluginSettings | null;
  builtIns: () => Pick<BuiltInPlugins, "list"> | null;
  recordActivity: (activity: PluginSettingsActivity) => Promise<void>;
  /** Configuration journal (ADR 0013) every save lands in. */
  journal: () => ConfigJournal | null;
}

const updateConfigSchema = z.object({ config: z.record(z.string(), z.unknown()) }).strict();

/**
 * `microvac.yml` configures the whole instance, so a change is logged in every
 * company's activity, as instance settings changes are.
 */
export function recordInEveryCompany(db: Db): (activity: MicrovacPluginActivity) => Promise<void> {
  return async ({ actor, action, pluginId, pluginName, details }) => {
    const companyIds = await instanceSettingsService(db).listCompanyIds();
    await Promise.all(
      companyIds.map((companyId) =>
        logActivity(db, {
          companyId,
          actorType: actor.actorType,
          actorId: actor.actorId,
          agentId: actor.agentId,
          runId: actor.runId,
          agentApiKeyId: actor.agentApiKeyId,
          action,
          entityType: "microvac_plugin",
          entityId: pluginId,
          details: { pluginName, ...details },
        }),
      ),
    );
  };
}

/** Top-level keys whose value differs. `before` is redacted, so a secret sent with a value counts as changed. */
function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).sort();
}

/** Settings of the kernel plugins in `microvac.yml`. Instance admins only: the file configures the whole instance. */
export function microvacPluginSettingsRoutes(
  db: Db,
  deps?: Partial<PluginSettingsRouteDeps> & {
    installActivity?: (activity: MicrovacPluginActivity) => Promise<void>;
    install?: Partial<PluginInstallRouteDeps>;
    marketplace?: Partial<MarketplaceRouteDeps>;
  },
) {
  const settingsOf = deps?.settings ?? activePluginSettings;
  const builtInsOf = deps?.builtIns ?? activeBuiltInPlugins;
  const journalOf = deps?.journal ?? activeConfigJournal;
  const recordInCompanies = recordInEveryCompany(db);
  const recordActivity =
    deps?.recordActivity ??
    (({ changedKeys, ...activity }: PluginSettingsActivity) =>
      recordInCompanies({ ...activity, action: "microvac.plugin.config_updated", details: { changedKeys } }));
  const router = Router();
  // Mounted first: `/microvac/plugins/install/*` must win over `/microvac/plugins/:id`.
  router.use(
    microvacPluginInstallRoutes({
      settings: settingsOf,
      recordActivity: deps?.installActivity ?? recordInCompanies,
      journal: journalOf,
      ...deps?.install,
    }),
  );
  router.use(
    microvacMarketplaceRoutes({ settings: settingsOf, recordActivity: deps?.installActivity ?? recordInCompanies, ...deps?.marketplace }),
  );

  const running = (req: Request): PluginSettings => {
    assertInstanceAdmin(req);
    const settings = settingsOf();
    if (!settings) throw new HttpError(503, "The Microvac kernel is not running");
    return settings;
  };

  router.get("/microvac/plugins", (req, res) => {
    res.json(running(req).list() satisfies MicrovacPluginSettings[]);
  });

  // Plugins the kernel always runs, outside microvac.yml: read-only.
  router.get("/microvac/plugins/builtins", (req, res) => {
    assertInstanceAdmin(req);
    const builtIns = builtInsOf();
    if (!builtIns) throw new HttpError(503, "The Microvac kernel is not running");
    res.json(builtIns.list() satisfies MicrovacBuiltInPlugin[]);
  });

  router.put("/microvac/plugins/:id/config", validate(updateConfigSchema), async (req, res) => {
    const settings = running(req);
    // Floor: when the hosting operator hides the page, writes are refused with it. Reads stay open.
    if (getHiddenSettings().has("instance.cordis-plugins")) {
      throw forbidden("Cordis plugin settings are managed by the hosting operator on this instance", {
        code: "settings_operator_managed",
      });
    }
    const id = req.params.id as string;
    const previous = settings.list().find((plugin) => plugin.id === id);
    const before = previous?.config ?? {};
    const config = (req.body as z.infer<typeof updateConfigSchema>).config;
    let updated: MicrovacPluginSettings;
    try {
      updated = await settings.update(id, config);
    } catch (error) {
      if (error instanceof PluginNotFoundError) throw notFound(error.message);
      if (error instanceof PluginConfigInvalidError) throw unprocessable(error.message, { issues: error.issues });
      throw error;
    }
    const actor = getActorInfo(req);
    if (previous) {
      await journalPluginWrite(journalOf(), previous, updated, {
        actor: configActor(actor),
        origin: "direct",
        secretsSent: secretsSentIn(previous, config),
      });
    }
    await recordActivity({ actor, pluginId: id, pluginName: updated.name, changedKeys: changedKeys(before, config) });
    res.json(updated);
  });

  return router;
}
