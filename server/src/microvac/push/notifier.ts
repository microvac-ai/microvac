import type { Context } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { and, eq, inArray, ne } from "drizzle-orm";
import { companies, companyMemberships, issues, type Db } from "@paperclipai/db";
import { BLOCK_REASON_AWAITING_HUMAN_ANSWER, type IssueBlockReason } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { subscribeAllCompanyLiveEvents } from "../../services/live-events.js";
import type { BlockReasonRegistry, BlockReasonSubject } from "../block-reasons/registry.js";
import { PushStore } from "./store.js";
import { buildPushRequest, sendPushRequest, type PushDelivery, type PushRequest } from "./web-push.js";

/**
 * Push notifications (ADR 0006): a Cordis plugin that tells a board user's
 * devices when one of the company's open issues enters a block reason that
 * needs a human. Block reasons are derived, never stored, so the plugin
 * watches them: it sweeps the issues having the configured reasons (on every
 * company live event, and on a timer as a safety net) and notifies the
 * (issue, reason) pairs that were not there on the previous sweep. The first
 * sweep after the plugin starts only records what is already there.
 */

export const PUSH_PLUGIN_NAME = "microvac/push-notifications";

/** The plugin's entry in `microvac.yml`; `reasons` is comma-separated so the settings screen can edit it. */
export interface PushNotificationsConfig {
  reasons: string;
  subject: string;
  sweepSeconds: number;
}

/** What the notifier runs with. */
export interface PushNotifierConfig {
  reasons: string[];
  subject: string;
  sweepSeconds: number;
}

export const Config: z<PushNotificationsConfig> = z.object({
  reasons: z
    .string()
    .default(BLOCK_REASON_AWAITING_HUMAN_ANSWER)
    .description(
      "Block reasons that notify the company's board users, comma-separated (e.g. awaiting_human_answer, agent_failed, blocked_by_child).",
    ),
  subject: z
    .string()
    .default("")
    .description("VAPID contact sent to push services: a mailto: or https: URL. Empty uses PAPERCLIP_PUBLIC_URL."),
  sweepSeconds: z
    .natural()
    .default(0)
    .description("Seconds between two sweeps on top of the ones live events trigger; 0 (default) keeps an idle server quiet."),
});

/** What the browser shows; `ui/public/sw.js` reads it. */
export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface PushIssue extends BlockReasonSubject {
  companyId: string;
  issuePrefix: string;
}

/** Where the notifier reads Paperclip data; the default reads the database. */
export interface PushSource {
  companyIds(): Promise<string[]>;
  issues(companyId: string, ids: string[]): Promise<PushIssue[]>;
  /** Board users who can read the company's issues. */
  recipients(companyId: string): Promise<string[]>;
}

type Registry = Pick<BlockReasonRegistry, "candidates" | "compute">;

export function parseReasons(value: string): string[] {
  return [...new Set(value.split(",").map((reason) => reason.trim()).filter(Boolean))];
}

export interface PushNotifierDeps {
  db: Db;
  registry: Registry;
  store: PushStore;
  config: PushNotifierConfig;
  source?: PushSource;
  send?: (request: PushRequest) => Promise<PushDelivery>;
}

let attachedDb: Db | null = null;
let attachedListeners: ((db: Db) => void)[] = [];
let activeNotifier: PushNotifier | null = null;

/** Called by the push routes with the server's database. */
export function attachPushDatabase(db: Db) {
  attachedDb = db;
  for (const listener of attachedListeners) listener(db);
}

/** The running notifier, or null when the plugin is not in `microvac.yml` or stopped. */
export function activePushNotifier(): PushNotifier | null {
  return activeNotifier;
}

