import type { z } from "zod";
import {
  patchInstanceExperimentalSettingsSchema,
  patchInstanceGeneralSettingsSchema,
  type MicrovacConfigKey,
  type MicrovacConfigRisk,
  type MicrovacConfigValueType,
  type MicrovacPluginSettings,
  type PluginConfigNode,
  type PluginConfigScalarValue,
} from "@paperclipai/shared";
import {
  EXPERIMENTAL_SETTING_DESCRIPTORS,
  GENERAL_SETTING_DESCRIPTORS,
  type InstanceSettingDescriptor,
} from "./instance-descriptors.js";
import { DEFAULT_CONFIG_POLICY, POLICY_FIELDS, type ConfigPolicy, type PolicyField } from "./policy.js";

/**
 * The configuration catalog (ADR 0013): every key the config tools may read
 * or write, with its description, current value and risk class. Built on
 * demand from the instance settings schemas (with the descriptor file) and
 * from the config schemas of the plugins in `microvac.yml`.
 */

export type InstanceSection = "general" | "experimental";

export const INSTANCE_SECTION_SCHEMAS = {
  general: patchInstanceGeneralSettingsSchema,
  experimental: patchInstanceExperimentalSettingsSchema,
} as const;

const DESCRIPTORS: Record<InstanceSection, Record<string, InstanceSettingDescriptor>> = {
  general: GENERAL_SETTING_DESCRIPTORS,
  experimental: EXPERIMENTAL_SETTING_DESCRIPTORS,
};

/** Instance keys the catalog never lists: written by the server itself, or retired. */
const HIDDEN_INSTANCE_KEYS = new Set([
  "instance.general.executionMode",
  "instance.experimental.enableApps",
  "instance.experimental.enablePublicMcp",
  "instance.experimental.enableGitHubReviewBots",
  "instance.experimental.enableAwsConnector",
  "instance.experimental.enableMcpAggregators",
  "instance.experimental.enableRunnerPreviewIngress",
]);

export type ParsedKey =
  | { kind: "instance"; section: InstanceSection; field: string }
  | { kind: "policy"; field: string }
  | { kind: "plugin-config"; pluginId: string; path: string[] }
  | { kind: "plugin-disabled"; pluginId: string }
  | { kind: "startup"; path: string[] };

/** What a key id points at, or null when it has no known shape. */
export function parseKey(key: string): ParsedKey | null {
  const instance = /^instance\.(general|experimental)\.([A-Za-z0-9_]+)$/.exec(key);
  if (instance) return { kind: "instance", section: instance[1] as InstanceSection, field: instance[2]! };
  const policy = /^microvac\.([A-Za-z0-9_]+)$/.exec(key);
  if (policy) return { kind: "policy", field: policy[1]! };
  const startup = /^startup\.(.+)$/.exec(key);
  if (startup) return { kind: "startup", path: startup[1]!.split(".") };
  const plugin = /^plugins\.([^.]+)\.(disabled|config\.(.+))$/.exec(key);
  if (!plugin) return null;
  if (plugin[2] === "disabled") return { kind: "plugin-disabled", pluginId: plugin[1]! };
  return { kind: "plugin-config", pluginId: plugin[1]!, path: plugin[3]!.split(".") };
}

export function instanceKey(section: InstanceSection, field: string): string {
  return `instance.${section}.${field}`;
}

export function pluginConfigKey(pluginId: string, path: string): string {
  return `plugins.${pluginId}.config.${path}`;
}

export function pluginDisabledKey(pluginId: string): string {
  return `plugins.${pluginId}.disabled`;
}

interface ZodDefLike {
  type?: string;
  innerType?: ZodLike;
  in?: ZodLike;
  entries?: Record<string, unknown>;
  values?: unknown[];
}
interface ZodLike {
  _zod?: { def?: ZodDefLike };
}

/** Value type of a zod field, read structurally (zod 4). */
function zodType(schema: ZodLike): { type: MicrovacConfigValueType; options?: PluginConfigScalarValue[] } {
  let current: ZodLike | undefined = schema;
  for (let depth = 0; current && depth < 10; depth++) {
    const def: ZodDefLike = current._zod?.def ?? {};
    switch (def.type) {
      case "optional":
      case "nullable":
      case "default":
      case "readonly":
      case "catch":
        current = def.innerType;
        continue;
      case "pipe":
        current = def.in;
        continue;
      case "boolean":
        return { type: "boolean" };
      case "string":
        return { type: "string" };
      case "number":
      case "int":
        return { type: "number" };
      case "enum":
        return { type: "choice", options: Object.values(def.entries ?? {}) as PluginConfigScalarValue[] };
      case "literal":
        return { type: "choice", options: (def.values ?? []) as PluginConfigScalarValue[] };
      case "object":
        return { type: "object" };
      default:
        return { type: "json" };
    }
  }
  return { type: "json" };
}

