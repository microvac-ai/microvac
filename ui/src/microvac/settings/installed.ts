import {
  classifyTrust,
  pluginDisplayName,
  type MicrovacBuiltInPlugin,
  type MicrovacPluginSettings,
  type MicrovacTrustLevel,
  type PluginRecord,
} from "@paperclipai/shared";
import type { AdapterInfo } from "@/api/adapters";

/**
 * One row of Settings > Plugins > Installed (ADR 0011): every kind of plugin
 * the instance runs, in one compact list with its trust level.
 */
export type InstalledKind = "microvac" | "builtin" | "isolated" | "adapter";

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
  /** Where the row leads; null for read-only built-ins. */
  href: string | null;
}

export const KIND_LABELS: Record<InstalledKind, string> = {
  microvac: "Microvac plugin",
  builtin: "Built-in",
  isolated: "Isolated plugin",
  adapter: "Adapter",
};

const STATE_LABELS: Record<MicrovacPluginSettings["state"], string> = {
  running: "Running",
  starting: "Starting",
  failed: "Failed",
  stopped: "Stopped",
};

const ISOLATED_STATUS_LABELS: Record<PluginRecord["status"], string> = {
  installed: "Installed",
  ready: "Running",
  disabled: "Disabled",
  error: "Error",
  upgrade_pending: "Upgrade pending",
  uninstalled: "Uninstalled",
};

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
}

/** Rows of the Installed tab: Microvac plugins, built-ins, isolated plugins, then npm adapters. */
export function installedRows({ microvac, builtIns = [], isolated = [], adapters = [] }: InstalledSources): InstalledRow[] {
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
      status: plugin.disabled ? "Disabled" : STATE_LABELS[plugin.state],
      failing: plugin.state === "failed",
      href: microvacPluginHref(plugin.id),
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
      status: STATE_LABELS[plugin.state],
      failing: plugin.state === "failed",
      href: null,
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
      status: ISOLATED_STATUS_LABELS[plugin.status],
      failing: plugin.status === "error",
      href: `${ISOLATED_PLUGIN_PATH}/${encodeURIComponent(plugin.id)}`,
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
      status: adapter.disabled ? "Disabled" : adapter.loaded ? "Running" : "Not loaded",
      failing: false,
      href: ADAPTERS_PATH,
    });
  }
  return rows;
}
