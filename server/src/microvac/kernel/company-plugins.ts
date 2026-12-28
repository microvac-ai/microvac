import path from "node:path";
import { PluginStateStore } from "./plugin-state.js";

/**
 * Which plugins a company switched off for itself (ADR 0044, rule 1). The
 * instance installs a plugin, and it is on for every company until one
 * switches it off. Only the choice is stored here: the plugin keeps its data.
 */

export const COMPANY_PLUGINS_FILENAME = "microvac-company-plugins.json";

export class CompanyPlugins {
  private readonly store: PluginStateStore;

  constructor(directory: string) {
    this.store = new PluginStateStore(path.join(directory, COMPANY_PLUGINS_FILENAME));
  }

  /** Ids of the plugins that are off for the company. */
  async off(companyId: string): Promise<string[]> {
    return offIn(await this.store.read(companyId));
  }

  async setEnabled(companyId: string, pluginId: string, enabled: boolean): Promise<void> {
    await this.store.update(companyId, (state) => {
      const others = offIn(state).filter((id) => id !== pluginId);
      return { ...state, off: enabled ? others : [...others, pluginId].sort() };
    });
  }
}

function offIn(state: Record<string, unknown> | null): string[] {
  return Array.isArray(state?.off) ? state.off.filter((id): id is string => typeof id === "string") : [];
}

let active: CompanyPlugins | null = null;

/** The running kernel's choices, or null when no kernel runs. */
export function activeCompanyPlugins(): CompanyPlugins | null {
  return active;
}

export function mountCompanyPlugins(plugins: CompanyPlugins): () => void {
  active = plugins;
  return () => {
    if (active === plugins) active = null;
  };
}
