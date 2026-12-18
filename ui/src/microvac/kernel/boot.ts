import { Context } from "@deepseek-ai/cordis";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import { BottomBarRegistry } from "../bottom-bar/registry";
import { PageRegistry } from "../pages/registry";
import { recordClientPluginFailures } from "./failures";
import { BrowserHooks } from "./hooks";
import { PaperclipSlotsPlugin } from "./paperclip-slots";
import { fromSiteRoot, loadBundleFromSiteRoot } from "./site-root";
import { markKernelSettled, markKernelStarting } from "./readiness";
import { platformModules, type PlatformModule } from "./static-modules";
import { wireCrossTabPluginSync, type CrossTabSyncWindow } from "./cross-tab-sync";

/**
 * Browser kernel: a Cordis context in the page whose plugins are the client
 * plugins the server kernel serves under `/plugins`. The server renders, into
 * the HTML shell, the module-system bootstrap (`window.__ModuleLoader__`) and
 * the boot graph (`window.__DSH_BOOT__`); this module turns them into running
 * client plugins without rebuilding the UI.
 */

/** Cordis fiber states (`FiberState` is a const enum, not importable at runtime). */
const FIBER_ACTIVE = 2;
const FIBER_PENDING = 0;

/** The part of the `dsh-client-modules` module system the kernel drives. */
interface ClientModuleSystem {
  readonly manifest: { readonly plugins: readonly { readonly id: string; readonly immediately?: boolean }[] };
  prefetch(id: string): Promise<void>;
  importError(id: string): Error | undefined;
  dispose(): Promise<void>;
  readonly entries: {
    start(loader: unknown, manifest: unknown): Promise<void>;
    /** Applies a freshly fetched Host graph (module URLs, revisions, dependencies, config), unlike the ids-only `reconcile`. */
    sync(graph: unknown): Promise<void>;
  };
}

interface ClientModuleLoaderFacade {
  create(options: {
    boot: unknown;
    staticModules: readonly PlatformModule[];
    loadBundle(url: string): Promise<void>;
    resolveAsset(reference: string): string;
  }): ClientModuleSystem;
}

export interface BrowserKernelWindow {
  location: { origin: string };
  __DSH_BOOT__?: unknown;
  __ModuleLoader__?: ClientModuleLoaderFacade;
}

interface UiRenderer {
  mount(container: HTMLElement): () => void;
}

export interface BrowserKernel {
  ctx: Context;
  dispose(): Promise<void>;
  /**
   * Reconciles running client plugins against a freshly served manifest:
   * starts an entry newly present (activation initially absent included),
   * stops an entry no longer present, and leaves every other entry running.
   * Never disposes the kernel or reloads the page.
   *
   * Limited to ids: it can only start an id this tab's module system was
   * already served (see `syncGraph` for a freshly fetched Host graph).
   */
  reconcile(manifest: { plugins: readonly { id: string }[] }): Promise<void>;
  /**
   * Applies a freshly fetched Host graph (module URLs, revisions, dependencies,
   * config) through the module system's own `ClientEntries.sync`, so an id
   * truly new to this tab can actually start, unlike ids-only `reconcile`.
   * A graph of another release is not applied; `sync` reports it instead of
   * throwing. Never disposes the kernel or reloads the page.
   */
  syncGraph(graph: unknown): Promise<void>;
}

export interface BootBrowserKernelOptions {
  win: BrowserKernelWindow;
  /** Element the slot renderer mounts the `root` slot into. */
  container: HTMLElement;
}

/**
 * Why a fiber failed: Cordis keeps the error its `apply` threw on the fiber
 * (state FAILED). Without it the reason was a bare "not active", and finding
 * a throwing `ctx.slots.register` took a debugger on the minified bundle.
 */
function activationError(fiber: unknown): string | undefined {
  const error = (fiber as { _error?: unknown })._error;
  if (error === undefined || error === null) return undefined;
  return `apply failed: ${error instanceof Error ? error.message : String(error)}`;
}

function inactiveEntries(ctx: Context, modules: ClientModuleSystem): { name: string; reason: string }[] {
  const failures: { name: string; reason: string }[] = [];
  for (const entry of ctx.loader.entries()) {
    const name = entry.options.name;
    const fiber = entry.fiber;
    if (fiber === undefined) {
      failures.push({ name, reason: `import failed${modules.importError(name) ? ` (${modules.importError(name)!.message})` : ""}` });
    } else if (fiber.state === FIBER_PENDING) {
      const missing = Object.keys(fiber.inject).filter((service) => ctx.get(service) === undefined);
      failures.push({ name, reason: `waiting for ${missing.join(", ") || "a service"}` });
    } else if (fiber.state !== FIBER_ACTIVE) {
      failures.push({ name, reason: activationError(fiber) ?? "not active" });
    }
  }
  return failures;
}

