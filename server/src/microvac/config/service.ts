import type {
  MicrovacConfigActor,
  MicrovacConfigChange,
  MicrovacConfigConfirmation,
  MicrovacConfigDescription,
  MicrovacConfigKey,
  MicrovacConfigOrigin,
  MicrovacConfigReadResult,
  MicrovacConfigWriteResult,
  MicrovacConfirmationReason,
  MicrovacPluginSettings,
  PluginConfigNode,
} from "@paperclipai/shared";
import { conflict, forbidden, HttpError, notFound, unprocessable } from "../../errors.js";
import { PluginConfigInvalidError, PluginNotFoundError, type PluginSettings } from "../settings/plugin-settings.js";
import {
  INSTANCE_SECTION_SCHEMAS,
  instanceKeys,
  matchKeys,
  parseKey,
  pluginConfigKey,
  pluginKeys,
  policyKeys,
  riskOf,
  type InstanceSection,
  type ParsedKey,
} from "./catalog.js";
import type { ConfirmationDesk } from "./confirmations.js";
import type { ConfigJournal, NewConfigChange } from "./journal.js";
import { startupFileIssues, startupKeys } from "./startup-file.js";
import type { StartupRestarter } from "./startup-restart.js";
import { isPolicyField, POLICY_FIELDS, type ConfigPolicyStore, type PolicyField } from "./policy.js";

/**
 * The config tools' service (ADR 0013): `describe`, `read`, `set` and
 * `undo` over the configuration catalog. Every write, from the settings
 * screens, an agent or an MCP client, goes through it and lands in the
 * configuration journal.
 *
 * Guardrails (ADR 0014), decided here and not by the caller: a write by an
 * LLM caller (agent or MCP) that is risky, or delegated under the `confirm`
 * mode, waits for a human answer as a configuration confirmation; the
 * `refuse` mode turns delegated writes away; a secret answers with a link to
 * the field where a human pastes it. A human writing from the settings screen
 * is the confirmation.
 */

/** Reads and writes one section of the instance settings (the upstream service). */
export interface InstanceSettingsAccess {
  get(section: InstanceSection): Promise<Record<string, unknown>>;
  /** Applies `patch` and resolves with the whole section afterwards. */
  update(section: InstanceSection, patch: Record<string, unknown>): Promise<Record<string, unknown>>;
}

/** Who writes, and on what authority. */
export interface ConfigWriteContext {
  actor: MicrovacConfigActor;
  origin: MicrovacConfigOrigin;
  confirmationId?: string | null;
  /** Set when a human accepted the change: no new confirmation is asked. */
  confirmed?: boolean;
}

export interface ConfigServiceDeps {
  instance: InstanceSettingsAccess;
  plugins: () => PluginSettings | null;
  journal: () => ConfigJournal | null;
  /** The plugin's skill (`microvac.skill`), if it ships one. */
  pluginSkill?: (plugin: MicrovacPluginSettings) => string | null;
  /** Operator-hidden settings (`PAPERCLIP_HIDDEN_SETTINGS`): writes to them are refused. */
  hiddenSettings?: () => ReadonlySet<string>;
  /** Activity log of a write made through the service: which keys changed, never their values. */
  recordActivity?: (actor: MicrovacConfigActor, keys: string[]) => Promise<void>;
  /** Microvac policy settings (delegation mode). */
  policy?: () => ConfigPolicyStore | null;
  /** Pending changes waiting for a human answer. */
  confirmations?: () => ConfirmationDesk | null;
  /** Where a human pastes a secret's value. */
  secretLink?: (key: MicrovacConfigKey, actor: MicrovacConfigActor) => Promise<string>;
  /** The startup file `config.json` and its safety net; absent where the file is not the instance's (cloud). */
  startup?: () => StartupRestarter | null;
  /** Reports a startup file the catalog cannot read. */
  warn?: (message: string, error: unknown) => void;
}

/** Where a plugin's settings are, relative to the UI root. */
export function pluginSettingsPath(pluginId: string): string {
  return `/company/settings/instance/cordis-plugins?plugin=${encodeURIComponent(pluginId)}`;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

const UNSAFE_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);

/**
 * A copy of `record` with `value` under `path` (removed when undefined). A
 * segment that could reach an object prototype is refused.
 */
