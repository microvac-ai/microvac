import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Readable } from "node:stream";
import type { Context } from "@deepseek-ai/cordis";
import { and, count, eq, gte } from "drizzle-orm";
import { companies, goals, heartbeatRuns, issues, type Db } from "@paperclipai/db";
import { notFound } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { logActivity, publishActivity, type ActivityPublication } from "../../services/activity-log.js";
import { assetService } from "../../services/assets.js";
import { issueThreadInteractionService } from "../../services/issue-thread-interactions.js";
import { issueService } from "../../services/issues.js";
import { secretService } from "../../services/secrets.js";
import type { StorageService } from "../../storage/types.js";
import { activePushNotifier } from "../push/notifier.js";
import { activeCompanyPlugins } from "./company-plugins.js";
import { findRoot, type RootTask } from "./task-reader.js";
import { servePluginRoutes, type PluginRoute } from "./plugin-routes.js";
import { PluginStateStore, type PluginState } from "./plugin-state.js";

/**
 * The core port (ADR 0044): the one door through which a plugin uses the core.
 * It knows no plugin. The core takes the plugin's id from its name, so the
 * state file, the routes and the log entries of a plugin carry that id. Each
 * call names a company, and an object of another company is not found.
 */

/** Largest asset a plugin can read. */
export const MAX_ASSET_BYTES = 256 * 1024 * 1024;

export interface PluginCard {
  key: string;
  title: string;
  prompt: string;
  details: string;
  acceptLabel: string;
  rejectLabel: string;
}

interface Attached {
  db: Db;
  storage: StorageService | null;
}

let attached: Attached | null = null;

/** Gives the port its database and storage; `pluginRoutes` calls it when mounted. */
export function attachCoreDatabase(db: Db, storage: StorageService | null): void {
  attached = { db, storage };
}

function access(): Attached {
  if (!attached) throw new Error("The core port has no database yet");
  return attached;
}

async function issueExists(companyId: string, issueId: string): Promise<boolean> {
  const rows = await access()
    .db.select({ id: issues.id })
    .from(issues)
    .where(and(eq(issues.id, issueId), eq(issues.companyId, companyId)));
  return rows.length > 0;
}

async function goalExists(companyId: string, goalId: string): Promise<boolean> {
  const rows = await access()
    .db.select({ id: goals.id })
    .from(goals)
    .where(and(eq(goals.id, goalId), eq(goals.companyId, companyId)));
  return rows.length > 0;
}

async function needIssue(companyId: string, issueId: string): Promise<void> {
  if (!(await issueExists(companyId, issueId))) throw notFound("Issue not found");
}

function secretsPort(pluginId: string, declared: readonly string[]) {
  const check = (name: string) => {
    if (!declared.includes(name)) throw new Error(`Plugin "${pluginId}" does not declare the secret "${name}"`);
  };
  return {
    async secret(companyId: string, name: string): Promise<string | null> {
      check(name);
      const secrets = secretService(access().db);
      const secret = await secrets.getByName(companyId, name);
      if (!secret) return null;
      return (await secrets.resolveSecretValue(companyId, secret.id, "latest")) || null;
    },
    async hasSecret(companyId: string, name: string): Promise<boolean> {
      check(name);
      return (await secretService(access().db).getByName(companyId, name)) !== null;
    },
  };
}

function decisionsPort(pluginId: string) {
  return {
    /** Asks for a human decision on an issue, with a native card. */
    async createConfirmation(companyId: string, issueId: string, card: PluginCard): Promise<{ id: string }> {
      await needIssue(companyId, issueId);
      const publications: ActivityPublication[] = [];
      const interaction = await issueThreadInteractionService(access().db).create(
        { id: issueId, companyId },
        {
          kind: "request_confirmation",
          idempotencyKey: card.key,
          title: card.title,
          continuationPolicy: "wake_assignee",
          payload: {
            version: 1,
            prompt: card.prompt,
            acceptLabel: card.acceptLabel,
            rejectLabel: card.rejectLabel,
            detailsMarkdown: card.details,
          },
        },
        { systemId: pluginId },
        {
          async afterInsertInTransaction(tx, row) {
            await logActivity(
              tx,
              {
                companyId: row.companyId,
                actorType: "system",
                actorId: pluginId,
                action: "issue.thread_interaction_created",
                entityType: "issue",
                entityId: row.issueId,
                details: { interactionId: row.id, interactionKind: row.kind, interactionStatus: row.status },
              },
              publications,
            );
          },
        },
      );
      for (const publication of publications) publishActivity(publication);
      return { id: interaction.id };
    },
    async card(companyId: string, interactionId: string): Promise<{ status: string; outcome: string | null } | null> {
      const row = await issueThreadInteractionService(access().db).getById(interactionId);
      if (!row || row.companyId !== companyId) return null;
      const result = row.result as { outcome?: unknown } | null | undefined;
      return { status: row.status, outcome: typeof result?.outcome === "string" ? result.outcome : null };
    },
  };
}