export function databasePushSource(db: Db): PushSource {
  return {
    async companyIds() {
      const rows = await db.select({ id: companies.id }).from(companies).where(ne(companies.status, "archived"));
      return rows.map((row) => row.id);
    },
    async issues(companyId, ids) {
      if (ids.length === 0) return [];
      return db
        .select({
          id: issues.id,
          status: issues.status,
          parentId: issues.parentId,
          identifier: issues.identifier,
          title: issues.title,
          companyId: issues.companyId,
          issuePrefix: companies.issuePrefix,
        })
        .from(issues)
        .innerJoin(companies, eq(companies.id, issues.companyId))
        .where(and(eq(issues.companyId, companyId), inArray(issues.id, ids)));
    },
    async recipients(companyId) {
      const rows = await db
        .select({ userId: companyMemberships.principalId })
        .from(companyMemberships)
        .where(
          and(
            eq(companyMemberships.companyId, companyId),
            eq(companyMemberships.principalType, "user"),
            eq(companyMemberships.status, "active"),
          ),
        );
      return rows.map((row) => row.userId);
    },
  };
}

/**
 * A question waiting on a human opens its card on the Decisions page
 * (`docs/microvac/decisions.md`); any other reason opens the issue.
 */
export function notificationFor(issue: PushIssue, reason: IssueBlockReason): PushNotificationPayload {
  const ref = issue.identifier ?? issue.id;
  const interactionId = reason.detail?.interactionId;
  return {
    title: `${ref}: ${reason.label}`,
    body: issue.title ?? "",
    url: interactionId
      ? `/${issue.issuePrefix}/decisions?card=${encodeURIComponent(`issue_thread_interaction:${interactionId}`)}`
      : `/${issue.issuePrefix}/issues/${encodeURIComponent(ref)}`,
    tag: `microvac-issue-${issue.id}`,
  };
}