export function setAt(record: Record<string, unknown>, path: string[], value: unknown): Record<string, unknown> {
  const [segment, ...rest] = path;
  if (segment === undefined) return record;
  if (UNSAFE_SEGMENTS.has(segment)) {
    throw unprocessable(`Invalid configuration path segment "${segment}"`, { code: "config_key_invalid" });
  }
  const copy: Record<string, unknown> = { ...record };
  if (rest.length === 0) {
    if (value === undefined) delete copy[segment];
    else copy[segment] = value;
    return copy;
  }
  const child = Object.hasOwn(record, segment) ? record[segment] : undefined;
  const base = child && typeof child === "object" && !Array.isArray(child) ? (child as Record<string, unknown>) : {};
  copy[segment] = setAt(base, rest, value);
  return copy;
}

/** Journal entries for the keys whose value differs between two snapshots of the same keys. */
export function diffKeys(
  before: MicrovacConfigKey[],
  after: MicrovacConfigKey[],
  context: ConfigWriteContext & { undoOf?: number | null; secretsSent?: ReadonlySet<string> },
): NewConfigChange[] {
  const previous = new Map(before.map((key) => [key.key, key]));
  const changes: NewConfigChange[] = [];
  const base = {
    actor: context.actor,
    origin: context.origin,
    confirmationId: context.confirmationId ?? null,
    undoOf: context.undoOf ?? null,
  };
  for (const key of after) {
    const old = previous.get(key.key);
    if (key.secret) {
      const sent = context.secretsSent?.has(key.key) ?? false;
      if (old?.value === key.value && !(sent && key.value === "set")) continue;
      changes.push({
        ...base,
        key: key.key,
        scope: key.scope,
        before: null,
        after: null,
        secretChange: key.value === "set" ? "set" : "cleared",
        undoable: false,
      });
      continue;
    }
    if (old && sameJson(old.value, key.value)) continue;
    changes.push({ ...base, key: key.key, scope: key.scope, before: old?.value ?? null, after: key.value, undoable: true });
  }
  return changes;
}

/** Keys of the secret fields `config` sends with a value (a save that leaves a secret empty keeps it). */
export function secretsSentIn(plugin: MicrovacPluginSettings, config: Record<string, unknown>): Set<string> {
  const sent = new Set<string>();
  const walk = (node: PluginConfigNode, value: unknown, path: string[]) => {
    if (node.secret && path.length > 0) {
      if (value !== undefined && value !== null && value !== "") sent.add(pluginConfigKey(plugin.id, path.join(".")));
      return;
    }
    if (node.type !== "object" || !value || typeof value !== "object") return;
    for (const field of node.fields) walk(field.node, (value as Record<string, unknown>)[field.key], [...path, field.key]);
  };
  if (plugin.schema) walk(plugin.schema, config, []);
  return sent;
}

/**
 * Journals a plugin change made outside `set` (a whole config saved from the
 * settings screen, a disable or enable); nothing when no journal runs.
 */
export function journalPluginWrite(
  journal: ConfigJournal | null,
  before: MicrovacPluginSettings,
  after: MicrovacPluginSettings,
  context: ConfigWriteContext & { secretsSent?: ReadonlySet<string> },
): Promise<MicrovacConfigChange[]> {
  if (!journal) return Promise.resolve([]);
  return journal.append(diffKeys(pluginKeys(before), pluginKeys(after), context));
}

export class ConfigService {
  constructor(private readonly deps: ConfigServiceDeps) {}

  private plugins(): PluginSettings | null {
    return this.deps.plugins();
  }

  private journal(): ConfigJournal {
    const journal = this.deps.journal();
    if (!journal) throw new HttpError(503, "The Microvac kernel is not running");
    return journal;
  }

  private hidden(): ReadonlySet<string> {
    return this.deps.hiddenSettings?.() ?? new Set();
  }

  /** Every key of the catalog, with its current value. */
  async catalog(): Promise<MicrovacConfigKey[]> {
    const [general, experimental] = await Promise.all([
      this.deps.instance.get("general"),
      this.deps.instance.get("experimental"),
    ]);
    const keys = [...instanceKeys("general", general), ...instanceKeys("experimental", experimental)];
    const policy = this.deps.policy?.();
    if (policy) keys.push(...policyKeys(await policy.get()));
    for (const plugin of this.plugins()?.list() ?? []) keys.push(...pluginKeys(plugin));
    const startup = this.deps.startup?.();
    if (startup) {
      try {
        keys.push(...startupKeys(await startup.file.read()));
      } catch (error) {
        this.deps.warn?.("config.json could not be read for the configuration catalog", error);
      }
    }
    return keys;
  }