function tasksPort(pluginId: string) {
  return {
    issueExists,
    goalExists,
    /** Adds a system comment; `reason` tells why in the activity log. */
    async comment(companyId: string, issueId: string, body: string, reason: string): Promise<void> {
      await needIssue(companyId, issueId);
      const { db } = access();
      const comment = await issueService(db).addComment(issueId, body, {}, { authorType: "system" });
      await logActivity(db, {
        companyId,
        actorType: "system",
        actorId: pluginId,
        action: "issue.comment_added",
        entityType: "issue",
        entityId: issueId,
        details: { commentId: comment.id, source: `${pluginId}.${reason}` },
      });
    },
    /**
     * Sends a push to the board, when push notifications run. A new one replaces the last one of the same `topic`.
     * With `taskId` it opens that task and replaces the last one about it; else it opens the page of the plugin.
     */
    async notify(companyId: string, title: string, body: string, topic: string, taskId?: string): Promise<void> {
      const notifier = activePushNotifier();
      if (!notifier) return;
      try {
        const target = taskId
          ? { url: await taskPath(access().db, companyId, taskId), tag: `microvac-issue-${taskId}` }
          : { url: `/${pluginId}`, tag: `microvac-${pluginId}-${topic}-${companyId}` };
        await notifier.notifyCompany(companyId, { title, body, ...target });
      } catch (error) {
        logger.warn({ err: error, companyId, pluginId }, "microvac plugin push failed");
      }
    },
    async runsSince(companyId: string, agentId: string, since: Date): Promise<number> {
      const [row] = await access()
        .db.select({ value: count() })
        .from(heartbeatRuns)
        .where(and(eq(heartbeatRuns.companyId, companyId), eq(heartbeatRuns.agentId, agentId), gte(heartbeatRuns.createdAt, since)));
      return Number(row?.value ?? 0);
    },
  };
}

async function readStream(stream: Readable, limit: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.byteLength;
    if (size > limit) {
      stream.destroy();
      throw new Error(`Asset exceeds ${limit} bytes`);
    }
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function readAsset(companyId: string, assetId: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const { db, storage } = access();
  if (!storage) return null;
  const asset = await assetService(db).getById(assetId);
  if (!asset || asset.companyId !== companyId) return null;
  if (asset.byteSize > MAX_ASSET_BYTES) throw new Error(`Asset exceeds ${MAX_ASSET_BYTES} bytes`);
  const object = await storage.getObject(companyId, asset.objectKey);
  return { bytes: await readStream(object.stream, MAX_ASSET_BYTES), contentType: asset.contentType };
}

/** What an agent wakes for: its task, and the root of that task. */
export interface TaskWake {
  companyId: string;
  taskId: string;
  root: RootTask;
}

type WakeSectionHandler = (sections: string[], wake: { companyId: string; issueId: string }) => Promise<string[]>;

/** A safe `issue.wakePrompt.sections` handler: a failure of the plugin never stops the wake. */
function taskWakeHandler(pluginId: string, section: (wake: TaskWake) => Promise<string | null>): WakeSectionHandler {
  return async (sections, { companyId, issueId }) => {
    try {
      if ((await activeCompanyPlugins()?.off(companyId))?.includes(pluginId)) return sections;
      const root = await findRoot(access().db, companyId, issueId);
      const text = root && (await section({ companyId, taskId: issueId, root }));
      return text ? [...sections, text] : sections;
    } catch (error) {
      logger.warn({ err: error, companyId, pluginId }, "microvac plugin wake section failed");
      return sections;
    }
  };
}

/** The board path of a task. */
async function taskPath(db: Db, companyId: string, taskId: string): Promise<string> {
  const [company] = await db.select({ prefix: companies.issuePrefix }).from(companies).where(eq(companies.id, companyId));
  return company ? `/${company.prefix}/issues/${taskId}` : "/";
}

function createCorePort(pluginId: string, store: PluginStateStore, declaredSecrets: readonly string[]) {
  return {
    read: (companyId: string) => store.read(companyId),
    update: (companyId: string, change: (state: PluginState | null) => PluginState) => store.update(companyId, change),
    ...secretsPort(pluginId, declaredSecrets),
    ...decisionsPort(pluginId),
    ...tasksPort(pluginId),
    readAsset,
    newId: (): string => randomUUID(),
    fetch: ((input, init) => globalThis.fetch(input, init)) as typeof fetch,
    now: () => new Date(),
  };
}

export type CorePort = ReturnType<typeof createCorePort>;

/** What a plugin gets from `microvacPorts.open("corePort")`. */
export interface CorePortHandle {
  /** The core, limited to the secrets the plugin declares here. */
  connect(needs: { secrets: readonly string[] }): CorePort;
  /** Serves the plugin's routes until the returned function runs. */
  serve(routes: readonly PluginRoute[]): () => void;
  /** Makes the handler a plugin registers on the hook `issue.wakePrompt.sections`, to add a section to a task prompt. */
  taskWakeHandler(section: (wake: TaskWake) => Promise<string | null>): WakeSectionHandler;
}

/** `sales` for `@microvac/plugin-sales`. */
export function pluginIdOf(name: string): string {
  const id = /^@microvac\/plugin-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(name)?.[1];
  if (!id) throw new Error(`Microvac port "corePort" refused "${name}": the plugin needs a name like "@microvac/plugin-example"`);
  return id;
}

/** The `corePort` factory `microvacPorts` declares; plugin state files go in `directory`. */
export function corePort(directory: string): (owner: Context) => CorePortHandle {
  // One store for each plugin, kept when the plugin restarts: two stores on one file would lose writes.
  const stores = new Map<string, PluginStateStore>();
  return (owner) => {
    const pluginId = pluginIdOf(owner.fiber.name);
    const store = stores.get(pluginId) ?? new PluginStateStore(path.join(directory, `microvac-${pluginId}.json`));
    stores.set(pluginId, store);
    return {
      connect: ({ secrets }) => createCorePort(pluginId, store, secrets),
      serve: (routes) => servePluginRoutes(pluginId, routes, store),
      taskWakeHandler: (section) => taskWakeHandler(pluginId, section),
    };
  };
}
