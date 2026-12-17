import { activeConfigStores } from "../config/stores.js";
import { DaneelRegistry } from "./registry.js";

/**
 * The `daneelPort` the bundled `@microvac/plugin-daneel` plugin opens through
 * `microvacPorts` (MON-1837, MON-1839, ADR 0013): it lives while the plugin
 * runs. Holds the company Daneel registry (`microvac-daneel.json`, unchanged)
 * and, while the plugin runs, makes the recorded agent an implicit holder of
 * Configure Microvac.
 */

export interface DaneelConfig {
  codeChangeAssignee: string;
  defaultAdapterType: string;
}

export interface ActiveDaneel {
  registry: DaneelRegistry;
  config: DaneelConfig;
}

let active: ActiveDaneel | null = null;

/** The running plugin's state, or null when `microvac.yml` does not list it. */
export function activeDaneel(): ActiveDaneel | null {
  return active;
}

export interface DaneelPort {
  /** Activates Daneel with `config`; returns the disposer for the plugin's `ctx.effect`. */
  activate(config: DaneelConfig): () => void;
}

/** The `daneelPort` the Daneel plugin opens through `microvacPorts`: it lives while the plugin runs. */
export class DaneelPortService implements DaneelPort {
  constructor(private readonly registry: DaneelRegistry) {}

  activate(config: DaneelConfig): () => void {
    const state: ActiveDaneel = { registry: this.registry, config };
    active = state;
    const unregister = activeConfigStores()?.grants.addImplicitHolder((agent) => state.registry.isDaneel(agent));
    return () => {
      unregister?.();
      if (active === state) active = null;
    };
  }
}

/** The `daneelPort` factory `microvacPorts` declares, backed by the registry file at `registryFile`. */
export function daneelPort(registryFile: string) {
  const registry = new DaneelRegistry(registryFile);
  return () => new DaneelPortService(registry);
}
