/**
 * Settings screen of the Microvac kernel plugins listed in `microvac.yml`.
 * The server describes each plugin's config schema as a form tree; the UI
 * renders that tree and writes the edited config back.
 */

import type { MicrovacTrustLevel } from "./trust.js";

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

/**
 * Where an entry's code comes from: `builtin` is a `cordis:` module of the
 * kernel, `bundled` a package shipped with the server, `npm` a package
 * installed next to `microvac.yml`.
 */
export type MicrovacPluginSource = "builtin" | "bundled" | "npm";

export interface MicrovacPluginSettings {
  /** Entry id in `microvac.yml`. */
  id: string;
  /** Module the entry loads (npm package name, or `cordis:<builtin>`). */
  name: string;
  /** Readable name derived from the package name. */
  displayName: string;
  /** `description` of the package, or of the kernel built-in. */
  description: string | null;
  /** Installed version; null when the package cannot be found. */
  version: string | null;
  source: MicrovacPluginSource;
  trustLevel: MicrovacTrustLevel;
  /** Registry integrity of the installed package (`npm` source only). */
  integrity: string | null;
  /** Why the plugin failed to start, when it did. */
  lastError: string | null;
  disabled: boolean;
  /** The package changed version since the server started; the new version runs from the next start. */
  restartRequired: boolean;
  state: MicrovacPluginState;
  /** Form tree of the plugin's config; null when the plugin is not running or declares no describable schema. */
  schema: PluginConfigNode | null;
  /** Config written in `microvac.yml`, without its secret values. */
  config: Record<string, unknown>;
  /** Dotted paths of the secret fields that hold a value. */
  secretsSet: string[];
}

/**
 * A plugin the kernel always runs, outside `microvac.yml`
 * (`GET /microvac/plugins/builtins`). Read-only in the UI.
 */
export interface MicrovacBuiltInPlugin {
  id: string;
  /** Package or module name. */
  name: string;
  displayName: string;
  description: string;
  version: string | null;
  state: MicrovacPluginState;
  trustLevel: "internal";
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

/** `PUT /microvac/plugins/:id/version`: the version the admin reviewed, with its integrity. */
export interface ChangeMicrovacPluginVersion {
  version: string;
  integrity: string;
}

/** `DELETE /microvac/plugins/:id`. */
export interface RemovedMicrovacPlugin {
  plugin: MicrovacPluginSettings;
  /** True when the npm package went too; false for a package Microvac ships or another entry still loads. */
  packageRemoved: boolean;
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
  /**
   * Trust level the install popup states (ADR 0011): from the scope, the
   * npm provenance for `@microvac`, and the keywords; custom otherwise.
   */
  trustLevel: MicrovacTrustLevel;
}

/** `GET /microvac/plugins/install/policy`. */
export interface MicrovacPluginInstallPolicy {
  enabled: boolean;
  allowInstallScripts: boolean;
}

/**
 * A plugin package the server ships (`BUNDLED_PLUGINS`) but `microvac.yml`
 * does not list yet (`GET /microvac/plugins/bundled-available`). Shown in
 * Settings > Plugins > Installed with a toggle (ADR 0011); switching it on
 * calls `POST /microvac/plugins/bundled/enable`, which adds its entry to the
 * file without a restart or an npm install.
 */
export interface MicrovacAvailableBundledPlugin {
  /** Package name to pass to the enable call. */
  name: string;
  displayName: string;
  description: string | null;
  version: string | null;
}

/** `POST /microvac/plugins/bundled/enable` body. */
export interface EnableMicrovacBundledPlugin {
  name: string;
}

/** A running plugin as one company sees it: on, or switched off for that company only (ADR 0044). */
export interface MicrovacCompanyPlugin {
  id: string;
  /** Package name, e.g. `@microvac/plugin-sales`. */
  name: string;
  displayName: string;
  enabled: boolean;
  /** Whether the plugin keeps data for this company. */
  hasData: boolean;
}
