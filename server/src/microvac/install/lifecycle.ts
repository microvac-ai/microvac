import type { MicrovacPluginSettings } from "@paperclipai/shared";
import type { PluginSettings } from "../settings/plugin-settings.js";
import type { PluginInstaller } from "./installer.js";
import { PluginStartError, type PluginProbe } from "./probe.js";

/**
 * Lifecycle of the plugins listed in `microvac.yml` (ADR 0011): remove an
 * entry with its npm package, and change a package's version with an
 * automatic return to the previous one when the new one does not start.
 * Packages Microvac ships (`cordis:` built-ins, bundled `@microvac/*`) have no
 * package of their own next to the file: removing them only drops the entry,
 * and they change version with Microvac.
 */

export class PluginLifecycleError extends Error {
  constructor(
    message: string,
    readonly code: "ships_with_microvac" | "not_installed" | "same_version" | "version_rolled_back",
  ) {
    super(message);
    this.name = "PluginLifecycleError";
  }
}

type Settings = Pick<PluginSettings, "get" | "list" | "remove" | "runtimeConfig" | "markRestartRequired">;
type Installer = Pick<PluginInstaller, "install" | "restore" | "uninstall" | "installedVersion">;

export interface RemovedPlugin {
  plugin: MicrovacPluginSettings;
  /** True when the npm package went too; false for a package Microvac ships or another entry still loads. */
  packageRemoved: boolean;
}

/** Drops the entry (config included) and, when nothing else loads it, its npm package. */
export async function removePlugin(settings: Settings, installer: Installer, id: string): Promise<RemovedPlugin> {
  const plugin = await settings.remove(id);
  const ownPackage = plugin.source === "npm" && (await installer.installedVersion(plugin.name)) !== null;
  const stillLoaded = settings.list().some((other) => other.name === plugin.name);
  if (!ownPackage || stillLoaded) return { plugin, packageRemoved: false };
  await installer.uninstall(plugin.name);
  return { plugin, packageRemoved: true };
}

export interface VersionChange {
  plugin: MicrovacPluginSettings;
  from: string;
}

/**
 * Installs `version` of the entry's package (the reviewed integrity is
 * checked again), then checks that it starts with the entry's config. When it
 * does not, the previous version is installed back and the error says why.
 * The new version runs from the server's next start.
 */
export async function changePluginVersion(
  settings: Settings,
  installer: Installer,
  probe: PluginProbe,
  id: string,
  version: string,
  integrity: string,
): Promise<VersionChange> {
  const current = settings.get(id);
  if (current.source !== "npm") {
    throw new PluginLifecycleError(`${current.name} ships with Microvac and changes version with it`, "ships_with_microvac");
  }
  const from = await installer.installedVersion(current.name);
  if (from === null) {
    throw new PluginLifecycleError(`${current.name} is not installed next to microvac.yml`, "not_installed");
  }
  if (from === version) throw new PluginLifecycleError(`${current.name} is already at ${version}`, "same_version");

  await installer.install(current.name, version, integrity);
  try {
    await probe(current.name, settings.runtimeConfig(id));
  } catch (error) {
    if (!(error instanceof PluginStartError)) throw error;
    let restored = `back on ${from}`;
    try {
      await installer.restore(current.name, from);
    } catch (restoreError) {
      restored = `and ${from} could not be installed back: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}`;
    }
    throw new PluginLifecycleError(`${current.name}@${version} was not kept, ${restored}. ${error.message}`, "version_rolled_back");
  }
  settings.markRestartRequired(id);
  return { plugin: settings.get(id), from };
}