  async describe(query?: string): Promise<MicrovacConfigDescription> {
    const keys = matchKeys(await this.catalog(), query);
    const pluginIds = new Set(keys.flatMap((key) => (key.pluginId ? [key.pluginId] : [])));
    const skills: MicrovacConfigDescription["skills"] = [];
    if (this.deps.pluginSkill) {
      for (const plugin of this.plugins()?.list() ?? []) {
        if (!pluginIds.has(plugin.id)) continue;
        const skill = this.deps.pluginSkill(plugin);
        if (skill) skills.push({ pluginId: plugin.id, pluginName: plugin.name, skill });
      }
    }
    return { keys, skills };
  }

  async read(keys: string[]): Promise<MicrovacConfigReadResult> {
    const catalog = new Map((await this.catalog()).map((key) => [key.key, key]));
    const values: Record<string, unknown> = {};
    const unknown: string[] = [];
    for (const key of keys) {
      const entry = catalog.get(key);
      if (entry) values[key] = entry.value;
      else unknown.push(key);
    }
    return { values, unknown };
  }

  /** The catalog entry of `key`; 404 when the catalog does not list it. */
  async key(key: string): Promise<MicrovacConfigKey> {
    const entry = (await this.catalog()).find((candidate) => candidate.key === key);
    if (!entry) throw notFound(`Unknown configuration key "${key}"`, { code: "config_key_unknown" });
    return entry;
  }

  /**
   * Writes `value` to `key` and journals the change, or holds it as a
   * configuration confirmation, or answers with the link where a human sets
   * a secret.
   */
  async set(
    key: string,
    value: unknown,
    context: ConfigWriteContext & { undoOf?: number | null },
  ): Promise<MicrovacConfigWriteResult> {
    const entry = await this.key(key);
    if (entry.secret && entry.scope === "startup") {
      throw forbidden(`${key} is a secret of config.json: an instance admin sets it in the file or with \`microvac configure\``, {
        code: "config_secret_manual",
      });
    }
    if (entry.secret) {
      const url = this.deps.secretLink
        ? await this.deps.secretLink(entry, context.actor)
        : pluginSettingsPath(entry.pluginId ?? "");
      return { status: "secret_link", changes: [], key: entry, url };
    }
    const parsed = parseKey(key)!;
    const checked = this.validate(parsed, key, value);
    if (!context.confirmed) {
      const reason = await this.confirmationReason(entry, checked, context);
      if (reason) {
        const confirmation = await this.desk().request({
          key: entry,
          value: checked,
          reason,
          actor: context.actor,
          origin: context.origin,
          undoOf: context.undoOf ?? null,
        });
        return { status: "pending", changes: [], key: entry, confirmation };
      }
    }
    const journal = this.journal();
    let before: MicrovacConfigKey[];
    let after: MicrovacConfigKey[];
    if (parsed.kind === "instance") {
      this.assertInstanceWritable(parsed.section, parsed.field);
      const previous = await this.deps.instance.get(parsed.section);
      const next = await this.deps.instance.update(parsed.section, { [parsed.field]: checked });
      before = instanceKeys(parsed.section, previous).filter((candidate) => candidate.key === key);
      after = instanceKeys(parsed.section, next).filter((candidate) => candidate.key === key);
    } else if (parsed.kind === "startup") {
      const { status, changes, after: written } = await this.writeStartup([{ key, path: parsed.path, value: checked }], context);
      return { status, changes, key: written[0] ?? entry };
    } else if (parsed.kind === "policy") {
      const store = this.policyStore();
      const previous = await store.get();
      const next = await store.set(parsed.field as keyof typeof previous, checked as never);
      before = policyKeys(previous).filter((candidate) => candidate.key === key);
      after = policyKeys(next).filter((candidate) => candidate.key === key);
    } else {
      const settings = this.runningPlugins();
      this.assertPluginsWritable();
      const previous = settings.get(parsed.pluginId);
      let next: MicrovacPluginSettings;
      try {
        if (parsed.kind === "plugin-disabled") {
          next = await settings.setDisabled(parsed.pluginId, checked as boolean);
        } else {
          const config = setAt(settings.fileConfig(parsed.pluginId), parsed.path, checked === null ? undefined : checked);
          next = await settings.update(parsed.pluginId, config);
        }
      } catch (error) {
        if (error instanceof PluginNotFoundError) throw notFound(error.message);
        if (error instanceof PluginConfigInvalidError) {
          throw unprocessable(error.message, { code: "config_value_invalid", issues: error.issues });
        }
        throw error;
      }
      before = pluginKeys(previous).filter((candidate) => candidate.key === key);
      after = pluginKeys(next).filter((candidate) => candidate.key === key);
    }
    const changes = await journal.append(diffKeys(before, after, context));
    if (changes.length > 0) await this.deps.recordActivity?.(context.actor, changes.map((change) => change.key));
    return { status: changes.length > 0 ? "applied" : "unchanged", changes, key: after[0] ?? entry };
  }

