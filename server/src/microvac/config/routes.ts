import path from "node:path";
import { Router, type Request } from "express";
import { asc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { agents, authUsers, companies, heartbeatRuns, instanceUserRoles, type Db } from "@paperclipai/db";
import type {
  MicrovacAuthenticationStatus,
  MicrovacAuthenticationUpdateResult,
  MicrovacConfigActor,
  MicrovacConfigChange,
  MicrovacConfigConfirmation,
  MicrovacConfigDescription,
  MicrovacConfigGrant,
  MicrovacConfigOrigin,
  MicrovacConfigReadResult,
  MicrovacConfigWriteResult,
  MicrovacStartupStatus,
} from "@paperclipai/shared";
import { forbidden, notFound } from "../../errors.js";
import { writeBoardClaimSeed } from "../../board-claim.js";
import { validate } from "../../middleware/validate.js";
import { assertInstanceAdmin, getActorInfo } from "../../routes/authz.js";
import { instanceSettingsService, logActivity } from "../../services/index.js";
import { getHiddenSettings } from "../../services/settings-visibility.js";
import { isCloudManagedInstance } from "../../services/cloud-instance.js";
import { removeHotRestartIntent, writeHotRestartIntent } from "../../services/hot-restart.js";
import { logger } from "../../middleware/logger.js";
import { resolvePaperclipConfigPath } from "../../paths.js";
import { getServerProcessStartedAt } from "../../server-info.js";
import { serverVersion } from "../../version.js";
import { authenticationSettings, mcpPrerequisites, planAuthenticationUpdate } from "./authentication.js";
import { DEFAULT_CONFIG_POLICY } from "./policy.js";
import { StartupConfigFile } from "./startup-file.js";
import { activeStartupRestarter, mountStartupRestarter, StartupRestarter } from "./startup-restart.js";
import { activePluginSettings } from "../settings/plugin-settings.js";
import { databaseRunSource, issueConfirmationCard, runOrigin, type RunSource } from "./card.js";
import { mcpAwareConfirmationCard } from "../mcp/card.js";
import { attachMcpConfigBackend } from "../mcp/hooks.js";
import type { ConfigGrants } from "./grants.js";
import { configActor } from "./hooks.js";
import { activeConfigJournal } from "./journal.js";
import { readPluginSkill } from "./plugin-skills.js";
import { ConfigService, pluginSettingsPath, type ConfigServiceDeps, type InstanceSettingsAccess } from "./service.js";
import { activeConfigStores, attachConfirmationCard } from "./stores.js";
import { microvacDaneelRoutes } from "../daneel/routes.js";

/**
 * REST face of the config tools (ADR 0013): describe, read, set, undo, the
 * journal and the confirmations, for instance admins and for agents holding
 * Configure Microvac. Granting Configure Microvac is for a human instance
 * admin only (the settings screen), never for an agent.
 */

const readSchema = z.object({ keys: z.array(z.string().min(1).max(300)).min(1).max(200) }).strict();
const setSchema = z.object({ key: z.string().min(1).max(300), value: z.unknown() }).strict();
const undoSchema = z.object({ change: z.number().int().positive() }).strict();
const grantSchema = z.object({ granted: z.boolean() }).strict();
const startupDecisionSchema = z.object({ decision: z.enum(["keep", "restore"]) }).strict();
const authenticationSchema = z
  .object({
    deploymentMode: z.enum(["local_trusted", "authenticated"]).optional(),
    publicUrl: z.string().max(2048).nullable().optional(),
    signUpDisabled: z.boolean().optional(),
  })
  .strict();
const CONFIRMATION_STATUSES = ["pending", "applied", "rejected", "expired", "failed"] as const;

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

/**
 * The startup safety net of this server's `config.json` (ADR 0014, slice 5);
 * null on a cloud-managed instance, whose startup config is not a local file.
 */
export function createStartupRestarter(db: Db): StartupRestarter | null {
  if (isCloudManagedInstance()) return null;
  const configPath = resolvePaperclipConfigPath();
  return new StartupRestarter({
    file: new StartupConfigFile(configPath),
    directory: path.dirname(configPath),
    windowMinutes: async () =>
      (await activeConfigStores()?.policy.get())?.confirmWindowMinutes ?? DEFAULT_CONFIG_POLICY.confirmWindowMinutes,
    prepareRestart: async () => {
      const preflightActiveRunIds = await db
        .select({ id: heartbeatRuns.id })
        .from(heartbeatRuns)
        .where(eq(heartbeatRuns.status, "running"))
        .then((rows) => rows.map((row) => row.id));
      const intent = await writeHotRestartIntent({
        previousServerPid: process.pid,
        previousServerIdentity: getServerProcessStartedAt(),
        previousServerVersion: serverVersion,
        preflightActiveRunIds,
      });
      return () => removeHotRestartIntent(undefined, intent).then(() => undefined);
    },
  });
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
    policy: () => activeConfigStores()?.policy ?? null,
    confirmations: () => activeConfigStores()?.confirmations ?? null,
    startup: activeStartupRestarter,
    warn: (message, error) => logger.warn({ err: error }, message),
    secretLink: async (key, actor) => {
      const settingsPath = pluginSettingsPath(key.pluginId ?? "");
      const [company] = actor.agentId
        ? await db
            .select({ prefix: companies.issuePrefix })
            .from(agents)
            .innerJoin(companies, eq(companies.id, agents.companyId))
            .where(eq(agents.id, actor.agentId))
        : [];
      const relative = company?.prefix ? `/${company.prefix}${settingsPath}` : settingsPath;
      const publicUrl = process.env.PAPERCLIP_PUBLIC_URL?.trim();
      return publicUrl && /^https?:\/\//i.test(publicUrl) ? new URL(relative, publicUrl).toString() : relative;
    },
    ...overrides,
  });
}

