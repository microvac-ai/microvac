import { readJsonFile, SerialQueue, writePrivateJsonFile } from "./json-file.js";

/**
 * Who holds Configure Microvac (ADR 0013): agents a human granted it to from
 * the settings screen, plus agents a plugin says hold it implicitly (Daneel).
 * Kept in a private file next to `microvac.yml`.
 */

export const CONFIG_GRANTS_FILENAME = "microvac-config-grants.json";

export interface StoredGrant {
  agentId: string;
  companyId: string;
  grantedByUserId: string;
  at: string;
}

/** Says whether an agent holds the permission without a grant. */
export type ImplicitHolder = (agent: { agentId: string; companyId: string }) => Promise<boolean>;

export class ConfigGrants {
  private data: StoredGrant[] | null = null;
  private readonly queue = new SerialQueue();
  private readonly implicitHolders = new Set<ImplicitHolder>();

  constructor(
    readonly filename: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Registers an implicit holder (the Daneel plugin); returns the disposer. */
  addImplicitHolder(holder: ImplicitHolder): () => void {
    this.implicitHolders.add(holder);
    return () => this.implicitHolders.delete(holder);
  }

  async list(): Promise<StoredGrant[]> {
    await this.queue.idle();
    return [...(await this.load())];
  }

  async isImplicit(agent: { agentId: string; companyId: string }): Promise<boolean> {
    for (const holder of this.implicitHolders) {
      if (await holder(agent)) return true;
    }
    return false;
  }

  /** Whether the agent may use the config tools. */
  async holds(agent: { agentId: string; companyId: string }): Promise<boolean> {
    const grants = await this.list();
    if (grants.some((grant) => grant.agentId === agent.agentId && grant.companyId === agent.companyId)) return true;
    return this.isImplicit(agent);
  }

  /** Grants or revokes; resolves with whether anything changed. */
  set(agent: { agentId: string; companyId: string }, granted: boolean, userId: string): Promise<boolean> {
    return this.queue.run(async () => {
      const grants = await this.load();
      const index = grants.findIndex((grant) => grant.agentId === agent.agentId);
      if (granted === index >= 0) return false;
      const next = granted
        ? [...grants, { agentId: agent.agentId, companyId: agent.companyId, grantedByUserId: userId, at: this.now().toISOString() }]
        : grants.filter((_, position) => position !== index);
      await writePrivateJsonFile(this.filename, { grants: next });
      this.data = next;
      return true;
    });
  }

  private async load(): Promise<StoredGrant[]> {
    if (this.data) return this.data;
    const stored = await readJsonFile<{ grants?: unknown }>(this.filename);
    this.data = Array.isArray(stored?.grants)
      ? (stored.grants as StoredGrant[]).filter(
          (grant) => typeof grant?.agentId === "string" && typeof grant?.companyId === "string",
        )
      : [];
    return this.data;
  }
}
