import path from "node:path";
import { pathToFileURL } from "node:url";
import { Context } from "@deepseek-ai/cordis";
import Include from "@deepseek-ai/cordis-plugin-include";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import type { PluginWorkerManager } from "../../services/plugin-worker-manager.js";
import { activePluginSettings, mountPluginSettings } from "../settings/plugin-settings.js";
import * as hermesAdapterPlugin from "@paperclipai/hermes-paperclip-adapter/cordis";
import { HermesAdapterLifecycle, mountHermesAdapterLifecycle } from "../hermes-adapter/lifecycle.js";
import { HermesAdapterSettingsStore, HERMES_ADAPTER_STORE_FILENAME } from "../hermes-adapter/settings-store.js";
import { AdapterHost } from "./adapters.js";
import { SecretProviderHost } from "./secret-providers.js";
import * as vaultSealedBlockReason from "../secret-providers/block-reason.js";
import { BuiltInPlugins, CLIENT_BUILT_IN_DESCRIPTIONS, KERNEL_BUILT_INS, mountBuiltInPlugins } from "./builtins.js";
import * as defaultBlockReasons from "../block-reasons/defaults.js";
import { BlockReasonRegistry } from "../block-reasons/registry.js";
import { TaskModeRegistry } from "../task-modes/registry.js";
import { PUSH_PLUGIN_NAME, pushNotificationsPlugin } from "../push/notifier.js";
import { daneelPort } from "../daneel/port.js";
import { DANEEL_REGISTRY_FILENAME } from "../daneel/registry.js";
import { PUSH_STORE_FILENAME } from "../push/store.js";
import { taskRoutingPort } from "../task-routing/port.js";
import { mountTaskRoutingStore, TASK_ROUTING_STORE_FILENAME, TaskRoutingSettingsStore } from "../task-routing/settings-store.js";
import { CompanyPlugins, mountCompanyPlugins } from "./company-plugins.js";
import { corePort } from "./core-port.js";
import { probeMonitorsPort } from "../probe-monitors/port.js";
import { prCiMonitorPort } from "../pr-ci-monitor/registration-port.js";
import { secretRequestPort } from "../secret-requests/port.js";
import { publicationsPort, resolveTrustedPublicationsApply } from "../publications/port.js";
import { microvacPortsPlugin } from "./ports.js";
import { watchPlanPort } from "../watch-plan/port.js";
import { MICROVAC_MARKETPLACE_PLUGIN_NAME } from "@paperclipai/shared";
import { mountMarketplaceCompatibility } from "../marketplace/compatibility.js";
import { marketplacePlugin, readMarketplaceSources } from "../marketplace/sources.js";
import { resolveBundledPlugins } from "./bundled-plugins.js";
import { HookRegistry } from "./hooks.js";
import { CONFIG_JOURNAL_FILENAME } from "../config/journal.js";
import { configJournalPlugin } from "../config/hooks.js";
import { GLOBAL_POLICIES_FILENAME, GlobalPolicyStore, mountGlobalPolicies } from "../global-policies/store.js";
import { mcpSessionsPlugin } from "../mcp/hooks.js";
import { WebCarrier } from "./web-carrier.js";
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
 * file lists the plugins added on top of them, starting with Microvac's own.
 */
export const DEFAULT_ENTRIES: unknown[] = [
  { id: "issue-defaults", name: "@microvac/plugin-issue-defaults" },
  { id: "bottom-bar", name: "@microvac/plugin-bottom-bar" },
  { id: "decisions-native", name: "@microvac/plugin-decisions-native" },
  { id: "blocked", name: "@microvac/plugin-blocked" },
  { id: "openui-cards", name: "@microvac/plugin-openui-cards" },
  { id: "push-notifications", name: `cordis:${PUSH_PLUGIN_NAME}` },
  { id: "daneel", name: "@microvac/plugin-daneel" },
  { id: "task-routing", name: "@microvac/plugin-task-routing" },
  { id: "probe-monitors", name: "@microvac/plugin-probe-monitors" },
  { id: "pr-ci-monitor", name: "@microvac/plugin-pr-ci-monitor" },
  { id: "secret-requests", name: "@microvac/plugin-secret-requests" },
  { id: "home-overview", name: "@microvac/plugin-home-overview" },
];