  /**
   * Writes several `config.json` keys as one change: one file write, one
   * restart under the startup safety net, one journal entry per key. For a
   * human instance admin saving a settings screen, which is the confirmation
   * itself (ADR 0014, slice 2); never for an agent.
   */
  async setStartupKeys(
    entries: Array<{ key: string; value: unknown }>,
    context: ConfigWriteContext,
  ): Promise<{ status: "applied" | "unchanged"; changes: MicrovacConfigChange[] }> {
    if (context.actor.type !== "user") {
      throw forbidden("Only a human instance admin changes several config.json keys at once", { code: "config_startup_human_only" });
    }
    const writes: Array<{ key: string; path: string[]; value: unknown }> = [];
    for (const { key, value } of entries) {
      const entry = await this.key(key);
      const parsed = parseKey(key);
      if (parsed?.kind !== "startup" || entry.secret) {
        throw unprocessable(`"${key}" is not a setting of config.json this screen writes`, { code: "config_value_invalid" });
      }
      writes.push({ key, path: parsed.path, value: this.validate(parsed, key, value) });
    }
    if (writes.length === 0) return { status: "unchanged", changes: [] };
    const { status, changes } = await this.writeStartup(writes, context);
    return { status, changes };
  }

  /** Writes `config.json` once with every value of `writes`, then restarts under the safety net. */
  private async writeStartup(
    writes: Array<{ key: string; path: string[]; value: unknown }>,
    context: ConfigWriteContext & { undoOf?: number | null },
  ): Promise<{ status: "applied" | "unchanged"; changes: MicrovacConfigChange[]; after: MicrovacConfigKey[] }> {
    const journal = this.journal();
    const restarter = this.startupRestarter();
    await restarter.assertIdle();
    const previous = await restarter.file.read();
    let next = previous;
    for (const write of writes) next = setAt(next, write.path, write.value === null ? undefined : write.value);
    const meta = previous.$meta;
    if (meta && typeof meta === "object" && !Array.isArray(meta)) {
      next = { ...next, $meta: { ...(meta as Record<string, unknown>), updatedAt: new Date().toISOString() } };
    }
    const keys = new Set(writes.map((write) => write.key));
    const issues = startupFileIssues(next);
    if (issues.length > 0) {
      const label = writes.length === 1 ? `"${writes[0]!.key}"` : writes.map((write) => `"${write.key}"`).join(", ");
      throw unprocessable(`Invalid value for ${label}`, { code: "config_value_invalid", issues });
    }
    const before = startupKeys(previous).filter((candidate) => keys.has(candidate.key));
    const after = startupKeys(next).filter((candidate) => keys.has(candidate.key));
    const changed = after.filter((candidate) => !sameJson(before.find((old) => old.key === candidate.key)?.value, candidate.value));
    if (changed.length === 0) return { status: "unchanged", changes: [], after };
    const write = await restarter.write(next, changed.map((candidate) => candidate.key));
    const changes = await journal.append(diffKeys(before, after, context));
    await write.record(changes);
    if (changes.length > 0) await this.deps.recordActivity?.(context.actor, changes.map((change) => change.key));
    return { status: "applied", changes, after };
  }

  /**
   * Applies the confirmations humans answered, closes the refused and
   * expired ones. A change applies with the asker as actor and the
   * confirmation id in the journal.
   */
  settleConfirmations(): Promise<void> {
    const desk = this.deps.confirmations?.();
    if (!desk) return Promise.resolve();
    return desk.settle(async (confirmation) => {
      const result = await this.set(confirmation.key, confirmation.value, {
        actor: confirmation.actor,
        origin: confirmation.origin,
        confirmationId: confirmation.id,
        undoOf: confirmation.undoOf,
        confirmed: true,
      });
      return result.changes.map((change) => change.number);
    });
  }

  /** One configuration confirmation, or null. */
  confirmation(id: string): Promise<MicrovacConfigConfirmation | null> {
    return this.desk().get(id);
  }

  /** Configuration confirmations, newest first. */
  confirmationList(options: { status?: MicrovacConfigConfirmation["status"]; limit?: number } = {}) {
    return this.desk().list(options);
  }

