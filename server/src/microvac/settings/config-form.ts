import type { PluginConfigNode, PluginConfigScalarValue } from "@paperclipai/shared";

/**
 * Turns a plugin's config schema (a `@deepseek-ai/schemastery` schema) into
 * the form tree the settings screen renders, and keeps secret values on the
 * server. Read structurally, so a schema built by another copy of schemastery
 * is understood as well.
 */

interface SchemaMeta {
  default?: unknown;
  required?: boolean;
  hidden?: boolean;
  role?: string;
  description?: string | Record<string, string>;
  min?: number;
  max?: number;
  step?: number;
}

interface SchemaLike {
  type: string;
  meta: SchemaMeta;
  value?: unknown;
  list?: SchemaLike[];
  dict?: Record<string, SchemaLike>;
}

function isSchema(value: unknown): value is SchemaLike {
  if ((typeof value !== "function" && typeof value !== "object") || value === null) return false;
  const candidate = value as Partial<SchemaLike>;
  return typeof candidate.type === "string" && typeof candidate.meta === "object" && candidate.meta !== null;
}

function isScalar(value: unknown): value is PluginConfigScalarValue {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function descriptionOf(meta: SchemaMeta): string | undefined {
  const { description } = meta;
  if (typeof description === "string") return description;
  if (description && typeof description === "object") {
    return description[""] ?? description.en ?? Object.values(description).find((text) => typeof text === "string");
  }
  return undefined;
}

/** Object fields of an `object` node, or of every object member of an `intersect` node; null when it is neither. */
function objectFields(schema: SchemaLike): [string, SchemaLike][] | null {
  if (schema.type === "object") return Object.entries(schema.dict ?? {});
  if (schema.type !== "intersect") return null;
  const fields: [string, SchemaLike][] = [];
  for (const member of schema.list ?? []) {
    const memberFields = objectFields(member);
    if (!memberFields) return null;
    fields.push(...memberFields);
  }
  return fields;
}

function describe(schema: SchemaLike): PluginConfigNode {
  const { meta } = schema;
  const base: { description?: string; default?: unknown; required?: boolean; secret?: boolean } = {};
  const description = descriptionOf(meta);
  if (description !== undefined) base.description = description;
  if (meta.required) base.required = true;
  if (meta.role === "secret") base.secret = true;

  // An object's default is the empty object its fields fill in: it says nothing the fields do not.
  const fields = objectFields(schema);
  if (fields) {
    return {
      ...base,
      type: "object",
      fields: fields
        .filter(([, field]) => isSchema(field) && !field.meta.hidden)
        .map(([key, field]) => ({ key, node: describe(field) })),
    };
  }

  if (meta.default !== undefined) base.default = meta.default;
  switch (schema.type) {
    case "string":
      return { ...base, type: "string" };
    case "boolean":
      return { ...base, type: "boolean" };
    case "number": {
      const node: PluginConfigNode = { ...base, type: "number" };
      if (meta.min !== undefined) node.min = meta.min;
      if (meta.max !== undefined) node.max = meta.max;
      if (meta.step !== undefined) node.step = meta.step;
      return node;
    }
    case "const":
      if (isScalar(schema.value)) return { ...base, type: "choice", options: [schema.value] };
      break;
    case "union": {
      const options = (schema.list ?? []).map((member) => (member.type === "const" ? member.value : undefined));
      if (options.length > 0 && options.every(isScalar)) return { ...base, type: "choice", options };
      break;
    }
  }
  return { ...base, type: "unsupported", schemaType: schema.type };
}

/** Form tree of a config schema; null when the value is not a schemastery schema. */
export function describeConfigSchema(schema: unknown): PluginConfigNode | null {
  return isSchema(schema) ? describe(schema) : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}

/** The config without its secret values, and the dotted paths of the secrets that hold one. */
export function redactSecrets(
  form: PluginConfigNode | null,
  config: unknown,
): { config: Record<string, unknown>; secretsSet: string[] } {
  const secretsSet: string[] = [];
  const walk = (node: PluginConfigNode, value: Record<string, unknown>, prefix: string): Record<string, unknown> => {
    if (node.type !== "object") return value;
    const result: Record<string, unknown> = { ...value };
    for (const { key, node: field } of node.fields) {
      if (!(key in result)) continue;
      if (field.secret) {
        if (hasValue(result[key])) secretsSet.push(prefix + key);
        delete result[key];
      } else if (field.type === "object" && isRecord(result[key])) {
        result[key] = walk(field, result[key] as Record<string, unknown>, `${prefix}${key}.`);
      }
    }
    return result;
  };
  const record = isRecord(config) ? config : {};
  return { config: form ? walk(form, record, "") : { ...record }, secretsSet };
}

/** The config to write: `next`, plus every configured secret that `next` leaves out. */
export function mergeSecrets(
  form: PluginConfigNode | null,
  previous: unknown,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const walk = (node: PluginConfigNode, before: unknown, after: Record<string, unknown>): Record<string, unknown> => {
    if (node.type !== "object" || !isRecord(before)) return after;
    const result: Record<string, unknown> = { ...after };
    for (const { key, node: field } of node.fields) {
      if (field.secret) {
        if (!hasValue(result[key]) && hasValue(before[key])) result[key] = before[key];
      } else if (field.type === "object" && isRecord(result[key])) {
        result[key] = walk(field, before[key], result[key] as Record<string, unknown>);
      }
    }
    return result;
  };
  return form ? walk(form, previous, next) : next;
}
