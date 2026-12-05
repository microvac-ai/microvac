import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Per-company settings of the `task-routing` plugin, in a private JSON file
 * next to `microvac.yml` (like the push store): one entry per company id,
 * read and written only through company-scoped routes.
 */

export const TASK_ROUTING_STORE_FILENAME = "microvac-task-routing.json";

interface StoreFile {
  companies: Record<string, Record<string, unknown>>;
}

export class TaskRoutingSettingsStore {
  private data: StoreFile | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly filename: string) {}

  async get(companyId: string): Promise<Record<string, unknown> | null> {
    await this.queue;
    const data = await this.load();
    return data.companies[companyId] ?? null;
  }

  /** Ids of the companies whose routing is on; reads no database. */
  async enabledCompanyIds(): Promise<string[]> {
    await this.queue;
    const data = await this.load();
    return Object.entries(data.companies)
      .filter(([, settings]) => settings.enabled === true)
      .map(([companyId]) => companyId);
  }

  set(companyId: string, settings: Record<string, unknown>): Promise<void> {
    return this.mutate((data) => {
      data.companies[companyId] = settings;
    });
  }

  /** Replaces the given keys of a company's settings, keeping the others. */
  update(companyId: string, patch: Record<string, unknown>): Promise<void> {
    return this.mutate((data) => {
      data.companies[companyId] = { ...(data.companies[companyId] ?? {}), ...patch };
    });
  }

  /** Projects an agent is reserved to (ADR 0021); empty: any project. */
  async reservedProjects(companyId: string, agentId: string): Promise<string[]> {
    const reservations = (await this.get(companyId))?.reservations;
    const list = reservations && typeof reservations === "object" ? (reservations as Record<string, unknown>)[agentId] : null;
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  }

  setReservedProjects(companyId: string, agentId: string, projectIds: string[]): Promise<void> {
    return this.mutate((data) => {
      const current = data.companies[companyId] ?? {};
      const reservations = { ...((current.reservations as Record<string, string[]> | undefined) ?? {}) };
      if (projectIds.length > 0) reservations[agentId] = projectIds;
      else delete reservations[agentId];
      data.companies[companyId] = { ...current, reservations };
    });
  }

  private async load(): Promise<StoreFile> {
    if (this.data) return this.data;
    try {
      const parsed = JSON.parse(await readFile(this.filename, "utf8")) as Partial<StoreFile>;
      const companies = parsed.companies && typeof parsed.companies === "object" ? parsed.companies : {};
      this.data = { companies };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.data = { companies: {} };
    }
    return this.data;
  }

  /** Serialized read-modify-write; the file is replaced atomically. */
  private mutate(change: (data: StoreFile) => void): Promise<void> {
    const run = this.queue.then(async () => {
      const data = await this.load();
      change(data);
      await mkdir(path.dirname(this.filename), { recursive: true });
      const temp = `${this.filename}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
      await chmod(temp, 0o600);
      await rename(temp, this.filename);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

let active: TaskRoutingSettingsStore | null = null;

/** The kernel's store (set at kernel start), read by the settings routes. */
export function activeTaskRoutingStore(): TaskRoutingSettingsStore | null {
  return active;
}

/** Makes `store` the active one until the returned function runs. */
export function mountTaskRoutingStore(store: TaskRoutingSettingsStore): () => void {
  active = store;
  return () => {
    if (active === store) active = null;
  };
}