  /**
   * Why a write must wait for a human, or null when it applies at once.
   * Throws when the delegation mode refuses it.
   */
  private async confirmationReason(
    entry: MicrovacConfigKey,
    value: unknown,
    context: ConfigWriteContext,
  ): Promise<MicrovacConfirmationReason | null> {
    if (context.actor.type === "user" || context.actor.type === "system") return null;
    if (context.origin === "delegated") {
      const mode = (await this.policyStore().get()).delegationMode;
      if (mode === "refuse") {
        throw forbidden(
          "Delegated configuration requests are refused on this instance: ask the instance admin to make the change",
          { code: "config_delegation_refused" },
        );
      }
      if (mode === "confirm") return "delegated";
    }
    return riskOf(entry, value) === "risky" ? "risky" : null;
  }

  /** The value to write, checked against the key's type; 422 when invalid. */
  private validate(parsed: ParsedKey, key: string, value: unknown): unknown {
    const invalid = (issues: string[]) => unprocessable(`Invalid value for "${key}"`, { code: "config_value_invalid", issues });
    if (parsed.kind === "instance") {
      const check = INSTANCE_SECTION_SCHEMAS[parsed.section].safeParse({ [parsed.field]: value });
      if (!check.success) throw invalid(check.error.issues.map((issue) => issue.message));
      return (check.data as Record<string, unknown>)[parsed.field];
    }
    if (parsed.kind === "policy") {
      const field: PolicyField | null = isPolicyField(parsed.field) ? POLICY_FIELDS[parsed.field] : null;
      const checked = field?.parse(value) ?? null;
      if (checked === null) throw invalid([field ? `expected ${field.hint}` : "unknown policy setting"]);
      return checked;
    }
    if (parsed.kind === "plugin-disabled" && typeof value !== "boolean") {
      throw unprocessable(`"${key}" takes true or false`, { code: "config_value_invalid", issues: ["expected a boolean"] });
    }
    return value;
  }

  /** Restores the value change `number` replaced; the undo is a journal entry of its own. */
  async undo(number: number, context: ConfigWriteContext): Promise<MicrovacConfigWriteResult> {
    const change = await this.journal().get(number);
    if (!change) throw notFound(`No configuration change number ${number}`, { code: "config_change_unknown" });
    if (!change.undoable) {
      throw conflict(`Change ${number} cannot be undone: a secret's previous value is never kept`, {
        code: "config_change_not_undoable",
      });
    }
    return this.set(change.key, change.before, { ...context, undoOf: number });
  }

  /** Journal entries, newest first. */
  history(options: { limit?: number; before?: number } = {}): Promise<MicrovacConfigChange[]> {
    return this.journal().list(options);
  }

  private desk(): ConfirmationDesk {
    const desk = this.deps.confirmations?.();
    if (!desk) throw new HttpError(503, "Configuration confirmations are not available: the Microvac kernel is not running");
    return desk;
  }

  private policyStore(): ConfigPolicyStore {
    const store = this.deps.policy?.();
    if (!store) throw new HttpError(503, "The Microvac kernel is not running");
    return store;
  }

  /** The `config.json` this server restarts under the safety net, or null when it manages none. */
  startupFile(): StartupRestarter["file"] | null {
    return this.deps.startup?.()?.file ?? null;
  }

  private startupRestarter(): StartupRestarter {
    const restarter = this.deps.startup?.();
    if (!restarter) throw forbidden("config.json is not managed by this server", { code: "startup_file_unavailable" });
    return restarter;
  }

  /** The last `config.json` change and its safety net. */
  startupStatus() {
    const restarter = this.deps.startup?.();
    return restarter ? restarter.status() : Promise.resolve({ change: null });
  }

  /** An instance admin keeps the new `config.json`, or asks for the previous one back. */
  decideStartup(value: "keep" | "restore", by: string) {
    return this.startupRestarter().decide(value, by);
  }

  private runningPlugins(): PluginSettings {
    const settings = this.plugins();
    if (!settings) throw new HttpError(503, "The Microvac kernel is not running");
    return settings;
  }

  private assertInstanceWritable(section: InstanceSection, field: string): void {
    const hidden = this.hidden();
    if (hidden.has(`instance.${section}`) || hidden.has(`instance.${section}.${field}`)) {
      throw forbidden(`${field} is managed by the hosting operator on this instance`, { code: "settings_operator_managed" });
    }
  }

  private assertPluginsWritable(): void {
    if (this.hidden().has("instance.cordis-plugins")) {
      throw forbidden("Cordis plugin settings are managed by the hosting operator on this instance", {
        code: "settings_operator_managed",
      });
    }
  }
}
