import type { BrowserKernel } from "./boot";
import { parseBootGraph } from "./boot-graph-parser";
import { createCrossTabPluginSignal, type BroadcastChannelLike, type CrossTabPluginSignal } from "./cross-tab-signal";

const CHANNEL_NAME = "microvac:client-plugin-graph";

/** The slice of `window`/`document` this module drives. */
export interface CrossTabSyncWindow {
  BroadcastChannel?: new (name: string) => BroadcastChannelLike;
  fetch(input: string, init?: { credentials?: "same-origin"; cache?: "no-store" }): Promise<{ ok: boolean; text(): Promise<string> }>;
  document: { visibilityState: string; addEventListener(type: "visibilitychange", listener: () => void): void; removeEventListener(type: "visibilitychange", listener: () => void): void };
  addEventListener(type: "pageshow" | "online", listener: (event: { persisted?: boolean }) => void): void;
  removeEventListener(type: "pageshow" | "online", listener: (event: { persisted?: boolean }) => void): void;
}

export interface CrossTabPluginSync {
  /** Tells sibling tabs this tab just applied a graph change (boot, or a Settings > Plugins change). */
  notifyChanged(): void;
  dispose(): void;
}

const BACKOFF_STEPS_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];

/**
 * Wires the payload-free cross-tab signal to this tab's kernel: on a sibling
 * tab's signal (or this tab waking from bfcache/offline), refetches its own
 * shell, parses the refreshed `__DSH_BOOT__` graph and applies it through
 * `kernel.syncGraph`. Never trusts a sibling tab's data directly; the server
 * renders the refetched shell for this tab's own session.
 */
export function wireCrossTabPluginSync(kernel: Pick<BrowserKernel, "syncGraph">, win: CrossTabSyncWindow): CrossTabPluginSync {
  let backoffIndex = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const applyLatestGraph = async (): Promise<void> => {
    try {
      const response = await win.fetch("/", { credentials: "same-origin", cache: "no-store" });
      const html = await response.text();
      const graph = parseBootGraph(html);
      if (graph === undefined) return; // signed out, or a shell with no kernel: not an error
      await kernel.syncGraph(graph);
      backoffIndex = 0;
    } catch (error) {
      console.error("microvac: cross-tab plugin sync failed, retrying with backoff", error);
      const delay = BACKOFF_STEPS_MS[Math.min(backoffIndex, BACKOFF_STEPS_MS.length - 1)]!;
      backoffIndex += 1;
      retryTimer = setTimeout(() => void applyLatestGraph(), delay);
    }
  };

  const signal: CrossTabPluginSignal = createCrossTabPluginSignal({
    openChannel: () => (win.BroadcastChannel ? new win.BroadcastChannel(CHANNEL_NAME) : undefined),
    onChange: () => void applyLatestGraph(),
    isVisible: () => win.document.visibilityState === "visible",
    onVisible: (listener) => {
      const handler = () => {
        if (win.document.visibilityState === "visible") listener();
      };
      win.document.addEventListener("visibilitychange", handler);
      return () => win.document.removeEventListener("visibilitychange", handler);
    },
  });

  const onPageshow = (event: { persisted?: boolean }) => {
    if (event.persisted) void applyLatestGraph();
  };
  const onOnline = () => void applyLatestGraph();
  win.addEventListener("pageshow", onPageshow);
  win.addEventListener("online", onOnline);

  return {
    notifyChanged: () => signal.notify(),
    dispose: () => {
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      win.removeEventListener("pageshow", onPageshow);
      win.removeEventListener("online", onOnline);
      signal.dispose();
    },
  };
}