/** Keys of one instance settings section, with their current values. */
export function instanceKeys(section: InstanceSection, current: Record<string, unknown>): MicrovacConfigKey[] {
  const shape = (INSTANCE_SECTION_SCHEMAS[section] as unknown as z.ZodObject).shape as Record<string, ZodLike>;
  return Object.keys(shape)
    .map((field) => instanceKey(section, field))
    .filter((key) => !HIDDEN_INSTANCE_KEYS.has(key))
    .map((key) => {
      const field = key.slice(`instance.${section}.`.length);
      const descriptor = DESCRIPTORS[section][field];
      const { type, options } = zodType(shape[field]!);
      const entry: MicrovacConfigKey = {
        key,
        scope: "instance",
        type,
        title: descriptor?.title ?? null,
        description: descriptor?.description ?? null,
        secret: false,
        value: current[field] ?? null,
        risk: "reversible",
      };
      if (options) entry.options = options;
      entry.risk = riskOf(entry, entry.value);
      return entry;
    });
}

/** The value under `path`, own properties only (never one inherited from a prototype). */
function valueAt(record: unknown, path: string[]): unknown {
  return path.reduce<unknown>((current, segment) => {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    return Object.hasOwn(current, segment) ? (current as Record<string, unknown>)[segment] : undefined;
  }, record);
}

function leafType(node: PluginConfigNode): MicrovacConfigValueType {
  switch (node.type) {
    case "string":
    case "number":
    case "boolean":
    case "choice":
      return node.type;
    case "object":
      return "object";
    default:
      return "json";
  }
}

/** Keys of one `microvac.yml` plugin: its config leaves and its disabled flag. */
export function pluginKeys(plugin: MicrovacPluginSettings): MicrovacConfigKey[] {
  const keys: MicrovacConfigKey[] = [
    {
      key: pluginDisabledKey(plugin.id),
      scope: "plugin",
      type: "boolean",
      title: `${plugin.displayName}: disabled`,
      description: `Stops the plugin ${plugin.displayName} (${plugin.name}) while true; its config stays in microvac.yml.${
        plugin.description ? ` The plugin: ${plugin.description}` : ""
      }`,
      secret: false,
      value: plugin.disabled,
      risk: "reversible",
      pluginId: plugin.id,
    },
  ];
  const secrets = new Set(plugin.secretsSet);
  const walk = (node: PluginConfigNode, path: string[]) => {
    if (node.type === "object" && (path.length === 0 || !node.secret)) {
      for (const field of node.fields) walk(field.node, [...path, field.key]);
      return;
    }
    if (path.length === 0) return;
    const dotted = path.join(".");
    const secret = node.secret === true;
    const entry: MicrovacConfigKey = {
      key: pluginConfigKey(plugin.id, dotted),
      scope: "plugin",
      type: leafType(node),
      title: `${plugin.displayName}: ${dotted}`,
      description: node.description ?? null,
      secret,
      value: secret ? (secrets.has(dotted) ? "set" : "unset") : (valueAt(plugin.config, path) ?? null),
      risk: "reversible",
      pluginId: plugin.id,
    };
    if (node.type === "choice") entry.options = node.options;
    if (node.default !== undefined) entry.default = node.default;
    entry.risk = riskOf(entry, entry.value);
    keys.push(entry);
  };
  if (plugin.schema) walk(plugin.schema, []);
  keys[0]!.risk = riskOf(keys[0]!, true);
  return keys;
}

/**
 * Risk class of writing `value` to `key` (ADR 0014), decided by the server:
 * setting or clearing a secret, disabling a plugin, editing the startup
 * file and changing a guardrail (a `microvac.*` policy setting) are risky;
 * the rest is reversible.
 */
export function riskOf(key: Pick<MicrovacConfigKey, "key" | "scope" | "secret">, value: unknown): MicrovacConfigRisk {
  if (key.secret || key.scope === "startup") return "risky";
  const parsed = parseKey(key.key);
  if (parsed?.kind === "policy") return "risky";
  if (parsed?.kind === "plugin-disabled" && value === true) return "risky";
  return "reversible";
}

/** Keys matching every word of `query` in their id, title or description; all keys without a query. */
export function matchKeys(keys: MicrovacConfigKey[], query?: string): MicrovacConfigKey[] {
  const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return keys;
  return keys.filter((key) => {
    const text = `${key.key} ${key.title ?? ""} ${key.description ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Keys of the Microvac policy settings (`microvac.<field>`), with their current values. */
export function policyKeys(policy: ConfigPolicy): MicrovacConfigKey[] {
  return (Object.keys(POLICY_FIELDS) as (keyof ConfigPolicy)[]).map((field) => {
    const descriptor: PolicyField = POLICY_FIELDS[field];
    return {
      key: `microvac.${field}`,
      scope: "instance",
      type: descriptor.type,
      title: descriptor.title,
      description: descriptor.description,
      ...(descriptor.options ? { options: [...descriptor.options] } : {}),
      secret: false,
      value: policy[field],
      default: DEFAULT_CONFIG_POLICY[field],
      risk: "risky",
    };
  });
}
