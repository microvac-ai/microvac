import { MICROVAC_DELEGATION_MODES, type MicrovacDelegationMode } from "@paperclipai/shared";
import { readJsonFile, SerialQueue, writePrivateJsonFile } from "./json-file.js";

/**
 * Microvac policy settings (ADR 0014): the guardrails of the config tools.
 * They are instance settings kept in a private file next to `microvac.yml`,
 * listed in the configuration catalog as `microvac.<field>`, and every change
 * to them is risky.
 */

export const CONFIG_POLICY_FILENAME = "microvac-config-policy.json";

export interface ConfigPolicy {
  /** What happens to a delegated request. */
  delegationMode: MicrovacDelegationMode;
}

export const DEFAULT_CONFIG_POLICY: ConfigPolicy = { delegationMode: "confirm" };

export interface PolicyField<K extends keyof ConfigPolicy = keyof ConfigPolicy> {
  field: K;
  title: string;
  description: string;
  options: readonly ConfigPolicy[K][];
  /** Validates a value; returns it typed, or null when invalid. */
  parse(value: unknown): ConfigPolicy[K] | null;
}

export const POLICY_FIELDS: Record<keyof ConfigPolicy, PolicyField> = {
  delegationMode: {
    field: "delegationMode",
    title: "Delegation mode",
    description:
      "What happens to a delegated request, one that does not come straight from the instance admin (an issue assigned or commented by an agent, a run not woken by the admin): confirm asks a human before every write (default), refuse sends the requester to the admin, execute applies it like a direct request.",
    options: MICROVAC_DELEGATION_MODES,
    parse: (value) =>
      typeof value === "string" && (MICROVAC_DELEGATION_MODES as readonly string[]).includes(value)
        ? (value as MicrovacDelegationMode)
        : null,
  },
};

export function isPolicyField(field: string): field is keyof ConfigPolicy {
  return Object.hasOwn(POLICY_FIELDS, field);
}

export class ConfigPolicyStore {
  private data: ConfigPolicy | null = null;
  private readonly queue = new SerialQueue();

  constructor(readonly filename: string) {}

  async get(): Promise<ConfigPolicy> {
    await this.queue.idle();
    return { ...(await this.load()) };
  }

  /** Writes one field; resolves with the whole policy afterwards. */
  set<K extends keyof ConfigPolicy>(field: K, value: ConfigPolicy[K]): Promise<ConfigPolicy> {
    return this.queue.run(async () => {
      const next = { ...(await this.load()), [field]: value };
      await writePrivateJsonFile(this.filename, next);
      this.data = next;
      return { ...next };
    });
  }

  private async load(): Promise<ConfigPolicy> {
    if (this.data) return this.data;
    const stored = (await readJsonFile<Partial<ConfigPolicy>>(this.filename)) ?? {};
    const policy = { ...DEFAULT_CONFIG_POLICY };
    for (const field of Object.keys(POLICY_FIELDS) as (keyof ConfigPolicy)[]) {
      const parsed = POLICY_FIELDS[field].parse(stored[field]);
      if (parsed !== null) policy[field] = parsed;
    }
    this.data = policy;
    return policy;
  }
}
