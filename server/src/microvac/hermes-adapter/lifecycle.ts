import type { Fiber } from "@deepseek-ai/cordis";
import {
  HERMES_ADAPTER_PLUGIN_ID,
  type MicrovacHermesAdapterActor,
  type MicrovacHermesAdapterSettings,
  type MicrovacPluginState,
} from "@paperclipai/shared";
import { fiberState, serverPackageJson } from "../kernel/builtins.js";
import type { HermesAdapterSettingsStore } from "./settings-store.js";

const HERMES_ADAPTER_PACKAGE = "@paperclipai/hermes-paperclip-adapter";
const HERMES_ADAPTER_DISPLAY_NAME = "Hermes adapter";
const HERMES_ADAPTER_DESCRIPTION =
  "Runs Hermes agents, on the local CLI or through a Hermes gateway (hermes_local, hermes_gateway).";

export interface HermesAdapterLifecycleDeps {
  store: HermesAdapterSettingsStore;
  /** Mounts the Hermes Cordis plugin on the kernel root; called synchronously. */
  mount: () => Fiber;
  /** Disposes the mounted fiber, unregistering its adapters (ctx.effect cleanup). */
  unmount: (fiber: Fiber) => Promise<void> | void;
}

/**
 * Mounts/unmounts the Hermes adapter's Cordis plugin on the kernel root
 * directly -- outside the `microvac.yml` Loader tree, so it stays available
 * before the legacy Paperclip server starts (ADR 0008) -- and toggles it
 * live from Settings > Plugins without a restart (ADR 0011).
 */
export class HermesAdapterLifecycle {
  private fiber: Fiber | undefined;

  constructor(private readonly deps: HermesAdapterLifecycleDeps) {
    if (deps.store.isEnabled()) this.mount();
  }

  get enabled(): boolean {
    return this.deps.store.isEnabled();
  }

  /** Persists the switch and mounts/unmounts the fiber accordingly. A no-op when already in that state. */
  async setEnabled(enabled: boolean, actor: MicrovacHermesAdapterActor): Promise<{ changed: boolean }> {
    const result = await this.deps.store.setEnabled(enabled, actor);
    if (result.changed) {
      if (enabled) this.mount();
      else await this.unmount();
    }
    return result;
  }

  describe(): Omit<MicrovacHermesAdapterSettings, "affectedAgents"> {
    const version = serverPackageJson(HERMES_ADAPTER_PACKAGE)?.version;
    return {
      id: HERMES_ADAPTER_PLUGIN_ID,
      name: HERMES_ADAPTER_PACKAGE,
      displayName: HERMES_ADAPTER_DISPLAY_NAME,
      description: HERMES_ADAPTER_DESCRIPTION,
      version: typeof version === "string" ? version : null,
      trustLevel: "internal",
      state: this.state(),
      enabled: this.enabled,
      changedAt: this.deps.store.changedAt(),
      changedBy: this.deps.store.changedBy(),
    };
  }

  private state(): MicrovacPluginState {
    return fiberState(this.fiber, !this.enabled);
  }

  private mount(): void {
    if (this.fiber) return;
    this.fiber = this.deps.mount();
  }

  private async unmount(): Promise<void> {
    const fiber = this.fiber;
    this.fiber = undefined;
    if (fiber) await this.deps.unmount(fiber);
  }
}

let active: HermesAdapterLifecycle | null = null;

/** The running kernel's Hermes adapter lifecycle, or null when no kernel runs. */
export function activeHermesAdapter(): HermesAdapterLifecycle | null {
  return active;
}

export function mountHermesAdapterLifecycle(lifecycle: HermesAdapterLifecycle): () => void {
  active = lifecycle;
  return () => {
    if (active === lifecycle) active = null;
  };
}
