import { readFileSync, watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { ValidationError, type Fiber } from "@deepseek-ai/cordis";
import type { Entry } from "@deepseek-ai/cordis-plugin-loader";
import type { Include } from "@deepseek-ai/cordis-plugin-include";
import {
  classifyTrust,
  ecosystemFromPackage,
  pluginDisplayName,
  type MicrovacAvailableBundledPlugin,
  type MicrovacPluginSettings,
  type MicrovacPluginSource,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { BUNDLED_PLUGINS } from "../kernel/bundled-plugins.js";
import { BUILT_IN_MODULE_DESCRIPTIONS, fiberError, fiberState, serverPackageJson } from "../kernel/builtins.js";
import { describeConfigSchema, mergeSecrets, redactSecrets } from "./config-form.js";

/**
 * Settings of the plugins listed in `microvac.yml`: each entry's config with
 * the form tree of its schema, and config updates written back to the file
 * through the include tree (which persists them atomically). Editing the file
 * by hand reloads the tree as well.
 */

export class PluginNotFoundError extends Error {
  constructor(readonly id: string) {
    super(`microvac.yml has no plugin entry "${id}"`);
    this.name = "PluginNotFoundError";
  }
}

export class PluginConfigInvalidError extends Error {
  constructor(
    readonly id: string,
    readonly issues: string[],
  ) {
    super(`invalid config for plugin "${id}": ${issues.join("; ")}`);
    this.name = "PluginConfigInvalidError";
  }
}

/** The include tree's members the settings rely on. */
type ConfigTree = Pick<Include, "root" | "store" | "create" | "update" | "remove" | "flush" | "refresh" | "filename">;

function readJson(file: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** What `microvac.yml`'s directory knows about the package an entry loads. */
interface PackageFacts {
  source: MicrovacPluginSource;
  pkg: Record<string, unknown> | null;
  integrity: string | null;
}

/**
 * Package facts of an entry. A package installed next to `microvac.yml` wins
 * over the copy the server ships, as the loader resolves it first.
 */
function packageFacts(dir: string, name: string): PackageFacts {
  if (name.startsWith("cordis:")) return { source: "builtin", pkg: null, integrity: null };
  const installed = readJson(path.join(dir, "node_modules", ...name.split("/"), "package.json"));
  if (installed) {
    const lock = readJson(path.join(dir, "package-lock.json"));
    const locked = (lock?.packages as Record<string, { integrity?: unknown }> | undefined)?.[`node_modules/${name}`];
    return { source: "npm", pkg: installed, integrity: text(locked?.integrity) };
  }
  if (BUNDLED_PLUGINS.includes(name)) return { source: "bundled", pkg: serverPackageJson(name), integrity: null };
  return { source: "npm", pkg: null, integrity: null };
}

function schemaOf(entry: Entry): unknown {
  return (entry.fiber as Fiber | undefined)?.runtime?.Config;
}

export class PluginSettings {
  /** Entries whose package changed version since the server started: the new code runs from the next start. */
  private readonly restartRequired = new Set<string>();

  constructor(private readonly tree: ConfigTree) {}

  /** Path of `microvac.yml`; installed plugins go to its directory's `node_modules`. */
  get filename(): string {
    return this.tree.filename;
  }

  private entry(id: string): Entry {
    const entry = Object.hasOwn(this.tree.store, id) ? this.tree.store[id] : undefined;
    if (!entry) throw new PluginNotFoundError(id);
    return entry;
  }

  private describe(entry: Entry): MicrovacPluginSettings {
    const schema = describeConfigSchema(schemaOf(entry));
    const { config, secretsSet } = redactSecrets(schema, entry.options.config);
    const name = entry.options.name;
    const { source, pkg, integrity } = packageFacts(path.dirname(this.tree.filename), name);
    const internal = source !== "npm";
    return {
      id: entry.options.id,
      name,
      displayName: pluginDisplayName(name),
      description: source === "builtin" ? (BUILT_IN_MODULE_DESCRIPTIONS[name.slice("cordis:".length)] ?? null) : text(pkg?.description),
      version: text(pkg?.version),
      source,
      trustLevel: classifyTrust({ packageName: name, ecosystem: ecosystemFromPackage(pkg ?? {}), internal }),
      integrity,
      lastError: fiberError(entry.fiber as Fiber | undefined),
      disabled: entry.disabled,
      restartRequired: this.restartRequired.has(entry.options.id),
      state: fiberState(entry.fiber as Fiber | undefined, entry.disabled),
      schema,
      config,
      secretsSet,
    };
  }

  /** Every plugin entry of `microvac.yml`, in file order. */
  list(): MicrovacPluginSettings[] {
    // File order: `store` is a plain object, where an all-digit id would come first.
    return this.tree.root.data.flatMap((options) =>
      Object.hasOwn(this.tree.store, options.id) ? [this.describe(this.tree.store[options.id]!)] : [],
    );
  }

  /**
   * Packages the server ships (`BUNDLED_PLUGINS`) that `microvac.yml` does
   * not list yet, in declaration order. Shown in Settings > Plugins >
   * Installed with a toggle calling `add` (ADR 0011).
   */
  listAvailableBundled(): MicrovacAvailableBundledPlugin[] {
    const listed = new Set(this.list().map((plugin) => plugin.name));
    return BUNDLED_PLUGINS.filter((name) => !listed.has(name)).map((name) => {
      const pkg = serverPackageJson(name);
      return { name, displayName: pluginDisplayName(name), description: text(pkg?.description), version: text(pkg?.version) };
    });
  }

  /**
   * Appends an entry loading the package `name` with an empty config and
   * starts it. Resolves once `microvac.yml` holds the entry.
   */
  async add(name: string): Promise<MicrovacPluginSettings> {
    // `create` writes the generated tree-local id to `options.id`; it returns the global one.
    const options: { name: string; config: Record<string, unknown>; id?: string } = { name, config: {} };
    await this.tree.create(options);
    await this.tree.flush();
    return this.describe(this.entry(options.id!));
  }

  /**
   * Replaces a plugin's config. Secrets the new config leaves out keep their
   * value. A config the running plugin's schema rejects is not written.
   * Resolves once `microvac.yml` holds the new config.
   */
  async update(id: string, config: Record<string, unknown>): Promise<MicrovacPluginSettings> {
    const entry = this.entry(id);
    const next = mergeSecrets(describeConfigSchema(schemaOf(entry)), entry.options.config, config);
    if (entry.fiber && schemaOf(entry)) {
      try {
        entry.fiber.resolveConfig(next);
      } catch (error) {
        if (!ValidationError.is(error)) throw error;
        throw new PluginConfigInvalidError(id, error.issues.map((issue) => issue.message));
      }
    }
    await this.tree.update(id, { config: next });
    await this.tree.flush();
    return this.describe(this.entry(id));
  }

  /** The plugin's settings, as the list shows them. */
  get(id: string): MicrovacPluginSettings {
    return this.describe(this.entry(id));
  }

  /**
   * The config the plugin runs with (its fiber's, else the file's), secrets
   * included; the plugin's own schema still fills the defaults.
   */
  runtimeConfig(id: string): Record<string, unknown> {
    const entry = this.entry(id);
    const config = (entry.fiber as Fiber | undefined)?.config ?? entry.options.config;
    return config && typeof config === "object" ? (config as Record<string, unknown>) : {};
  }

  /** A copy of the config `microvac.yml` holds for the plugin, secrets included, without schema defaults. */
  fileConfig(id: string): Record<string, unknown> {
    const config = this.entry(id).options.config;
    return config && typeof config === "object" ? (structuredClone(config) as Record<string, unknown>) : {};
  }

  /** Stops or starts the plugin; its config stays in `microvac.yml`. */
  async setDisabled(id: string, disabled: boolean): Promise<MicrovacPluginSettings> {
    this.entry(id);
    await this.tree.update(id, { disabled: disabled || null });
    await this.tree.flush();
    return this.describe(this.entry(id));
  }

  /** Stops the plugin and deletes its entry, config included, from `microvac.yml`. */
  async remove(id: string): Promise<MicrovacPluginSettings> {
    const removed = this.describe(this.entry(id));
    this.tree.remove(id);
    await this.tree.flush();
    this.restartRequired.delete(id);
    return removed;
  }

  /** Records that the entry's package now has another version, which runs from the next start. */
  markRestartRequired(id: string): void {
    this.entry(id);
    this.restartRequired.add(id);
  }
}

/**
 * Reloads the tree when its file changes on disk. The directory is watched,
 * not the file: writes through a temporary file and a rename replace the
 * file's inode. Event-driven; nothing runs while the file is left alone.
 */
function watchConfigFile(tree: ConfigTree): () => void {
  const file = path.basename(tree.filename);
  let timer: NodeJS.Timeout | undefined;
  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(path.dirname(tree.filename), (_event, changed) => {
      if (changed !== null && changed.toString() !== file) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        tree.refresh().catch((error: unknown) => {
          logger.warn({ err: error, file: tree.filename }, "microvac.yml could not be reloaded; the running plugins are unchanged");
        });
      }, 50);
    });
    watcher.on("error", (error) => {
      logger.warn({ err: error, file: tree.filename }, "microvac.yml is no longer watched; restart to apply hand edits");
    });
  } catch (error) {
    logger.warn({ err: error, file: tree.filename }, "microvac.yml cannot be watched; restart to apply hand edits");
  }
  return () => {
    clearTimeout(timer);
    watcher?.close();
  };
}

let active: PluginSettings | null = null;

/** The running kernel's plugin settings, or null when no kernel runs. */
export function activePluginSettings(): PluginSettings | null {
  return active;
}

/** Serves the settings of `tree`'s plugins and reloads it on hand edits; returns the disposer. */
export function mountPluginSettings(tree: ConfigTree): () => void {
  const settings = new PluginSettings(tree);
  active = settings;
  const unwatch = watchConfigFile(tree);
  return () => {
    unwatch();
    if (active === settings) active = null;
  };
}
