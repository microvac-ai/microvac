import { Router, type Request } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import type { MicrovacPluginSettings } from "@paperclipai/shared";
import { forbidden, HttpError, notFound, unprocessable } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { instanceSettingsService, logActivity } from "../../services/index.js";
import { getHiddenSettings } from "../../services/settings-visibility.js";
import { activePluginSettings, PluginConfigInvalidError, PluginNotFoundError, type PluginSettings } from "./plugin-settings.js";

/** A plugin config change, as recorded in the activity log: which keys changed, never their values. */
export interface PluginSettingsActivity {
  actor: ReturnType<typeof getActorInfo>;
  pluginId: string;
  pluginName: string;
  changedKeys: string[];
}

export interface PluginSettingsRouteDeps {
  settings: () => PluginSettings | null;
  recordActivity: (activity: PluginSettingsActivity) => Promise<void>;
}

const updateConfigSchema = z.object({ config: z.record(z.string(), z.unknown()) }).strict();

/**
 * `microvac.yml` configures the whole instance, so a change is logged in every
 * company's activity, as instance settings changes are.
 */
function recordInEveryCompany(db: Db): PluginSettingsRouteDeps["recordActivity"] {
  return async ({ actor, pluginId, pluginName, changedKeys }) => {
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
          action: "microvac.plugin.config_updated",
          entityType: "microvac_plugin",
          entityId: pluginId,
          details: { pluginName, changedKeys },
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
export function microvacPluginSettingsRoutes(db: Db, deps?: Partial<PluginSettingsRouteDeps>) {
  const settingsOf = deps?.settings ?? activePluginSettings;
  const recordActivity = deps?.recordActivity ?? recordInEveryCompany(db);
  const router = Router();

  const running = (req: Request): PluginSettings => {
    assertInstanceAdmin(req);
    const settings = settingsOf();
    if (!settings) throw new HttpError(503, "The Microvac kernel is not running");
    return settings;
  };

  router.get("/microvac/plugins", (req, res) => {
    res.json(running(req).list() satisfies MicrovacPluginSettings[]);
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
    const before = settings.list().find((plugin) => plugin.id === id)?.config ?? {};
    const config = (req.body as z.infer<typeof updateConfigSchema>).config;
    let updated: MicrovacPluginSettings;
    try {
      updated = await settings.update(id, config);
    } catch (error) {
      if (error instanceof PluginNotFoundError) throw notFound(error.message);
      if (error instanceof PluginConfigInvalidError) throw unprocessable(error.message, { issues: error.issues });
      throw error;
    }
    await recordActivity({ actor: getActorInfo(req), pluginId: id, pluginName: updated.name, changedKeys: changedKeys(before, config) });
    res.json(updated);
  });

  return router;
}
