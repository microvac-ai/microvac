import { copyFile, chmod, readFile, rename, stat, writeFile } from "node:fs/promises";
import { paperclipConfigSchema, type MicrovacConfigKey, type MicrovacConfigValueType, type PluginConfigScalarValue } from "@paperclipai/shared";

/**
 * The instance startup file `config.json` in the configuration catalog (ADR
 * 0013, slice 5): one `startup.<dotted path>` key per leaf of the upstream
 * config schema, plus the leaves the file holds that the schema does not
 * know (listed without description). Every write is risky (ADR 0014) and
 * restarts the server under the startup safety net.
 */

export const STARTUP_KEY_PREFIX = "startup.";

/** Paths the catalog never lists: written by the CLI itself. */
const HIDDEN_PREFIXES = ["$meta"];

/** Paths whose value is a secret: shown as set or unset, never written by an LLM. */
const SECRET_PATHS = new Set(["llm.apiKey", "database.connectionString"]);

const DESCRIPTIONS: Record<string, { title: string; description: string }> = {
  "server.deploymentMode": {
    title: "Deployment mode",
    description:
      "local_trusted: no sign-in, every local request is the admin (loopback only). authenticated: users sign in; needed for MCP clients such as Hermes Desktop.",
  },
  "server.exposure": {
    title: "Exposure",
    description: "private: reachable on a private network only. public: reachable from the internet (needs authenticated mode and an explicit public URL).",
  },
  "server.bind": { title: "Bind mode", description: "Which network interfaces the server listens on (loopback, lan, tailnet, custom)." },
  "server.customBindHost": { title: "Custom bind host", description: "Address to listen on when the bind mode is custom." },
  "server.host": { title: "Host", description: "Address the server listens on." },
  "server.port": { title: "Port", description: "TCP port of the web server. The PORT environment variable wins over it." },
  "server.allowedHostnames": { title: "Allowed hostnames", description: "Extra hostnames the server answers to (list of strings)." },
  "server.serveUi": { title: "Serve the UI", description: "Whether the server also serves the web UI." },
  "auth.baseUrlMode": { title: "Auth base URL mode", description: "auto: derive the public URL from requests. explicit: use the public base URL below." },
  "auth.publicBaseUrl": { title: "Public base URL", description: "Public URL of the instance, used for sign-in links and OAuth." },
  "auth.disableSignUp": { title: "Disable sign-up", description: "When true, new users cannot create an account; invites only." },
  "telemetry.enabled": { title: "Telemetry", description: "Send anonymous usage telemetry." },
  "updates.checkEnabled": { title: "Update check", description: "Check for new versions." },
  "database.backup.enabled": { title: "Database backups", description: "Take automatic database backups." },
  "database.backup.intervalMinutes": { title: "Backup interval", description: "Minutes between two automatic database backups." },
  "database.backup.retentionDays": { title: "Backup retention", description: "Days an automatic database backup is kept." },
  "logging.mode": { title: "Logging mode", description: "file: write logs to the log directory. cloud: send them to the hosting platform." },
  "storage.provider": { title: "Storage provider", description: "Where uploaded files are stored (local disk or S3)." },
  "secrets.strictMode": { title: "Strict secrets", description: "Refuse secrets stored in plain text in agent configs." },
};

export function startupKey(path: string): string {
  return `${STARTUP_KEY_PREFIX}${path}`;
}

interface SchemaDef {
  type?: string;
  innerType?: SchemaNode;
  in?: SchemaNode;
  shape?: Record<string, SchemaNode>;
  entries?: Record<string, unknown>;
  values?: unknown[];
  defaultValue?: unknown;
}
interface SchemaNode {
  _zod?: { def?: SchemaDef };
}

interface Leaf {
  type: MicrovacConfigValueType;
  options?: PluginConfigScalarValue[];
  default?: unknown;
}

const WRAPPERS = new Set(["optional", "nullable", "default", "prefault", "readonly", "catch"]);

/** The leaves of a zod 4 object schema, by dotted path, read structurally. */
function schemaLeaves(node: SchemaNode | undefined, prefix: string[], out: Map<string, Leaf>, inherited?: unknown): void {
  let current = node;
  let fallback = inherited;
  for (let depth = 0; current && depth < 10; depth++) {
    const def: SchemaDef = current._zod?.def ?? {};
    if (def.type && WRAPPERS.has(def.type)) {
      if ((def.type === "default" || def.type === "prefault") && fallback === undefined) {
        const value = def.defaultValue;
        fallback = typeof value === "function" ? (value as () => unknown)() : value;
      }
      current = def.innerType;
      continue;
    }
    if (def.type === "pipe") {
      current = def.in;
      continue;
    }
    const path = prefix.join(".");
    switch (def.type) {
      case "object":
        for (const [key, child] of Object.entries(def.shape ?? {})) {
          const childDefault = fallback && typeof fallback === "object" ? (fallback as Record<string, unknown>)[key] : undefined;
          schemaLeaves(child, [...prefix, key], out, childDefault);
        }
        return;
      case "boolean":
        out.set(path, { type: "boolean", default: fallback });
        return;
      case "string":
        out.set(path, { type: "string", default: fallback });
        return;
      case "number":
      case "int":
        out.set(path, { type: "number", default: fallback });
        return;
      case "enum":
        out.set(path, { type: "choice", options: Object.values(def.entries ?? {}) as PluginConfigScalarValue[], default: fallback });
        return;
      case "literal":
        out.set(path, { type: "choice", options: (def.values ?? []) as PluginConfigScalarValue[], default: fallback });
        return;
      default:
        out.set(path, { type: "json", default: fallback });
        return;
    }
  }
}

