import path from "node:path";
import { pathToFileURL } from "node:url";
import { Context } from "@deepseek-ai/cordis";
import Include from "@deepseek-ai/cordis-plugin-include";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import type { PluginWorkerManager } from "../../services/plugin-worker-manager.js";
import { HookRegistry } from "./hooks.js";
import { isolatedPluginHostPlugin } from "./isolated-plugin-host.js";
import {
  legacyPaperclipPlugin,
  type LegacyServer,
  type LegacyServerDeps,
  type ShutdownSignal,
} from "./legacy-paperclip.js";

export const MICROVAC_CONFIG_FILENAME = "microvac.yml";

/**
 * `microvac.yml` written when the file does not exist yet. The isolated plugin
 * host and the legacy plugin are built into the kernel and always run; the
 * file lists the plugins added on top of them.
 */
export const DEFAULT_ENTRIES: unknown[] = [];

export interface MicrovacServerOptions<T extends LegacyServer> {
  /** Absolute path of `microvac.yml`, the kernel's plugin list (Cordis loader format). */
  configPath: string;
  /** Starts the upstream Paperclip server; runs inside the legacy plugin. */
  startLegacyServer: (deps: LegacyServerDeps) => Promise<T>;
  /** Creates the isolated plugin host's worker manager. */
  createPluginWorkerManager: () => PluginWorkerManager;
  /** Extra in-process plugins addressable as `cordis:<key>` in `microvac.yml`. */
  builtins?: Record<string, unknown>;
}

/**
 * Boots the Microvac server kernel. The kernel loads `microvac.yml`, whose
 * default entries start the isolated plugin host and then the legacy
 * Paperclip server. Resolves with the legacy server once it listens; its
 * `shutdown` stops the whole kernel.
 */
export async function startMicrovacServer<T extends LegacyServer>(options: MicrovacServerOptions<T>): Promise<T> {
  let shutdownSignal: ShutdownSignal = "SIGTERM";
  let settle!: (result: { server: T } | { error: unknown }) => void;
  const legacyResult = new Promise<{ server: T } | { error: unknown }>((resolve) => {
    settle = resolve;
  });

  const root = new Context();
  root.baseUrl = pathToFileURL(path.dirname(options.configPath) + path.sep).href;
  const stopKernel = async () => {
    await root.fiber.dispose();
  };

  // Built-in plugins are applied without awaiting in between, so the legacy
  // server starts right away; microvac.yml loads alongside it.
  let configLoaded: Promise<unknown>;
  try {
    root.plugin(HookRegistry);
    root.plugin(isolatedPluginHostPlugin(options.createPluginWorkerManager));
    root.plugin(
      legacyPaperclipPlugin<T>({
        start: options.startLegacyServer,
        settle: (result) => settle(result),
        signal: () => shutdownSignal,
      }),
    );
    configLoaded = (async () => {
      await root.plugin(Loader, { baseUrl: root.baseUrl });
      Object.assign(root.loader.builtins, options.builtins);
      await root.plugin(Include, { path: options.configPath, initial: DEFAULT_ENTRIES });
      await root.loader.await();
    })();
  } catch (error) {
    await stopKernel();
    throw error;
  }

  const [result, config] = await Promise.all([
    legacyResult,
    configLoaded.then(
      () => null,
      (error: unknown) => ({ error }),
    ),
  ]);
  const failure = "error" in result ? result : config;
  if (failure) {
    await stopKernel();
    throw failure.error;
  }

  let stopping: Promise<void> | undefined;
  return {
    ...(result as { server: T }).server,
    shutdown: (signal: ShutdownSignal = "SIGTERM") => {
      shutdownSignal = signal;
      return (stopping ??= stopKernel());
    },
  };
}
