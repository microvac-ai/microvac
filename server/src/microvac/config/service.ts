import type {
  MicrovacConfigActor,
  MicrovacConfigChange,
  MicrovacConfigDescription,
  MicrovacConfigKey,
  MicrovacConfigOrigin,
  MicrovacConfigReadResult,
  MicrovacConfigWriteResult,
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
  type InstanceSection,
} from "./catalog.js";
import type { ConfigJournal, NewConfigChange } from "./journal.js";

/**
 * The config tools' service (ADR 0013): `describe`, `read`, `set` and
 * `undo` over the configuration catalog. Every write, from the settings
 * screens, an agent or an MCP client, goes through it and lands in the
 * configuration journal.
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
    for (const plugin of this.plugins()?.list() ?? []) keys.push(...pluginKeys(plugin));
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

  /** Writes `value` to `key` and journals the change. */
  async set(
    key: string,
    value: unknown,
    context: ConfigWriteContext & { undoOf?: number | null },
  ): Promise<MicrovacConfigWriteResult> {
    const entry = await this.key(key);
    if (entry.secret) {
      throw unprocessable(`"${key}" is a secret: paste its value in Microvac, it never goes through the config tools`, {
        code: "config_secret",
      });
    }
    const parsed = parseKey(key)!;
    const journal = this.journal();
    let before: MicrovacConfigKey[];
    let after: MicrovacConfigKey[];
    if (parsed.kind === "instance") {
      this.assertInstanceWritable(parsed.section, parsed.field);
      const patch = { [parsed.field]: value };
      const check = INSTANCE_SECTION_SCHEMAS[parsed.section].safeParse(patch);
      if (!check.success) {
        throw unprocessable(`Invalid value for "${key}"`, {
          code: "config_value_invalid",
          issues: check.error.issues.map((issue) => issue.message),
        });
      }
      const previous = await this.deps.instance.get(parsed.section);
      const next = await this.deps.instance.update(parsed.section, check.data as Record<string, unknown>);
      before = instanceKeys(parsed.section, previous).filter((candidate) => candidate.key === key);
      after = instanceKeys(parsed.section, next).filter((candidate) => candidate.key === key);
    } else {
      const settings = this.runningPlugins();
      this.assertPluginsWritable();
      const previous = settings.get(parsed.pluginId);
      let next: MicrovacPluginSettings;
      try {
        if (parsed.kind === "plugin-disabled") {
          if (typeof value !== "boolean") {
            throw unprocessable(`"${key}" takes true or false`, { code: "config_value_invalid", issues: ["expected a boolean"] });
          }
          next = await settings.setDisabled(parsed.pluginId, value);
        } else {
          const config = setAt(settings.fileConfig(parsed.pluginId), parsed.path, value === null ? undefined : value);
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
