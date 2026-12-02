import { watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { ValidationError, type Fiber } from "@deepseek-ai/cordis";
import type { Entry } from "@deepseek-ai/cordis-plugin-loader";
import type { Include } from "@deepseek-ai/cordis-plugin-include";
import type { MicrovacPluginSettings, MicrovacPluginState } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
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
type ConfigTree = Pick<Include, "store" | "create" | "update" | "flush" | "refresh" | "filename">;

/** `FiberState` is a const enum, so its values are spelled out here: PENDING, LOADING, ACTIVE, FAILED. */
function stateOf(entry: Entry): MicrovacPluginState {
  if (entry.disabled) return "stopped";
  switch (entry.fiber?.state as number | undefined) {
    case 0:
    case 1:
      return "starting";
    case 2:
      return "running";
    case 3:
      return "failed";
    default:
      return "stopped";
  }
}

function schemaOf(entry: Entry): unknown {
  return (entry.fiber as Fiber | undefined)?.runtime?.Config;
}

export class PluginSettings {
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
    return {
      id: entry.options.id,
      name: entry.options.name,
      disabled: entry.disabled,
      state: stateOf(entry),
      schema,
      config,
      secretsSet,
    };
  }

  /** Every plugin entry of `microvac.yml`, in file order. */
  list(): MicrovacPluginSettings[] {
    return Object.values(this.tree.store).map((entry) => this.describe(entry));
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
