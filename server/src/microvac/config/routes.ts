import { Router, type Request } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import type {
  MicrovacConfigActor,
  MicrovacConfigChange,
  MicrovacConfigDescription,
  MicrovacConfigReadResult,
  MicrovacConfigWriteResult,
} from "@paperclipai/shared";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { instanceSettingsService, logActivity } from "../../services/index.js";
import { getHiddenSettings } from "../../services/settings-visibility.js";
import { activePluginSettings } from "../settings/plugin-settings.js";
import { configActor } from "./hooks.js";
import { activeConfigJournal } from "./journal.js";
import { readPluginSkill } from "./plugin-skills.js";
import { ConfigService, type ConfigServiceDeps, type InstanceSettingsAccess } from "./service.js";
import path from "node:path";

/**
 * REST face of the config tools (ADR 0013): describe, read, set, undo and
 * the journal. Instance admins only for now; agents holding Configure
 * Microvac come with ADR 0014's confirmations.
 */

const readSchema = z.object({ keys: z.array(z.string().min(1).max(300)).min(1).max(200) }).strict();
const setSchema = z.object({ key: z.string().min(1).max(300), value: z.unknown() }).strict();
const undoSchema = z.object({ change: z.number().int().positive() }).strict();

/** The upstream instance settings service, seen one section at a time. */
export function upstreamInstanceSettings(db: Db): InstanceSettingsAccess {
  const svc = instanceSettingsService(db);
  return {
    get: async (section) =>
      (section === "general" ? await svc.getGeneral() : await svc.getExperimental()) as unknown as Record<string, unknown>,
    update: async (section, patch) => {
      const updated = section === "general" ? await svc.updateGeneral(patch) : await svc.updateExperimental(patch);
      return updated[section] as unknown as Record<string, unknown>;
    },
  };
}

/** A write made through the config tools, logged in every company: the keys, never the values. */
export function recordConfigActivity(db: Db): (actor: MicrovacConfigActor, keys: string[]) => Promise<void> {
  return async (actor, keys) => {
    const companyIds = await instanceSettingsService(db).listCompanyIds();
    await Promise.all(
      companyIds.map((companyId) =>
        logActivity(db, {
          companyId,
          actorType: actor.type === "agent" || actor.type === "system" ? actor.type : "user",
          actorId: actor.id,
          agentId: actor.agentId ?? null,
          runId: actor.runId ?? null,
          action: "microvac.config.changed",
          entityType: "microvac_config",
          entityId: keys[0] ?? "config",
          details: { keys },
        }),
      ),
    );
  };
}

/** The service as the running server wires it. */
export function createConfigService(db: Db, overrides: Partial<ConfigServiceDeps> = {}): ConfigService {
  return new ConfigService({
    instance: upstreamInstanceSettings(db),
    plugins: activePluginSettings,
    journal: activeConfigJournal,
    pluginSkill: (plugin) => {
      const settings = activePluginSettings();
      return settings ? readPluginSkill(path.dirname(settings.filename), plugin) : null;
    },
    hiddenSettings: () => getHiddenSettings(),
    recordActivity: recordConfigActivity(db),
    ...overrides,
  });
}

function writer(req: Request) {
  assertInstanceAdmin(req);
  return { actor: configActor(getActorInfo(req)), origin: "direct" as const };
}

export function microvacConfigRoutes(db: Db, deps: { service?: ConfigService } = {}) {
  const service = deps.service ?? createConfigService(db);
  const router = Router();

  router.get("/microvac/config/describe", async (req, res) => {
    assertInstanceAdmin(req);
    const query = typeof req.query.q === "string" ? req.query.q : undefined;
    res.json((await service.describe(query)) satisfies MicrovacConfigDescription);
  });

  router.post("/microvac/config/read", validate(readSchema), async (req, res) => {
    assertInstanceAdmin(req);
    res.json((await service.read((req.body as z.infer<typeof readSchema>).keys)) satisfies MicrovacConfigReadResult);
  });

  router.post("/microvac/config/set", validate(setSchema), async (req, res) => {
    const context = writer(req);
    const { key, value } = req.body as z.infer<typeof setSchema>;
    res.json((await service.set(key, value, context)) satisfies MicrovacConfigWriteResult);
  });

  router.post("/microvac/config/undo", validate(undoSchema), async (req, res) => {
    const context = writer(req);
    res.json((await service.undo((req.body as z.infer<typeof undoSchema>).change, context)) satisfies MicrovacConfigWriteResult);
  });

  router.get("/microvac/config/journal", async (req, res) => {
    assertInstanceAdmin(req);
    const limit = Number.parseInt(String(req.query.limit ?? ""), 10);
    const before = Number.parseInt(String(req.query.before ?? ""), 10);
    const changes = await service.history({
      limit: Number.isFinite(limit) ? limit : undefined,
      before: Number.isFinite(before) ? before : undefined,
    });
    res.json(changes satisfies MicrovacConfigChange[]);
  });

  return router;
}
