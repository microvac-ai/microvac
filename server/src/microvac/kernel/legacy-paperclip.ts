import type { Context } from "@deepseek-ai/cordis";
import type { PluginWorkerManager } from "../../services/plugin-worker-manager.js";

export type ShutdownSignal = "SIGINT" | "SIGTERM";

/** What the legacy Paperclip server receives from the kernel. */
export interface LegacyServerDeps {
  pluginWorkerManager: PluginWorkerManager;
}

/** The part of Paperclip's started server the kernel relies on. */
export interface LegacyServer {
  shutdown: (signal?: ShutdownSignal) => Promise<void>;
}

export interface LegacyPaperclipBinding<T extends LegacyServer> {
  start: (deps: LegacyServerDeps) => Promise<T>;
  /** Called once the server listens, or with the startup error. */
  settle: (result: { server: T } | { error: unknown }) => void;
  /** Signal forwarded to the legacy shutdown when the kernel stops it. */
  signal: () => ShutdownSignal;
}

/**
 * Kernel plugin wrapping the current Paperclip server (the legacy plugin).
 * It starts the whole upstream server with the isolated plugin host's worker
 * manager and shuts it down when the plugin stops.
 */
export function legacyPaperclipPlugin<T extends LegacyServer>(binding: LegacyPaperclipBinding<T>) {
  return {
    name: "microvac/legacy-paperclip",
    inject: ["isolatedPluginHost"],
    async apply(ctx: Context) {
      let server: T;
      try {
        server = await binding.start({ pluginWorkerManager: ctx.isolatedPluginHost.workerManager });
      } catch (error) {
        binding.settle({ error });
        throw error;
      }
      const shutdown = server.shutdown.bind(server);
      ctx.effect(() => () => shutdown(binding.signal()), "microvac/legacy-paperclip");
      binding.settle({ server });
    },
  };
}