/** What Settings > Authentication reads beyond `config.json` (ADR 0024). */
export interface AuthenticationRouteDeps {
  env?: NodeJS.ProcessEnv;
  /** What the running server resolved at start; `publicMcp` is whether it mounted assistant connections. */
  running?: () => MicrovacAuthenticationStatus["running"] & { publicMcp: boolean };
  /** Accounts of real people, the local board user aside. */
  accounts?: () => Promise<MicrovacAuthenticationStatus["accounts"]>;
  /** Where the board claim seed goes: next to `config.json`. */
  claimDirectory?: string;
}

export interface ConfigRouteDeps {
  service?: ConfigService;
  grants?: () => ConfigGrants | null;
  runs?: RunSource;
  authentication?: AuthenticationRouteDeps;
}

const LOCAL_BOARD_USER_ID = "local-board";

/** People with an account, and those of them who are instance admin. */
function databaseAccounts(db: Db): () => Promise<MicrovacAuthenticationStatus["accounts"]> {
  return async () => {
    const [users, admins] = await Promise.all([
      db.select({ id: authUsers.id }).from(authUsers).where(ne(authUsers.id, LOCAL_BOARD_USER_ID)),
      db
        .select({ userId: instanceUserRoles.userId })
        .from(instanceUserRoles)
        .where(eq(instanceUserRoles.role, "instance_admin")),
    ]);
    return { users: users.length, instanceAdmins: admins.filter((admin) => admin.userId !== LOCAL_BOARD_USER_ID).length };
  };
}

/**
 * At server start, and every few seconds until the safety net settles:
 * hands the supervisor this server's pid and journals a restore it made.
 */
function reconcileStartup(restarter: StartupRestarter): void {
  restarter.reconcile(activeConfigJournal()).then(
    (settled) => {
      if (!settled) setTimeout(() => reconcileStartup(restarter), 5000).unref();
    },
    (error: unknown) => logger.warn({ err: error }, "the startup safety net state could not be reconciled"),
  );
}

/** Board instance admins (including local trusted mode). */
function isAdminBoard(req: Request): boolean {
  return req.actor.type === "board" && (req.actor.source === "local_implicit" || Boolean(req.actor.isInstanceAdmin));
}

