import { Context, Service } from "@deepseek-ai/cordis";
import type { ServerAdapterModule } from "@paperclipai/adapter-utils";
import { provideBuiltinServerAdapter } from "../../adapters/registry.js";

declare module "@deepseek-ai/cordis" {
  interface Context {
    adapters: AdapterHost;
  }
}

/**
 * Kernel service through which plugins provide built-in adapters (the Hermes
 * adapter package is the first). An adapter belongs to the plugin that
 * provided it and leaves the registry when that plugin stops.
 */
export class AdapterHost extends Service {
  constructor(ctx: Context) {
    super(ctx, "adapters");
  }

  /** Registers `adapter` for the calling plugin; returns a function that removes it. */
  provide(adapter: ServerAdapterModule): () => void {
    const dispose = this.ctx.effect(() => provideBuiltinServerAdapter(adapter), `adapters/${adapter.type}`);
    return () => void dispose();
  }
}
