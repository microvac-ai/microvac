import { readJsonFile, SerialQueue, writePrivateJsonFile } from "../config/json-file.js";

/**
 * Which agent is Daneel in each company (ADR 0013): one per company. Kept in
 * a private file next to `microvac.yml`, not in agent metadata, because an
 * agent able to edit metadata must not become Daneel and so gain Configure
 * Microvac.
 */

export const DANEEL_REGISTRY_FILENAME = "microvac-daneel.json";

export interface DaneelRecord {
  companyId: string;
  agentId: string;
  provisionedByUserId: string;
  at: string;
}

export class DaneelRegistry {
  private data: DaneelRecord[] | null = null;
  private readonly queue = new SerialQueue();

  constructor(
    readonly filename: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(): Promise<DaneelRecord[]> {
    await this.queue.idle();
    return [...(await this.load())];
  }

  async get(companyId: string): Promise<DaneelRecord | null> {
    return (await this.list()).find((record) => record.companyId === companyId) ?? null;
  }

  async isDaneel(agent: { agentId: string; companyId: string }): Promise<boolean> {
    const record = await this.get(agent.companyId);
    return record?.agentId === agent.agentId;
  }

  /** Records the company's Daneel, replacing the previous one. */
  set(companyId: string, agentId: string, userId: string): Promise<DaneelRecord> {
    return this.queue.run(async () => {
      const record: DaneelRecord = { companyId, agentId, provisionedByUserId: userId, at: this.now().toISOString() };
      const next = [...(await this.load()).filter((entry) => entry.companyId !== companyId), record];
      await writePrivateJsonFile(this.filename, { agents: next });
      this.data = next;
      return record;
    });
  }

  /** Forgets the company's Daneel; resolves with whether there was one. */
  clear(companyId: string): Promise<boolean> {
    return this.queue.run(async () => {
      const current = await this.load();
      const next = current.filter((entry) => entry.companyId !== companyId);
      if (next.length === current.length) return false;
      await writePrivateJsonFile(this.filename, { agents: next });
      this.data = next;
      return true;
    });
  }

  private async load(): Promise<DaneelRecord[]> {
    if (this.data) return this.data;
    const stored = await readJsonFile<{ agents?: unknown }>(this.filename);
    this.data = Array.isArray(stored?.agents)
      ? (stored.agents as DaneelRecord[]).filter(
          (record) => typeof record?.agentId === "string" && typeof record?.companyId === "string",
        )
      : [];
    return this.data;
  }
}
