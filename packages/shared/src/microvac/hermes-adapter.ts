import type { MicrovacPluginState } from "./plugin-settings.js";
import type { MicrovacTrustLevel } from "./trust.js";

/**
 * The Hermes adapter (ADR 0008 / ADR 0011): an activable bundled plugin kept
 * out of `microvac.yml` because its fibers must be mounted before the legacy
 * Paperclip server starts (any run can need `hermes_local`/`hermes_gateway`
 * from its very first heartbeat). Settings > Plugins shows it with its own
 * on/off switch and endpoints, next to the `microvac.yml`-driven plugins.
 */

export const HERMES_ADAPTER_PLUGIN_ID = "hermes-adapter";

export interface MicrovacHermesAdapterActor {
  type: string;
  id: string;
}

/** An agent whose configured adapter type would stop working if the plugin is switched off. */
export interface MicrovacHermesAdapterAffectedAgent {
  id: string;
  name: string;
  companyId: string;
  companyName: string;
  adapterType: string;
}

export interface MicrovacHermesAdapterSettings {
  id: typeof HERMES_ADAPTER_PLUGIN_ID;
  name: string;
  displayName: string;
  description: string;
  version: string | null;
  trustLevel: MicrovacTrustLevel;
  state: MicrovacPluginState;
  enabled: boolean;
  changedAt: string | null;
  changedBy: MicrovacHermesAdapterActor | null;
  /** Agents across every company on the instance whose run would fail cleanly if switched off. */
  affectedAgents: MicrovacHermesAdapterAffectedAgent[];
}

export interface UpdateMicrovacHermesAdapterEnabled {
  enabled: boolean;
}
