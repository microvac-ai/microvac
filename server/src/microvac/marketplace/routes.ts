import { Router, type Request } from "express";
import { z } from "zod";
import type { MicrovacMarketplaceSource, MicrovacPluginUpdates } from "@paperclipai/shared";
import { forbidden, HttpError } from "../../errors.js";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { getHiddenSettings } from "../../services/settings-visibility.js";
import { activePluginSettings, type PluginSettings } from "../settings/plugin-settings.js";
import type { MicrovacPluginActivity } from "../settings/routes.js";
import { isNewerVersion, sharedMarketplaceCatalog, type MarketplaceCatalog } from "./catalog.js";
import { activeCompatibility, type MarketplaceCompatibility } from "./compatibility.js";
import { MARKETPLACE_ENTRY_NAME, marketplaceSourcesSchema, readMarketplaceSources, saveMarketplaceSources } from "./sources.js";

export interface MarketplaceRouteDeps {
  settings: () => PluginSettings | null;
  catalog: Pick<MarketplaceCatalog, "search" | "latestVersion">;
  /** The compatibility crawl; null when the server does not crawl. */
  compatibility?: () => MarketplaceCompatibility | null;
  recordActivity: (activity: MicrovacPluginActivity) => Promise<void>;
}

const searchSchema = z.object({ q: z.string().max(100).optional(), incompatible: z.enum(["true", "false"]).optional() });
const sourcesBodySchema = z.object({ sources: marketplaceSourcesSchema }).strict();

/**
 * Settings > Plugins > Marketplace (ADR 0011). Instance admins only, like the
 * rest of the page. Reading listings needs no install policy: installing goes
 * through the install routes, which apply it.
 */
export function microvacMarketplaceRoutes(deps: Pick<MarketplaceRouteDeps, "recordActivity"> & Partial<MarketplaceRouteDeps>) {
  const settingsOf = deps.settings ?? activePluginSettings;
  const catalogOf = () => deps.catalog ?? sharedMarketplaceCatalog();
  const compatibilityOf = deps.compatibility ?? activeCompatibility;
  const router = Router();

  const admin = (req: Request) => {
    assertInstanceAdmin(req);
    if (getHiddenSettings().has("instance.cordis-plugins")) {
      throw forbidden("Cordis plugin settings are managed by the hosting operator on this instance", { code: "settings_operator_managed" });
    }
    return settingsOf();
  };

  router.get("/microvac/marketplace/sources", (req, res) => {
    res.json(readMarketplaceSources(admin(req)) satisfies MicrovacMarketplaceSource[]);
  });

  router.put("/microvac/marketplace/sources", validate(sourcesBodySchema), async (req, res) => {
    const settings = admin(req);
    if (!settings) throw new HttpError(503, "The Microvac kernel is not running");
    const { sources } = req.body as z.infer<typeof sourcesBodySchema>;
    const saved = await saveMarketplaceSources(settings, sources as MicrovacMarketplaceSource[]);
    const marketplace = settings.list().find((plugin) => plugin.name === MARKETPLACE_ENTRY_NAME);
    await deps.recordActivity({
      actor: getActorInfo(req),
      action: "microvac.plugin.config_updated",
      pluginId: marketplace?.id ?? "marketplace",
      pluginName: MARKETPLACE_ENTRY_NAME,
      details: { changedKeys: ["sources"], sources: saved.map((source) => ({ id: source.id, kind: source.kind, enabled: source.enabled })) },
    });
    res.json(saved);
  });

  router.get("/microvac/marketplace", async (req, res) => {
    const settings = admin(req);
    const parsed = searchSchema.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, "q must be at most 100 characters; incompatible is true or false");
    const verdicts = compatibilityOf();
    verdicts?.refresh();
    res.json(
      await catalogOf().search(readMarketplaceSources(settings), parsed.data.q ?? "", {
        compatibility: verdicts ? (name, version) => verdicts.get(name, version) : undefined,
        includeIncompatible: parsed.data.incompatible === "true",
      }),
    );
  });

  /** Newer registry versions of the npm-installed Microvac plugins, for the "Update available" badge. */
  router.get("/microvac/marketplace/updates", async (req, res) => {
    const settings = admin(req);
    const updates: MicrovacPluginUpdates = {};
    const npmPlugins = (settings?.list() ?? []).filter((plugin) => plugin.source === "npm" && plugin.version);
    await Promise.all(
      npmPlugins.map(async (plugin) => {
        const latest = await catalogOf().latestVersion(plugin.name);
        if (latest && isNewerVersion(latest, plugin.version!)) updates[plugin.id] = latest;
      }),
    );
    res.json(updates);
  });

  return router;
}