/** Loader builtin name under which `microvac.yml` is mounted. */
const INCLUDE_BUILTIN = "microvac/include";

/**
 * Client plugins every Microvac page boots: the module system that serves
 * client plugins under `/plugins`, the slot registry core, and the React
 * renderer that owns the slot service. They resolve from the server package.
 */
export const BUILTIN_CLIENT_PLUGINS = [
  "@deepseek-ai/dsh-client-modules",
  "@deepseek-ai/dsh-client-ui-slots",
  "@deepseek-ai/dsh-client-ui-renderer",
] as const;

/** The server package root (`src/microvac/kernel` and `dist/microvac/kernel` both sit three levels below it). */
const SERVER_PACKAGE_URL = new URL("../../../", import.meta.url).href;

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
  const stopKernel = async () => {
    await root.fiber.dispose();
  };

  // Built-in plugins are applied without awaiting in between, so the legacy
  // server starts right away; microvac.yml loads alongside it.
  let configLoaded: Promise<unknown>;
  // Listed read-only in Settings > Plugins (ADR 0011).
  const builtIns = new BuiltInPlugins();
  try {
    root.effect(resolveBundledPlugins, "microvac/bundled-plugins");
    root.effect(() => mountBuiltInPlugins(builtIns), "microvac/built-in-plugins");
    // DSH compatibility crawl for Settings > Plugins > Marketplace (ADR 0011), started by a search.
    root.effect(
      () => mountMarketplaceCompatibility(path.dirname(options.configPath), () => readMarketplaceSources(activePluginSettings())),
      "microvac/marketplace-compatibility",
    );
    root.plugin(HookRegistry);
    root.plugin(WebCarrier);
    root.plugin(configJournalPlugin(path.join(path.dirname(options.configPath), CONFIG_JOURNAL_FILENAME)));
    // Microvac global policies: state and journal read by their server guards (MON-1611).
    const globalPolicies = new GlobalPolicyStore(path.join(path.dirname(options.configPath), GLOBAL_POLICIES_FILENAME));
    root.effect(() => mountGlobalPolicies(globalPolicies), "microvac/global-policies");
    root.plugin(mcpSessionsPlugin());
    root.plugin(AdapterHost);
    // Secret providers from trusted plugins (ADR 0023), Bitwarden first.
    root.plugin(SecretProviderHost);
    // Which plugins each company switched off for itself (ADR 0044).
    const companyPlugins = new CompanyPlugins(path.dirname(options.configPath));
    root.effect(() => mountCompanyPlugins(companyPlugins), "microvac/company-plugins");
    // Ports the bundled plugins open in their own context (MON-1837): task
    // routing, publications and Daneel start and stop with their plugin.
    // `corePort` is the general one (ADR 0044): a new plugin uses only that.
    const taskRoutingStore = new TaskRoutingSettingsStore(path.join(path.dirname(options.configPath), TASK_ROUTING_STORE_FILENAME));
    root.effect(() => mountTaskRoutingStore(taskRoutingStore), "microvac/task-routing-store");
    const daneelRegistryFile = path.join(path.dirname(options.configPath), DANEEL_REGISTRY_FILENAME);
    // The first plugin extracted from upstream: mounted directly on the root
    // (not through the Loader/microvac.yml) so it is registered before the
    // legacy server starts (ADR 0008). Activable from Settings > Plugins
    // without a restart, through its own store and fiber lifecycle (ADR 0021).
    const hermesAdapterStore = new HermesAdapterSettingsStore(
      path.join(path.dirname(options.configPath), HERMES_ADAPTER_STORE_FILENAME),
    );
    const hermesAdapterLifecycle = new HermesAdapterLifecycle({
      store: hermesAdapterStore,
      mount: () => root.plugin(hermesAdapterPlugin),
      unmount: (fiber) => fiber.dispose(),
    });
    root.effect(() => mountHermesAdapterLifecycle(hermesAdapterLifecycle), "microvac/hermes-adapter-lifecycle");
    builtIns.add(KERNEL_BUILT_INS.blockReasons, root.plugin(BlockReasonRegistry));
    root.plugin(defaultBlockReasons);
    root.plugin(vaultSealedBlockReason);
    builtIns.add(KERNEL_BUILT_INS.taskModes, root.plugin(TaskModeRegistry));
    builtIns.add(KERNEL_BUILT_INS.isolatedHost, root.plugin(isolatedPluginHostPlugin(options.createPluginWorkerManager)));
    builtIns.add(
      KERNEL_BUILT_INS.paperclip,
      root.plugin(
        legacyPaperclipPlugin<T>({
          start: options.startLegacyServer,
          settle: (result) => settle(result),
          signal: () => shutdownSignal,
        }),
      ),
    );
    configLoaded = (async () => {
      await root.plugin(Loader, { baseUrl: SERVER_PACKAGE_URL });
      // `publicationsPort`'s caller-identity check (MON-2083) needs the
      // trusted plugin's own `apply` reference resolved through the loader's
      // own `import()` (never a static or dynamic import in this module; see
      // `resolveTrustedPublicationsApply`'s doc), so ports mount here, right
      // after `Loader` and strictly before any entry (including
      // `microvac.yml`'s own) can start a plugin that opens one.
      const publicationsTrustedApply = await resolveTrustedPublicationsApply(root.loader);
      root.plugin(
        microvacPortsPlugin({
          taskRoutingPort: taskRoutingPort(taskRoutingStore),
          corePort: corePort(path.dirname(options.configPath)),
          publicationsPort: publicationsPort(publicationsTrustedApply, root.loader),
          probeMonitorsPort: probeMonitorsPort(),
          prCiMonitorPort: prCiMonitorPort(),
          secretRequestPort: secretRequestPort(),
          watchPlanPort: watchPlanPort(),
          daneelPort: daneelPort(daneelRegistryFile),
        }),
      );
      root.loader.builtins[PUSH_PLUGIN_NAME] = pushNotificationsPlugin(
        path.join(path.dirname(options.configPath), PUSH_STORE_FILENAME),
      );
      root.loader.builtins[MICROVAC_MARKETPLACE_PLUGIN_NAME] = marketplacePlugin();
      Object.assign(root.loader.builtins, options.builtins);
      for (const name of BUILTIN_CLIENT_PLUGINS) {
        const id = await root.loader.create({ name });
        builtIns.add({ id: name.split("/").at(-1)!, name, description: CLIENT_BUILT_IN_DESCRIPTIONS[name] ?? "" }, () => {
          try {
            return root.loader.resolve(id).fiber;
          } catch {
            return undefined;
          }
        });
      }
      // microvac.yml is mounted as a loader entry, so its entries belong to the
      // loader's tree: dsh-client-modules only serves the client faces of, and
      // syncs the config of, the entries it reaches through `loader.entries()`.
      root.loader.builtins[INCLUDE_BUILTIN] = Include;
      const includeId = await root.loader.create({
        name: `cordis:${INCLUDE_BUILTIN}`,
        config: { path: pathToFileURL(options.configPath).href, initial: DEFAULT_ENTRIES },
      });
      // A loader entry reports its failure to the logger; an unreadable or
      // invalid microvac.yml must stop the server instead.
      const include = root.loader.resolve(includeId);
      await include.fiber?.await();
      await root.loader.await();
      const tree = include.subtree as Include;
      include.ctx.effect(() => mountPluginSettings(tree), "microvac/plugin-settings");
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
