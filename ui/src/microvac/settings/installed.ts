import {
  classifyTrust,
  pluginDisplayName,
  type MicrovacAvailableBundledPlugin,
  type MicrovacBuiltInPlugin,
  type MicrovacHermesAdapterSettings,
  type MicrovacPluginSettings,
  type MicrovacTrustLevel,
  type PluginRecord,
} from "@paperclipai/shared";
import type { AdapterInfo } from "@/api/adapters";
import { t } from "@/i18n";

/**
 * One row of Settings > Plugins > Installed (ADR 0011): every kind of plugin
 * the instance runs, in one compact list with its trust level. `hermes-adapter`
 * is a bundled Microvac plugin (MON-1837): it carries the Microvac plugin label
 * and its own on/off switch and endpoints (ADR 0008 / ADR 0011), unlike the
 * read-only kernel built-ins.
 */
export type InstalledKind = "microvac" | "builtin" | "hermes-adapter" | "isolated" | "adapter";

export interface InstalledRow {
  key: string;
  kind: InstalledKind;
  name: string;
  packageName: string;
  description: string | null;
  version: string | null;
  trustLevel: MicrovacTrustLevel;
  /** Short state shown next to the name. */
  status: string;
  /** True when the plugin does not run as expected (failed, error). */
  failing: boolean;
  /** Where the row leads; null for read-only built-ins and not-yet-enabled bundled plugins. */
  href: string | null;
  /**
   * Package name to pass to `enableBundled` when the row is a bundled
   * plugin not yet listed in `microvac.yml`; null otherwise (ADR 0011).
   */
  bundledName: string | null;
  /**
   * Current disabled state for a row that can be toggled in place; null
   * when the row carries no enable/disable affordance of its own (a
   * read-only built-in, or a not-yet-enabled bundled plugin, which gets
   * `bundledName`'s one-way enable toggle instead).
   */
  disabled: boolean | null;
  /**
   * Id (or adapter type) to pass to the enable/disable API for this row's
   * kind; null exactly when `disabled` is null.
   */
  toggleId: string | null;
}

export function kindLabel(kind: InstalledKind): string {
  switch (kind) {
    case "microvac": return t("microvac.plugins.kind.microvac");
    case "builtin": return t("microvac.plugins.kind.builtin");
    case "hermes-adapter": return t("microvac.plugins.kind.microvac");
    case "isolated": return t("microvac.plugins.kind.isolated");
    case "adapter": return t("microvac.plugins.kind.adapter");
  }
}

export function stateLabel(state: MicrovacPluginSettings["state"]): string {
  switch (state) {
    case "running": return t("microvac.plugins.status.running");
    case "starting": return t("microvac.plugins.status.starting");
    case "failed": return t("microvac.plugins.status.failed");
    case "stopped": return t("microvac.plugins.status.stopped");
    default: return state;
  }
}

function isolatedStatusLabel(status: PluginRecord["status"]): string {
  switch (status) {
    case "installed": return t("microvac.plugins.status.installed");
    case "ready": return t("microvac.plugins.status.running");
    case "disabled": return t("microvac.plugins.status.disabled");
    case "error": return t("microvac.plugins.status.error");
    case "upgrade_pending": return t("microvac.plugins.status.upgradePending");
    case "uninstalled": return t("microvac.plugins.status.uninstalled");
    default: return status;
  }
}

export const SETTINGS_PLUGINS_PATH = "/company/settings/instance/cordis-plugins";
export const ISOLATED_PLUGIN_PATH = "/company/settings/instance/plugins";
export const ADAPTERS_PATH = "/company/settings/instance/adapters";

export function microvacPluginHref(id: string): string {
  return `${SETTINGS_PLUGINS_PATH}?plugin=${encodeURIComponent(id)}`;
}

export interface InstalledSources {
  microvac: MicrovacPluginSettings[];
  builtIns?: MicrovacBuiltInPlugin[];
  isolated?: PluginRecord[];
  adapters?: AdapterInfo[];
  /** Bundled packages (`BUNDLED_PLUGINS`) `microvac.yml` does not list yet. */
  availableBundled?: MicrovacAvailableBundledPlugin[];
  /** Settings of the activable Hermes adapter plugin (ADR 0008 / ADR 0011). */
  hermesAdapter?: MicrovacHermesAdapterSettings;
}

