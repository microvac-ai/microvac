/**
 * Settings screen of the Microvac kernel plugins listed in `microvac.yml`.
 * The server describes each plugin's config schema as a form tree; the UI
 * renders that tree and writes the edited config back.
 */

interface PluginConfigNodeBase {
  description?: string;
  /** Value the plugin uses when the field is left unset. */
  default?: unknown;
  /** The plugin rejects its config while this field is unset. */
  required?: boolean;
  /**
   * The value is a secret: it is never sent to the browser. Its path appears
   * in `secretsSet` when a value is configured, and a config written back
   * without it keeps the configured value.
   */
  secret?: boolean;
}

export type PluginConfigScalarValue = string | number | boolean;

export type PluginConfigNode =
  | (PluginConfigNodeBase & { type: "object"; fields: { key: string; node: PluginConfigNode }[] })
  | (PluginConfigNodeBase & { type: "string" })
  | (PluginConfigNodeBase & { type: "number"; min?: number; max?: number; step?: number })
  | (PluginConfigNodeBase & { type: "boolean" })
  | (PluginConfigNodeBase & { type: "choice"; options: PluginConfigScalarValue[] })
  /** A part of the schema the form cannot edit; the UI shows its value read-only. */
  | (PluginConfigNodeBase & { type: "unsupported"; schemaType: string });

export type MicrovacPluginState = "running" | "starting" | "failed" | "stopped";

export interface MicrovacPluginSettings {
  /** Entry id in `microvac.yml`. */
  id: string;
  /** Module the entry loads (npm package name, or `cordis:<builtin>`). */
  name: string;
  disabled: boolean;
  state: MicrovacPluginState;
  /** Form tree of the plugin's config; null when the plugin is not running or declares no describable schema. */
  schema: PluginConfigNode | null;
  /** Config written in `microvac.yml`, without its secret values. */
  config: Record<string, unknown>;
  /** Dotted paths of the secret fields that hold a value. */
  secretsSet: string[];
}

export interface UpdateMicrovacPluginConfig {
  config: Record<string, unknown>;
}

/**
 * Browser kernel slot (`dsh-client-ui-slots` list slot) where a client plugin
 * adds a panel of its own under its entry on the settings screen. Each
 * occupant receives `{ context: { pluginName } }` and renders only for its
 * own package name.
 */
export const MICROVAC_PLUGIN_SETTINGS_SLOT = "microvac.plugin-settings";

/** `POST /microvac/plugins/install/preview` body; the install body adds the reviewed `integrity`. */
export interface MicrovacPluginInstallSpec {
  name: string;
  version: string;
}

export interface InstallMicrovacPlugin extends MicrovacPluginInstallSpec {
  integrity: string;
}

/** What the instance admin reviews before installing a Cordis plugin. */
export interface MicrovacPluginInstallPreview {
  name: string;
  version: string;
  description: string | null;
  integrity: string;
  /** npm lifecycle scripts the package declares. */
  installScripts: string[];
  /** True when the package declares install scripts and the instance skips them. */
  installScriptsBlocked: boolean;
  /** True when `microvac.yml` already lists the package. */
  alreadyListed: boolean;
}

/** `GET /microvac/plugins/install/policy`. */
export interface MicrovacPluginInstallPolicy {
  enabled: boolean;
  allowInstallScripts: boolean;
}
