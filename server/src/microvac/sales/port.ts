import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { Context, Service } from "@deepseek-ai/cordis";
import { and, count, eq, gte } from "drizzle-orm";
import { heartbeatRuns, issues, type Db } from "@paperclipai/db";
import { logActivity, publishActivity, type ActivityPublication } from "../../services/activity-log.js";
import { assetService } from "../../services/assets.js";
import { issueThreadInteractionService } from "../../services/issue-thread-interactions.js";
import { issueService } from "../../services/issues.js";
import { secretService } from "../../services/secrets.js";
import type { StorageService } from "../../storage/types.js";
import { logger } from "../../middleware/logger.js";
import { activePushNotifier } from "../push/notifier.js";

/**
 * The server side of the `sales` plugin (Microvac ADR 0022). The plugin owns
 * the sales domain (`@microvac/plugin-sales`: mandate guard, quotas,
 * attribution, publication) and builds its desk over this port: a private
 * state file, the company vault, native decision cards, run counts, assets
 * and system comments. While the plugin runs it serves its desk here, and the
 * sales routes call it; without the plugin they answer 404.
 */

export const SALES_STORE_FILENAME = "microvac-sales.json";

/** Largest video asset the publication tool uploads (a Short is far smaller). */
export const MAX_VIDEO_BYTES = 256 * 1024 * 1024;

/** The plugin's per-company state; its shape belongs to the plugin. */
export type SalesState = Record<string, unknown>;

export interface SalesCard {
  key: string;
  title: string;
  prompt: string;
  details: string;
  acceptLabel: string;
  rejectLabel: string;
}

/** What the plugin's desk needs from the server (`SalesPort` in `desk.js`). */
export interface SalesPort {
  read(companyId: string): Promise<SalesState | null>;
  update(companyId: string, change: (state: never) => unknown): Promise<unknown>;
  secret(companyId: string, name: string): Promise<string | null>;
  hasSecret(companyId: string, name: string): Promise<boolean>;
  createConfirmation(companyId: string, issueId: string, card: SalesCard): Promise<{ id: string }>;
  card(interactionId: string): Promise<{ status: string; outcome: string | null } | null>;
  issueExists(companyId: string, issueId: string): Promise<boolean>;
  comment(companyId: string, issueId: string, body: string): Promise<void>;
  notify(companyId: string, title: string, body: string): Promise<void>;
  runsSince(companyId: string, agentId: string, since: Date): Promise<number>;
  readAsset(companyId: string, assetId: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  newId(): string;
  fetch: typeof fetch;
  now(): Date;
}

export type SalesActor = { type: "agent"; agentId: string } | { type: "board"; userId: string };

/** The desk the plugin serves (`SalesDesk` in `desk.js`), as the routes call it. */
export interface SalesDeskApi {
  overview(companyId: string, options?: { refresh?: boolean }): Promise<unknown>;
  saveSettings(companyId: string, settings: { products: unknown[]; quotas: unknown }): Promise<unknown>;
  createMandate(companyId: string, input: Record<string, unknown>): Promise<{ id: string } & Record<string, unknown>>;
  submitMandate(companyId: string, mandateId: string, issueId: string): Promise<Record<string, unknown>>;
  endMandate(companyId: string, mandateId: string): Promise<Record<string, unknown>>;
  reserveVoice(companyId: string, characters: number): Promise<unknown>;
  publish(companyId: string, actor: SalesActor, input: Record<string, unknown>): Promise<Record<string, unknown>>;
}

/** The plugin's per-company state, in a private JSON file next to `microvac.yml`. */
export class SalesStateStore {
  private data: { companies: Record<string, SalesState> } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly filename: string) {}

  async read(companyId: string): Promise<SalesState | null> {
    await this.queue;
    return (await this.load()).companies[companyId] ?? null;
  }