export function vapidSubject(configured: string, env: NodeJS.ProcessEnv = process.env): string {
  const subject = configured.trim();
  if (subject) return subject;
  const publicUrl = env.PAPERCLIP_PUBLIC_URL?.trim();
  if (publicUrl && /^https:\/\//i.test(publicUrl)) return new URL(publicUrl).origin;
  return "mailto:push@microvac.invalid";
}

export class PushNotifier {
  /** Per company, the `issueId reasonId` pairs seen on the last sweep; absent until the first sweep. */
  private readonly seen = new Map<string, Set<string>>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly source: PushSource;
  private readonly send: (request: PushRequest) => Promise<PushDelivery>;

  constructor(private readonly deps: PushNotifierDeps) {
    this.source = deps.source ?? databasePushSource(deps.db);
    this.send = deps.send ?? ((request) => sendPushRequest(request));
  }

  get store(): PushStore {
    return this.deps.store;
  }

  get reasons(): string[] {
    return this.deps.config.reasons;
  }

  /** Sweeps every company. Without any subscription it forgets what it saw and touches no database. */
  async sweep(): Promise<void> {
    if ((await this.deps.store.subscriberIds()).size === 0) {
      this.seen.clear();
      return;
    }
    for (const companyId of await this.source.companyIds()) await this.sweepCompany(companyId);
  }

  /** One sweep at a time per company; a sweep asked while one runs waits for it, then runs. */
  sweepCompany(companyId: string): Promise<void> {
    const previous = this.running.get(companyId) ?? Promise.resolve();
    const next = previous.then(() => this.sweepOnce(companyId)).catch((error: unknown) => {
      logger.warn({ err: error, companyId }, "microvac push sweep failed");
    });
    this.running.set(companyId, next);
    void next.then(() => {
      if (this.running.get(companyId) === next) this.running.delete(companyId);
    });
    return next;
  }

  private async sweepOnce(companyId: string): Promise<void> {
    if ((await this.deps.store.subscriberIds()).size === 0) {
      this.seen.delete(companyId);
      return;
    }
    const request = { db: this.deps.db, companyId };
    const current = new Set<string>();
    for (const reasonId of this.reasons) {
      for (const issueId of await this.deps.registry.candidates([reasonId], request)) current.add(`${issueId} ${reasonId}`);
    }
    const before = this.seen.get(companyId);
    this.seen.set(companyId, current);
    if (!before) return;
    const entered = [...current].filter((key) => !before.has(key));
    if (entered.length === 0) return;

    const issueIds = [...new Set(entered.map((key) => key.split(" ")[0]!))];
    const rows = await this.source.issues(companyId, issueIds);
    const reasons = await this.deps.registry.compute(rows, request);
    const recipients = await this.source.recipients(companyId);
    if (recipients.length === 0) return;
    const subscriptions = await this.deps.store.subscriptionsOf(recipients);
    if (subscriptions.length === 0) return;

    for (const issue of rows) {
      // The issue's highest-priority reason among the ones that notify, if it still has one.
      const reason = (reasons.get(issue.id) ?? []).find(
        (candidate) => this.reasons.includes(candidate.id) && entered.includes(`${issue.id} ${candidate.id}`),
      );
      if (!reason) continue;
      await this.deliver(subscriptions, notificationFor(issue, reason));
    }
  }

  /** Sends `payload` to the company's board users who subscribed (a plugin's alert, e.g. sales quotas). */
  async notifyCompany(companyId: string, payload: PushNotificationPayload): Promise<number> {
    const recipients = await this.source.recipients(companyId);
    if (recipients.length === 0) return 0;
    const subscriptions = await this.deps.store.subscriptionsOf(recipients);
    if (subscriptions.length === 0) return 0;
    const outcomes = await this.deliver(subscriptions, payload);
    return outcomes.filter((outcome) => outcome !== "failed" && outcome !== "gone").length;
  }

  /** Sends `payload` to each subscription; drops the ones the push service says are gone. */
  async deliver(subscriptions: Awaited<ReturnType<PushStore["subscriptionsOf"]>>, payload: PushNotificationPayload) {
    const vapid = { subject: vapidSubject(this.deps.config.subject), keys: await this.deps.store.vapidKeys() };
    const outcomes = await Promise.all(
      subscriptions.map(async (subscription) => {
        try {
          const outcome = await this.send(buildPushRequest(subscription, payload, vapid, { topic: payload.tag.slice(-32) }));
          if (outcome === "gone") await this.deps.store.unsubscribe(subscription.endpoint, null);
          return outcome;
        } catch (error) {
          logger.warn({ err: error }, "microvac push delivery failed");
          return "failed" as const;
        }
      }),
    );
    return outcomes;
  }
}

/**
 * The Cordis plugin. `storeFile` is the private file holding the VAPID keys
 * and the subscriptions.
 */
export function pushNotificationsPlugin(storeFile: string) {
  return {
    name: PUSH_PLUGIN_NAME,
    Config,
    inject: ["blockReasons"],
    apply(ctx: Context, config: PushNotificationsConfig) {
      const store = new PushStore(storeFile);
      ctx.effect(() => {
        let stopped = false;
        let stop: (() => void) | undefined;
        const start = (db: Db) => {
          if (stopped || stop) return;
          const notifier = new PushNotifier({
            db,
            registry: ctx.blockReasons,
            store,
            config: { ...config, reasons: parseReasons(config.reasons) },
          });
          activeNotifier = notifier;
          void notifier.sweep();
          const timer = config.sweepSeconds > 0 ? setInterval(() => void notifier.sweep(), config.sweepSeconds * 1000) : undefined;
          timer?.unref?.();
          const pending = new Map<string, NodeJS.Timeout>();
          const unsubscribe = subscribeAllCompanyLiveEvents((event) => {
            if (event.type !== "activity.logged" && event.type !== "heartbeat.run.status") return;
            if (pending.has(event.companyId)) return;
            const debounce = setTimeout(() => {
              pending.delete(event.companyId);
              void notifier.sweepCompany(event.companyId);
            }, 1000);
            debounce.unref?.();
            pending.set(event.companyId, debounce);
          });
          stop = () => {
            clearInterval(timer);
            for (const debounce of pending.values()) clearTimeout(debounce);
            unsubscribe();
            if (activeNotifier === notifier) activeNotifier = null;
          };
        };
        if (attachedDb) start(attachedDb);
        else attachedListeners.push(start);
        return () => {
          stopped = true;
          attachedListeners = attachedListeners.filter((listener) => listener !== start);
          stop?.();
        };
      }, PUSH_PLUGIN_NAME);
    },
  };
}
