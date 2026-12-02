import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { generateVapidKeys, type PushSubscriptionJson, type VapidKeys } from "./web-push.js";

/**
 * The instance's push state, in a private JSON file next to `microvac.yml`
 * (mode 0600, like the instance's other secrets): the VAPID key pair,
 * generated on first use, and every browser subscription with the board user
 * it belongs to. A subscription is the user's own device; it grants nothing.
 */

export const PUSH_STORE_FILENAME = "microvac-push.json";

export interface StoredPushSubscription extends PushSubscriptionJson {
  userId: string;
  createdAt: string;
}

interface PushStoreFile {
  vapid?: VapidKeys;
  subscriptions: StoredPushSubscription[];
}

/** At most this many devices per user; the oldest is dropped first. */
export const MAX_SUBSCRIPTIONS_PER_USER = 20;

export class PushStore {
  private data: PushStoreFile | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly filename: string) {}

  /** The VAPID key pair; generated and saved the first time it is needed. */
  vapidKeys(): Promise<VapidKeys> {
    return this.mutate((data) => {
      data.vapid ??= generateVapidKeys();
      return data.vapid;
    });
  }

  /** Saves (or refreshes) a subscription for `userId`; an endpoint belongs to one user. */
  subscribe(userId: string, subscription: PushSubscriptionJson): Promise<void> {
    return this.mutate((data) => {
      const kept = data.subscriptions.filter((entry) => entry.endpoint !== subscription.endpoint);
      kept.push({ endpoint: subscription.endpoint, keys: subscription.keys, userId, createdAt: new Date().toISOString() });
      const mine = kept.filter((entry) => entry.userId === userId);
      const drop = new Set(mine.slice(0, Math.max(0, mine.length - MAX_SUBSCRIPTIONS_PER_USER)));
      data.subscriptions = kept.filter((entry) => !drop.has(entry));
    });
  }

  /** Removes `endpoint` if `userId` owns it (or for any owner when `userId` is null); true when it existed. */
  unsubscribe(endpoint: string, userId: string | null): Promise<boolean> {
    return this.mutate((data) => {
      const before = data.subscriptions.length;
      data.subscriptions = data.subscriptions.filter(
        (entry) => !(entry.endpoint === endpoint && (userId === null || entry.userId === userId)),
      );
      return data.subscriptions.length !== before;
    });
  }

  async subscriptionsOf(userIds: Iterable<string>): Promise<StoredPushSubscription[]> {
    const wanted = new Set(userIds);
    const data = await this.read();
    return data.subscriptions.filter((entry) => wanted.has(entry.userId));
  }

  async hasSubscription(userId: string, endpoint: string): Promise<boolean> {
    const data = await this.read();
    return data.subscriptions.some((entry) => entry.userId === userId && entry.endpoint === endpoint);
  }

  async subscriberIds(): Promise<Set<string>> {
    const data = await this.read();
    return new Set(data.subscriptions.map((entry) => entry.userId));
  }

  private async read(): Promise<PushStoreFile> {
    await this.queue;
    return this.load();
  }

  private async load(): Promise<PushStoreFile> {
    if (this.data) return this.data;
    try {
      const parsed = JSON.parse(await readFile(this.filename, "utf8")) as Partial<PushStoreFile>;
      this.data = { vapid: parsed.vapid, subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [] };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.data = { subscriptions: [] };
    }
    return this.data;
  }

  /** Serialized read-modify-write; the file is replaced atomically. */
  private mutate<T>(change: (data: PushStoreFile) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const data = await this.load();
      const before = JSON.stringify(data);
      const result = change(data);
      const after = JSON.stringify(data, null, 2);
      if (JSON.stringify(data) !== before) {
        await mkdir(path.dirname(this.filename), { recursive: true });
        const temp = `${this.filename}.${process.pid}.tmp`;
        await writeFile(temp, `${after}\n`, { mode: 0o600 });
        await chmod(temp, 0o600);
        await rename(temp, this.filename);
      }
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
