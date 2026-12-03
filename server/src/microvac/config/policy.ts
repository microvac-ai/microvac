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
  /** Startup safety net: minutes a `config.json` change waits for a human to keep it; 0 = no window. */
  confirmWindowMinutes: number;
}

export const DEFAULT_CONFIG_POLICY: ConfigPolicy = { delegationMode: "confirm", confirmWindowMinutes: 15 };

/** Longest startup confirmation window: one day, like a configuration confirmation. */
export const MAX_CONFIRM_WINDOW_MINUTES = 24 * 60;

export interface PolicyField<K extends keyof ConfigPolicy = keyof ConfigPolicy> {
  field: K;
  title: string;
  description: string;
  type: "choice" | "number";
  /** Allowed values of a `choice`. */
  options?: readonly ConfigPolicy[K][];
  /** What a valid value looks like, for an error message. */
  hint: string;
  /** Validates a value; returns it typed, or null when invalid. */
  parse(value: unknown): ConfigPolicy[K] | null;
}

export const POLICY_FIELDS: { [K in keyof ConfigPolicy]: PolicyField<K> } = {
  delegationMode: {
    field: "delegationMode",
    title: "Delegation mode",
    description:
      "What happens to a delegated request, one that does not come straight from the instance admin (an issue assigned or commented by an agent, a run not woken by the admin): confirm asks a human before every write (default), refuse sends the requester to the admin, execute applies it like a direct request.",
    type: "choice",
    options: MICROVAC_DELEGATION_MODES,
    hint: `one of ${MICROVAC_DELEGATION_MODES.join(", ")}`,
    parse: (value) =>
      typeof value === "string" && (MICROVAC_DELEGATION_MODES as readonly string[]).includes(value)
        ? (value as MicrovacDelegationMode)
        : null,
  },
  confirmWindowMinutes: {
    field: "confirmWindowMinutes",
    title: "Startup safety net",
    description:
      "After a config.json change the server restarts; the new file must then be kept by an instance admin within this many minutes (Settings > Instance > Configuration changes), or the previous file is restored and the server restarted. 0 turns the window off; a server that does not come back healthy is restored all the same.",
    type: "number",
    hint: `a whole number of minutes from 0 to ${MAX_CONFIRM_WINDOW_MINUTES}`,
    parse: (value) =>
      typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_CONFIRM_WINDOW_MINUTES ? value : null,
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
    const delegationMode = POLICY_FIELDS.delegationMode.parse(stored.delegationMode);
    if (delegationMode !== null) policy.delegationMode = delegationMode;
    const confirmWindowMinutes = POLICY_FIELDS.confirmWindowMinutes.parse(stored.confirmWindowMinutes);
    if (confirmWindowMinutes !== null) policy.confirmWindowMinutes = confirmWindowMinutes;
    this.data = policy;
    return policy;
  }
}