/**
 * Boots the browser kernel. Resolves undefined when the page was not served
 * by a server kernel (no bootstrap facade). Reports inactive client plugins
 * without discarding the other active entries.
 */
export async function bootBrowserKernel(options: BootBrowserKernelOptions): Promise<BrowserKernel | undefined> {
  const facade = options.win.__ModuleLoader__;
  if (facade === undefined) return undefined;
  const { origin } = options.win.location;
  const modules = facade.create({
    boot: options.win.__DSH_BOOT__,
    staticModules: platformModules(),
    loadBundle: loadBundleFromSiteRoot,
    resolveAsset: (reference) => fromSiteRoot(reference, origin),
  });
  const ctx = new Context();
  const dispose = async () => {
    try {
      await ctx.fiber.dispose();
    } finally {
      await modules.dispose();
    }
  };
  try {
    await Promise.all(
      modules.manifest.plugins
        .filter((row) => row.immediately)
        // Prefetch only starts transport early; the Loader import reports a bundle failure.
        .map((row) => modules.prefetch(row.id).catch(() => {})),
    );
    // Client plugins inject the UI hook points and the page slots, so they exist before any entry starts.
    await ctx.plugin(BrowserHooks);
    await ctx.plugin(PageRegistry);
    await ctx.plugin(BottomBarRegistry);
    // Declares Paperclip's and Microvac's slots (root occupant) as soon as the
    // `slots` entry provides its service, before any later client entry can
    // register into one of them. Plugged before the Loader, it waits for that
    // service and activates ahead of the entries waiting for it too.
    await ctx.plugin(PaperclipSlotsPlugin);
    await ctx.plugin(Loader);
    ctx.loader.internal = modules as never;
    await modules.entries.start(ctx.loader, modules.manifest);
    await ctx.loader.await();
    const failures = inactiveEntries(ctx, modules);
    recordClientPluginFailures(failures);
    if (failures.length > 0) {
      console.error(`microvac: client plugins did not activate\n${failures.map(({ name, reason }) => `${name}: ${reason}`).join("\n")}`);
    }
    await ctx.inject(["uiRenderer"], (scope) => {
      scope.effect(() => (scope.get("uiRenderer") as UiRenderer).mount(options.container), "microvac: slot renderer mount");
    });
    const reportFailures = () => {
      const failures = inactiveEntries(ctx, modules);
      recordClientPluginFailures(failures);
      if (failures.length > 0) {
        console.error(`microvac: client plugins did not activate\n${failures.map(({ name, reason }) => `${name}: ${reason}`).join("\n")}`);
      }
    };
    const reconcile = async (manifest: { plugins: readonly { id: string }[] }): Promise<void> => {
      const nextIds = new Set(manifest.plugins.map((row) => row.id));
      const currentEntries = [...ctx.loader.entries()];
      const currentIds = new Set(currentEntries.map((entry) => entry.options.name));
      // Stop an entry no longer served before starting new ones, so a plugin
      // renamed in place (removed id, added id) never runs both at once.
      for (const entry of currentEntries) {
        if (!nextIds.has(entry.options.name)) ctx.loader.remove(entry.id);
      }
      for (const id of nextIds) {
        if (!currentIds.has(id)) await ctx.loader.create({ name: id });
      }
      await ctx.loader.await();
      reportFailures();
    };
    const syncGraph = async (graph: unknown): Promise<void> => {
      await modules.entries.sync(graph);
      await ctx.loader.await();
      reportFailures();
    };
    return { ctx, dispose, reconcile, syncGraph };
  } catch (error) {
    await dispose().catch(() => {});
    throw error;
  }
}

let started: Promise<BrowserKernel | undefined> | undefined;

/**
 * Starts the page's browser kernel once. Its failure is reported on the
 * console and never stops the Microvac UI from rendering; routes provided by
 * page plugins wait for it (`readiness.ts`), then fall back to upstream pages.
 */
export function startBrowserKernel(): Promise<BrowserKernel | undefined> {
  if (started === undefined && (window as BrowserKernelWindow).__ModuleLoader__ !== undefined) markKernelStarting();
  started ??= (async () => {
    const container = document.createElement("div");
    container.id = "microvac-kernel";
    document.body.append(container);
    const kernel = await bootBrowserKernel({ win: window as BrowserKernelWindow, container });
    if (kernel !== undefined) {
      // Payload-free cross-tab lifecycle sync (docs/microvac/browser-kernel.md,
      // "Cross-tab plugin lifecycle sync"): tell sibling tabs this tab just
      // applied today's graph, and apply theirs when they signal back.
      const sync = wireCrossTabPluginSync(kernel, window as unknown as CrossTabSyncWindow);
      sync.notifyChanged();
      const originalDispose = kernel.dispose;
      kernel.dispose = async () => {
        sync.dispose();
        await originalDispose();
      };
    }
    return kernel;
  })()
    .catch((error: unknown) => {
      console.error(error);
      return undefined;
    })
    .finally(markKernelSettled);
  return started;
}