  /** Serialized read-modify-write, replaced atomically; a `change` that throws writes nothing. */
  update(companyId: string, change: (state: SalesState | null) => SalesState): Promise<SalesState> {
    const run = this.queue.then(async () => {
      const data = await this.load();
      const next = change(data.companies[companyId] ?? null);
      const written = { companies: { ...data.companies, [companyId]: next } };
      await mkdir(path.dirname(this.filename), { recursive: true });
      const temp = `${this.filename}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(written, null, 2)}\n`, { mode: 0o600 });
      await chmod(temp, 0o600);
      await rename(temp, this.filename);
      this.data = written;
      return next;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async load() {
    if (this.data) return this.data;
    try {
      const parsed = JSON.parse(await readFile(this.filename, "utf8")) as { companies?: unknown };
      const companies = parsed.companies && typeof parsed.companies === "object" ? (parsed.companies as Record<string, SalesState>) : {};
      this.data = { companies };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.data = { companies: {} };
    }
    return this.data;
  }
}

interface Attached {
  db: Db;
  storage: StorageService | null;
}

let attached: Attached | null = null;
let activeDesk: SalesDeskApi | null = null;

/** Gives the port its database and storage; the sales routes call it when mounted. */
export function attachSalesDatabase(db: Db, storage: StorageService | null): void {
  attached = { db, storage };
}

/** The desk of the running sales plugin, or null when it is not enabled. */
export function activeSalesDesk(): SalesDeskApi | null {
  return activeDesk;
}

/** Makes `desk` the served one until the returned function runs (the plugin's effect). */
export function serveSalesDesk(desk: SalesDeskApi): () => void {
  activeDesk = desk;
  return () => {
    if (activeDesk === desk) activeDesk = null;
  };
}

function need(): Attached {
  if (!attached) throw new Error("The sales port has no database yet");
  return attached;
}

async function readStream(stream: Readable, limit: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.byteLength;
    if (size > limit) {
      stream.destroy();
      throw new Error(`Video asset exceeds ${limit} bytes`);
    }
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** The port over the attached database, the vault and `store`. */
export function databaseSalesPort(store: SalesStateStore, access: () => Attached = need): SalesPort {
  return {
    read: (companyId) => store.read(companyId),
    update: (companyId, change) => store.update(companyId, (state) => change(state as never) as SalesState),
    async secret(companyId, name) {
      const secrets = secretService(access().db);
      const secret = await secrets.getByName(companyId, name);
      if (!secret) return null;
      const value = await secrets.resolveSecretValue(companyId, secret.id, "latest");
      return value || null;
    },
    async hasSecret(companyId, name) {
      return (await secretService(access().db).getByName(companyId, name)) !== null;
    },
    async createConfirmation(companyId, issueId, card) {
      const { db } = access();
      const issue = { id: issueId, companyId };
      const publications: ActivityPublication[] = [];
      const interaction = await issueThreadInteractionService(db).create(
        issue,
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
        { systemId: "sales" },
        {
          async afterInsertInTransaction(tx, row) {
            await logActivity(
              tx,
              {
                companyId: row.companyId,
                actorType: "system",
                actorId: "sales",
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
    async card(interactionId) {
      const row = await issueThreadInteractionService(access().db).getById(interactionId);
      if (!row) return null;
      const result = row.result as { outcome?: unknown } | null | undefined;
      return { status: row.status, outcome: typeof result?.outcome === "string" ? result.outcome : null };
    },
    async issueExists(companyId, issueId) {
      const rows = await access()
        .db.select({ id: issues.id })
        .from(issues)
        .where(and(eq(issues.id, issueId), eq(issues.companyId, companyId)));
      return rows.length > 0;
    },
    async comment(companyId, issueId, body) {
      const { db } = access();
      const comment = await issueService(db).addComment(issueId, body, {}, { authorType: "system" });
      await logActivity(db, {
        companyId,
        actorType: "system",
        actorId: "sales",
        action: "issue.comment_added",
        entityType: "issue",
        entityId: issueId,
        details: { commentId: comment.id, source: "sales.quota_alert" },
      });
    },
    async notify(companyId, title, body) {
      // A Microvac push to the board, when push notifications run; the comment stays the record.
      const notifier = activePushNotifier();
      if (!notifier) return;
      try {
        await notifier.notifyCompany(companyId, { title, body, url: "/sales", tag: `microvac-sales-quota-${companyId}` });
      } catch (error) {
        logger.warn({ err: error, companyId }, "microvac sales quota push failed");
      }
    },
    async runsSince(companyId, agentId, since) {
      const [row] = await access()
        .db.select({ value: count() })
        .from(heartbeatRuns)
        .where(and(eq(heartbeatRuns.companyId, companyId), eq(heartbeatRuns.agentId, agentId), gte(heartbeatRuns.createdAt, since)));
      return Number(row?.value ?? 0);
    },
    async readAsset(companyId, assetId) {
      const { db, storage } = access();
      if (!storage) return null;
      const asset = await assetService(db).getById(assetId);
      if (!asset || asset.companyId !== companyId) return null;
      if (asset.byteSize > MAX_VIDEO_BYTES) throw new Error(`Video asset exceeds ${MAX_VIDEO_BYTES} bytes`);
      const object = await storage.getObject(companyId, asset.objectKey);
      return { bytes: await readStream(object.stream, MAX_VIDEO_BYTES), contentType: asset.contentType };
    },
    newId: () => randomUUID(),
    fetch: (input, init) => globalThis.fetch(input, init),
    now: () => new Date(),
  };
}

declare module "@deepseek-ai/cordis" {
  interface Context {
    salesPort: SalesPortService;
  }
}

let portStore: SalesStateStore | null = null;

/** The `salesPort` service the sales plugin injects. */
export class SalesPortService extends Service {
  readonly port: SalesPort;

  constructor(ctx: Context) {
    super(ctx, "salesPort");
    if (!portStore) throw new Error("salesPortPlugin(store) must be called before the sales port starts");
    this.port = databaseSalesPort(portStore);
  }

  serve(desk: SalesDeskApi): () => void {
    return serveSalesDesk(desk);
  }
}

/** The `salesPort` service class, keeping the plugin's state in `store`. */
export function salesPortPlugin(store: SalesStateStore): typeof SalesPortService {
  portStore = store;
  return SalesPortService;
}