let cachedLeaves: Map<string, Leaf> | null = null;

function knownLeaves(): Map<string, Leaf> {
  if (!cachedLeaves) {
    cachedLeaves = new Map();
    schemaLeaves(paperclipConfigSchema as unknown as SchemaNode, [], cachedLeaves);
  }
  return cachedLeaves;
}

function hidden(path: string): boolean {
  return HIDDEN_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}.`));
}

/** Own-property value under a dotted path. */
export function valueAtPath(record: unknown, path: string[]): unknown {
  return path.reduce<unknown>((current, segment) => {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    return Object.hasOwn(current, segment) ? (current as Record<string, unknown>)[segment] : undefined;
  }, record);
}

/** Leaves of the file the schema does not know (passthrough keys). */
function fileLeaves(record: unknown, prefix: string[], known: Map<string, Leaf>, out: string[]): void {
  if (!record || typeof record !== "object" || Array.isArray(record)) return;
  for (const [key, value] of Object.entries(record)) {
    const path = [...prefix, key];
    const dotted = path.join(".");
    if (hidden(dotted) || known.has(dotted)) continue;
    const isKnownParent = [...known.keys()].some((candidate) => candidate.startsWith(`${dotted}.`));
    if (value && typeof value === "object" && !Array.isArray(value) && isKnownParent) {
      fileLeaves(value, path, known, out);
    } else if (!isKnownParent) {
      out.push(dotted);
    }
  }
}

/** Catalog keys of `config.json`, with the file's current values. */
export function startupKeys(file: Record<string, unknown>): MicrovacConfigKey[] {
  const known = knownLeaves();
  const keys: MicrovacConfigKey[] = [];
  for (const [path, leaf] of known) {
    if (hidden(path)) continue;
    const value = valueAtPath(file, path.split("."));
    const secret = SECRET_PATHS.has(path);
    const text = DESCRIPTIONS[path];
    keys.push({
      key: startupKey(path),
      scope: "startup",
      type: leaf.type,
      title: text?.title ?? null,
      description: text?.description ?? null,
      ...(leaf.options ? { options: leaf.options } : {}),
      secret,
      value: secret ? (value === undefined || value === null || value === "" ? "unset" : "set") : (value ?? null),
      ...(leaf.default !== undefined && !secret ? { default: leaf.default } : {}),
      risk: "risky",
    });
  }
  const extra: string[] = [];
  fileLeaves(file, [], known, extra);
  for (const path of extra) {
    keys.push({
      key: startupKey(path),
      scope: "startup",
      type: "json",
      title: null,
      description: null,
      secret: false,
      value: valueAtPath(file, path.split(".")) ?? null,
      risk: "risky",
    });
  }
  return keys;
}

/** The validation problems of a whole `config.json`, or an empty list. */
export function startupFileIssues(file: Record<string, unknown>): string[] {
  const check = paperclipConfigSchema.safeParse(file);
  if (check.success) return [];
  return check.error.issues.map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "<root>"}: ${issue.message}`);
}

/** Reads, backs up and atomically replaces `config.json`. */
export class StartupConfigFile {
  constructor(
    readonly filename: string,
    readonly backupFilename = `${filename}.microvac-previous`,
  ) {}

  async read(): Promise<Record<string, unknown>> {
    const parsed = JSON.parse(await readFile(this.filename, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`${this.filename} does not hold a JSON object`);
    }
    return parsed as Record<string, unknown>;
  }

  /** Copies the current file to the backup, then writes `next` in its place with the same mode. */
  async replace(next: Record<string, unknown>): Promise<void> {
    const mode = (await stat(this.filename)).mode & 0o777;
    await copyFile(this.filename, this.backupFilename);
    await chmod(this.backupFilename, 0o600);
    const temporary = `${this.filename}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode });
    await chmod(temporary, mode);
    await rename(temporary, this.filename);
  }

  /** Puts the backup back in place. */
  async restore(): Promise<void> {
    const temporary = `${this.filename}.${process.pid}.restore.tmp`;
    await copyFile(this.backupFilename, temporary);
    await rename(temporary, this.filename);
  }
}