/** Rows of the Installed tab: Microvac plugins, built-ins, isolated plugins, then npm adapters. */
export function installedRows({
  microvac,
  builtIns = [],
  isolated = [],
  adapters = [],
  availableBundled = [],
  hermesAdapter,
}: InstalledSources): InstalledRow[] {
  const rows: InstalledRow[] = [];
  for (const plugin of microvac) {
    rows.push({
      key: `microvac:${plugin.id}`,
      kind: "microvac",
      name: plugin.displayName,
      packageName: plugin.name,
      description: plugin.description,
      version: plugin.version,
      trustLevel: plugin.trustLevel,
      status: plugin.disabled ? t("microvac.plugins.status.disabled") : stateLabel(plugin.state),
      failing: plugin.state === "failed",
      href: microvacPluginHref(plugin.id),
      bundledName: null,
      disabled: plugin.disabled,
      toggleId: plugin.id,
    });
  }
  for (const plugin of availableBundled) {
    rows.push({
      key: `bundled:${plugin.name}`,
      kind: "microvac",
      name: plugin.displayName,
      packageName: plugin.name,
      description: plugin.description,
      version: plugin.version,
      // Ships in the server package, same provenance as a built-in.
      trustLevel: "internal",
      status: t("microvac.plugins.status.notEnabled"),
      failing: false,
      href: null,
      bundledName: plugin.name,
      disabled: null,
      toggleId: null,
    });
  }
  for (const plugin of builtIns) {
    rows.push({
      key: `builtin:${plugin.id}`,
      kind: "builtin",
      name: plugin.displayName,
      packageName: plugin.name,
      description: plugin.description || null,
      version: plugin.version,
      trustLevel: plugin.trustLevel,
      status: stateLabel(plugin.state),
      failing: plugin.state === "failed",
      href: null,
      bundledName: null,
      // Kernel built-ins ship with the server and have no on/off switch.
      disabled: null,
      toggleId: null,
    });
  }
  if (hermesAdapter) {
    rows.push({
      key: `hermes-adapter:${hermesAdapter.id}`,
      kind: "hermes-adapter",
      name: hermesAdapter.displayName,
      packageName: hermesAdapter.name,
      description: hermesAdapter.description,
      version: hermesAdapter.version,
      trustLevel: hermesAdapter.trustLevel,
      status: hermesAdapter.enabled ? stateLabel(hermesAdapter.state) : t("microvac.plugins.status.disabled"),
      failing: hermesAdapter.state === "failed",
      href: null,
      bundledName: null,
      disabled: !hermesAdapter.enabled,
      toggleId: hermesAdapter.id,
    });
  }
  for (const plugin of isolated) {
    if (plugin.status === "uninstalled") continue;
    rows.push({
      key: `isolated:${plugin.id}`,
      kind: "isolated",
      name: plugin.manifestJson?.displayName || pluginDisplayName(plugin.packageName),
      packageName: plugin.packageName,
      description: plugin.manifestJson?.description || null,
      version: plugin.version,
      // A plugin loaded from a local folder carries no registry identity.
      trustLevel: plugin.packagePath ? "custom" : classifyTrust({ packageName: plugin.packageName, ecosystem: "paperclip" }),
      status: isolatedStatusLabel(plugin.status),
      failing: plugin.status === "error",
      href: `${ISOLATED_PLUGIN_PATH}/${encodeURIComponent(plugin.id)}`,
      bundledName: null,
      disabled: plugin.status === "disabled",
      toggleId: plugin.id,
    });
  }
  for (const adapter of adapters) {
    if (adapter.source !== "external") continue;
    const packageName = adapter.packageName ?? adapter.type;
    rows.push({
      key: `adapter:${adapter.type}`,
      kind: "adapter",
      name: adapter.label,
      packageName,
      description: null,
      version: adapter.version ?? null,
      trustLevel: adapter.isLocalPath ? "custom" : classifyTrust({ packageName, ecosystem: "paperclip" }),
      status: adapter.disabled ? t("microvac.plugins.status.disabled") : adapter.loaded ? t("microvac.plugins.status.running") : t("microvac.plugins.status.notLoaded"),
      failing: false,
      href: ADAPTERS_PATH,
      bundledName: null,
      disabled: adapter.disabled,
      toggleId: adapter.type,
    });
  }
  return rows;
}
