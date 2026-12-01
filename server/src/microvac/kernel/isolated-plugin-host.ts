import { Context, Service } from "@deepseek-ai/cordis";
import type { PluginWorkerManager } from "../../services/plugin-worker-manager.js";

declare module "@deepseek-ai/cordis" {
  interface Context {
    isolatedPluginHost: IsolatedPluginHost;
  }
}

/**
 * Kernel plugin that owns Paperclip's isolated plugin host: the worker
 * manager running out-of-process plugins with granted capabilities. The
 * legacy server receives the manager from here; stopping the plugin stops
 * every worker.
 */
export class IsolatedPluginHost extends Service {
  readonly workerManager: PluginWorkerManager;

  constructor(ctx: Context, createWorkerManager: () => PluginWorkerManager) {
    super(ctx, "isolatedPluginHost");
    this.workerManager = createWorkerManager();
    ctx.effect(() => () => this.workerManager.stopAll(), "microvac/isolated-plugin-host");
  }
}

export function isolatedPluginHostPlugin(createWorkerManager: () => PluginWorkerManager) {
  return {
    name: "microvac/isolated-plugin-host",
    apply(ctx: Context) {
      ctx.plugin(IsolatedPluginHost, createWorkerManager);
    },
  };
}