export function microvacConfigRoutes(db: Db, deps: ConfigRouteDeps = {}) {
  const service = deps.service ?? createConfigService(db);
  const grants = deps.grants ?? (() => activeConfigStores()?.grants ?? null);
  const runs = deps.runs ?? databaseRunSource(db);
  if (!deps.service) {
    attachConfirmationCard(db, mcpAwareConfirmationCard(db, issueConfirmationCard(db, runs), runs), () => service.settleConfirmations());
    attachMcpConfigBackend({ service, isInstanceAdmin: (userId) => runs.isInstanceAdmin(userId) });
    const restarter = createStartupRestarter(db);
    if (restarter) {
      mountStartupRestarter(restarter);
      reconcileStartup(restarter);
    }
  }
  const router = Router();
  // The Daneel plugin's routes ride on this router so app.ts mounts no other Microvac router.
  if (!deps.service) router.use(microvacDaneelRoutes(db, { config: () => service }));

  /** Instance admins, or agents holding Configure Microvac. */
  async function assertConfigAccess(req: Request): Promise<void> {
    if (isAdminBoard(req)) return;
    if (req.actor.type === "agent" && req.actor.agentId && req.actor.companyId) {
      const store = grants();
      if (store && (await store.holds({ agentId: req.actor.agentId, companyId: req.actor.companyId }))) return;
      throw forbidden("This agent does not hold Configure Microvac", { code: "config_permission_missing" });
    }
    assertInstanceAdmin(req);
  }

  async function writer(req: Request): Promise<{ actor: MicrovacConfigActor; origin: MicrovacConfigOrigin }> {
    await assertConfigAccess(req);
    const actor = configActor(getActorInfo(req));
    if (actor.type !== "agent") return { actor, origin: "direct" };
    return { actor, origin: await runOrigin(runs, actor.runId) };
  }

  router.get("/microvac/config/describe", async (req, res) => {
    await assertConfigAccess(req);
    const query = typeof req.query.q === "string" ? req.query.q : undefined;
    res.json((await service.describe(query)) satisfies MicrovacConfigDescription);
  });

  router.post("/microvac/config/read", validate(readSchema), async (req, res) => {
    await assertConfigAccess(req);
    res.json((await service.read((req.body as z.infer<typeof readSchema>).keys)) satisfies MicrovacConfigReadResult);
  });

  router.post("/microvac/config/set", validate(setSchema), async (req, res) => {
    const context = await writer(req);
    const { key, value } = req.body as z.infer<typeof setSchema>;
    res.json((await service.set(key, value, context)) satisfies MicrovacConfigWriteResult);
  });

  router.post("/microvac/config/undo", validate(undoSchema), async (req, res) => {
    const context = await writer(req);
    res.json((await service.undo((req.body as z.infer<typeof undoSchema>).change, context)) satisfies MicrovacConfigWriteResult);
  });

  router.get("/microvac/config/journal", async (req, res) => {
    await assertConfigAccess(req);
    const limit = Number.parseInt(String(req.query.limit ?? ""), 10);
    const before = Number.parseInt(String(req.query.before ?? ""), 10);
    const changes = await service.history({
      limit: Number.isFinite(limit) ? limit : undefined,
      before: Number.isFinite(before) ? before : undefined,
    });
    res.json(changes satisfies MicrovacConfigChange[]);
  });

  router.get("/microvac/config/confirmations", async (req, res) => {
    await assertConfigAccess(req);
    await service.settleConfirmations();
    const status = CONFIRMATION_STATUSES.find((candidate) => candidate === req.query.status);
    const limit = Number.parseInt(String(req.query.limit ?? ""), 10);
    const list = await service.confirmationList({ status, limit: Number.isFinite(limit) ? limit : undefined });
    res.json(list satisfies MicrovacConfigConfirmation[]);
  });

  router.get("/microvac/config/startup", async (req, res) => {
    await assertConfigAccess(req);
    res.json((await service.startupStatus()) satisfies MicrovacStartupStatus);
  });

  /** Keep the new config.json, or restore the previous one: a human instance admin only. */
  router.post("/microvac/config/startup/decision", validate(startupDecisionSchema), async (req, res) => {
    if (!isAdminBoard(req)) assertInstanceAdmin(req);
    const source = req.actor.type === "board" ? req.actor.source : undefined;
    if (source !== "session" && source !== "local_implicit" && source !== "cloud_tenant") {
      throw forbidden("Only a human instance admin keeps or restores config.json", { code: "startup_decision_human_only" });
    }
    const { decision } = req.body as z.infer<typeof startupDecisionSchema>;
    res.json((await service.decideStartup(decision, getActorInfo(req).actorId)) satisfies MicrovacStartupStatus);
  });

  const auth = deps.authentication ?? {};
  const authEnv = () => auth.env ?? process.env;
  const authAccounts = auth.accounts ?? databaseAccounts(db);
  const authRunning =
    auth.running ??
    (() => ({ deploymentMode: "local_trusted" as const, exposure: "private" as const, publicUrl: null, publicMcp: false }));

  async function authenticationFile(): Promise<Record<string, unknown>> {
    const file = service.startupFile();
    return file ? await file.read() : {};
  }

  /** Settings > Authentication: what the next start uses, what runs now, and the assistant connection prerequisites. */
  router.get("/microvac/config/authentication", async (req, res) => {
    assertInstanceAdmin(req);
    const [file, accounts] = await Promise.all([authenticationFile(), authAccounts()]);
    const { publicMcp, ...running } = authRunning();
    const status: MicrovacAuthenticationStatus = {
      ...authenticationSettings(file, authEnv()),
      running,
      editable: !isCloudManagedInstance() && service.startupFile() !== null,
      accounts,
      mcp: mcpPrerequisites({ publicMcp, deploymentMode: running.deploymentMode, accounts }),
    };
    res.json(status);
  });

  /**
   * Writes the changed authentication keys of `config.json` in one change,
   * under the startup safety net (ADR 0014, slice 5): a human instance admin
   * only, the save being the confirmation. Switching to authenticated while
   * no real person is instance admin hands back the board claim link.
   */
  router.post("/microvac/config/authentication", validate(authenticationSchema), async (req, res) => {
    assertInstanceAdmin(req);
    const source = req.actor.type === "board" ? req.actor.source : undefined;
    if (source !== "session" && source !== "local_implicit" && source !== "cloud_tenant") {
      throw forbidden("Only a human instance admin changes the authentication", { code: "auth_settings_human_only" });
    }
    const file = service.startupFile();
    if (isCloudManagedInstance() || !file) {
      throw forbidden("Authentication is managed by the hosting operator on this instance", { code: "settings_operator_managed" });
    }
    const accounts = await authAccounts();
    const plan = planAuthenticationUpdate(await file.read(), authEnv(), req.body as z.infer<typeof authenticationSchema>, accounts);
    const actor = configActor(getActorInfo(req));
    const written = await service.setStartupKeys(plan.entries, { actor, origin: "direct", confirmed: true });
    let boardClaimPath: string | null = null;
    if (written.status === "applied" && plan.switchesToAuthenticated && accounts.instanceAdmins === 0) {
      const seed = await writeBoardClaimSeed(auth.claimDirectory ?? path.dirname(file.filename));
      boardClaimPath = `/board-claim/${seed.token}?code=${seed.code}`;
    }
    res.json({ status: written.status, changes: written.changes, boardClaimPath } satisfies MicrovacAuthenticationUpdateResult);
  });

  router.get("/microvac/config/grants", async (req, res) => {
    assertInstanceAdmin(req);
    const store = grants();
    const held = new Set((await store?.list())?.map((grant) => grant.agentId) ?? []);
    const rows = await db
      .select({ agentId: agents.id, agentName: agents.name, companyId: agents.companyId, companyName: companies.name })
      .from(agents)
      .innerJoin(companies, eq(companies.id, agents.companyId))
      .where(ne(agents.status, "terminated"))
      .orderBy(asc(companies.name), asc(agents.name));
    const list: MicrovacConfigGrant[] = [];
    for (const row of rows) {
      const implicit = store ? await store.isImplicit(row) : false;
      list.push({ ...row, granted: implicit || held.has(row.agentId), implicit });
    }
    res.json(list);
  });

  router.put("/microvac/config/grants/:agentId", validate(grantSchema), async (req, res) => {
    assertInstanceAdmin(req);
    if (req.actor.type !== "board") throw forbidden("Only a human grants Configure Microvac");
    const store = grants();
    if (!store) throw notFound("The Microvac kernel is not running");
    const agentId = String(req.params.agentId);
    const [agent] = await db
      .select({ agentId: agents.id, companyId: agents.companyId })
      .from(agents)
      .where(eq(agents.id, agentId));
    if (!agent) throw notFound("Agent not found");
    const { granted } = req.body as z.infer<typeof grantSchema>;
    const changed = await store.set(agent, granted, getActorInfo(req).actorId);
    if (changed) {
      await logActivity(db, {
        companyId: agent.companyId,
        actorType: "user",
        actorId: getActorInfo(req).actorId,
        action: granted ? "microvac.config.permission_granted" : "microvac.config.permission_revoked",
        entityType: "agent",
        entityId: agent.agentId,
        details: { permission: "configure_microvac" },
      });
    }
    res.json({ agentId: agent.agentId, granted, changed });
  });

  return router;
}
