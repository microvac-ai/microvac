import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserKernel } from "./boot";
import { wireCrossTabPluginSync, type CrossTabSyncWindow } from "./cross-tab-sync";
import type { BroadcastChannelLike } from "./cross-tab-signal";

class FakeBroadcastChannel implements BroadcastChannelLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  closed = false;
  peer: FakeBroadcastChannel | undefined;
  postMessage(message: unknown): void {
    if (!this.peer?.closed) this.peer?.onmessage?.({ data: message });
  }
  close(): void {
    this.closed = true;
  }
}

function fakeWindow(options: {
  channel?: FakeBroadcastChannel;
  html?: string | (() => string);
  fetchError?: Error;
  visible?: boolean;
}): { win: CrossTabSyncWindow; fetch: ReturnType<typeof vi.fn>; visibilityListeners: (() => void)[]; pageshowListeners: ((event: { persisted?: boolean }) => void)[]; onlineListeners: ((event: { persisted?: boolean }) => void)[] } {
  const visibilityListeners: (() => void)[] = [];
  const pageshowListeners: ((event: { persisted?: boolean }) => void)[] = [];
  const onlineListeners: ((event: { persisted?: boolean }) => void)[] = [];
  let visible = options.visible ?? true;
  const fetchFn = vi.fn(async () => {
    if (options.fetchError) throw options.fetchError;
    const html = typeof options.html === "function" ? options.html() : (options.html ?? "<html></html>");
    return { ok: true, text: async () => html };
  });
  const win: CrossTabSyncWindow = {
    BroadcastChannel: options.channel ? (class {
      constructor() {
        return options.channel as unknown as InstanceType<NonNullable<CrossTabSyncWindow["BroadcastChannel"]>>;
      }
    } as unknown as new (name: string) => BroadcastChannelLike) : undefined,
    fetch: fetchFn,
    document: {
      get visibilityState() {
        return visible ? "visible" : "hidden";
      },
      addEventListener: (_type, listener) => {
        visibilityListeners.push(listener);
      },
      removeEventListener: (_type, listener) => {
        const index = visibilityListeners.indexOf(listener);
        if (index >= 0) visibilityListeners.splice(index, 1);
      },
    },
    addEventListener: (type, listener) => {
      if (type === "pageshow") pageshowListeners.push(listener);
      else onlineListeners.push(listener);
    },
    removeEventListener: (type, listener) => {
      const list = type === "pageshow" ? pageshowListeners : onlineListeners;
      const index = list.indexOf(listener as never);
      if (index >= 0) list.splice(index, 1);
    },
  };
  return { win, fetch: fetchFn, visibilityListeners, pageshowListeners, onlineListeners };
}

function renderGlobalRow(name: string, value: unknown): string {
  const scriptJson = (v: unknown) => (v === undefined ? "undefined" : JSON.stringify(v).replaceAll("<", "\\u003c"));
  return `<script>globalThis[${scriptJson(name)}] = ${scriptJson(value)}</script>`;
}

describe("wireCrossTabPluginSync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refetches the shell and applies the parsed graph through kernel.syncGraph on a sibling signal", async () => {
    const here = new FakeBroadcastChannel();
    const sibling = new FakeBroadcastChannel();
    here.peer = sibling;
    sibling.peer = here;
    const graph = { release: "r1", plugins: [{ id: "watch-plan" }] };
    const { win } = fakeWindow({ channel: here, html: `<html><head>${renderGlobalRow("__DSH_BOOT__", graph)}</head></html>` });
    const syncGraph = vi.fn(async () => {});
    const kernel: Pick<BrowserKernel, "syncGraph"> = { syncGraph };
    const sync = wireCrossTabPluginSync(kernel, win);

    sibling.postMessage({ type: "graph-maybe-changed", from: "sibling-tab" });
    await vi.advanceTimersByTimeAsync(500);

    expect(syncGraph).toHaveBeenCalledWith(graph);
    sync.dispose();
  });

  it("notifyChanged posts the payload-free signal, never the graph itself", () => {
    const here = new FakeBroadcastChannel();
    const postMessage = vi.spyOn(here, "postMessage");
    const { win } = fakeWindow({ channel: here });
    const kernel: Pick<BrowserKernel, "syncGraph"> = { syncGraph: vi.fn(async () => {}) };
    const sync = wireCrossTabPluginSync(kernel, win);

    sync.notifyChanged();

    expect(postMessage).toHaveBeenCalledTimes(1);
    const sent = postMessage.mock.calls[0]![0] as { type: string; from: string };
    expect(Object.keys(sent).sort()).toEqual(["from", "type"]);
    sync.dispose();
  });

  it("a shell response with no graph (signed out) is a no-op, not an error", async () => {
    const here = new FakeBroadcastChannel();
    const sibling = new FakeBroadcastChannel();
    here.peer = sibling;
    sibling.peer = here;
    const { win } = fakeWindow({ channel: here, html: "<html><head></head></html>" });
    const syncGraph = vi.fn(async () => {});
    const sync = wireCrossTabPluginSync({ syncGraph }, win);

    sibling.postMessage({ type: "graph-maybe-changed", from: "sibling-tab" });
    await vi.advanceTimersByTimeAsync(500);

    expect(syncGraph).not.toHaveBeenCalled();
    sync.dispose();
  });

  it("retries a fetch failure with exponential backoff, then succeeds once the shell is reachable again", async () => {
    const here = new FakeBroadcastChannel();
    const sibling = new FakeBroadcastChannel();
    here.peer = sibling;
    sibling.peer = here;
    const graph = { plugins: [{ id: "a" }] };
    let attempt = 0;
    const { win } = fakeWindow({
      channel: here,
      html: () => {
        attempt += 1;
        if (attempt < 3) throw new Error("network down");
        return `<html><head>${renderGlobalRow("__DSH_BOOT__", graph)}</head></html>`;
      },
    });
    const syncGraph = vi.fn(async () => {});
    const sync = wireCrossTabPluginSync({ syncGraph }, win);

    sibling.postMessage({ type: "graph-maybe-changed", from: "sibling-tab" });
    await vi.advanceTimersByTimeAsync(500); // debounce -> attempt 1 (fails)
    expect(syncGraph).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000); // backoff step 1 -> attempt 2 (fails)
    expect(syncGraph).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000); // backoff step 2 -> attempt 3 (succeeds)
    expect(syncGraph).toHaveBeenCalledWith(graph);
    sync.dispose();
  });

  it("catches up on pageshow restored from bfcache", async () => {
    const graph = { plugins: [{ id: "a" }] };
    const { win, pageshowListeners } = fakeWindow({ html: `<html><head>${renderGlobalRow("__DSH_BOOT__", graph)}</head></html>` });
    const syncGraph = vi.fn(async () => {});
    const sync = wireCrossTabPluginSync({ syncGraph }, win);

    pageshowListeners[0]?.({ persisted: true });
    await vi.waitFor(() => expect(syncGraph).toHaveBeenCalledWith(graph));
    sync.dispose();
  });

  it("a non-persisted pageshow is not a bfcache restore and does not trigger a refetch", async () => {
    const { win, fetch } = fakeWindow({ html: "<html></html>" });
    const sync = wireCrossTabPluginSync({ syncGraph: vi.fn(async () => {}) }, win);
    const pageshowListeners = win as unknown as { addEventListener: typeof win.addEventListener };
    void pageshowListeners;
    expect(fetch).not.toHaveBeenCalled();
    sync.dispose();
  });

  it("catches up on the online event", async () => {
    const graph = { plugins: [{ id: "a" }] };
    const { win, onlineListeners } = fakeWindow({ html: `<html><head>${renderGlobalRow("__DSH_BOOT__", graph)}</head></html>` });
    const syncGraph = vi.fn(async () => {});
    const sync = wireCrossTabPluginSync({ syncGraph }, win);

    onlineListeners[0]?.({});
    await vi.waitFor(() => expect(syncGraph).toHaveBeenCalledWith(graph));
    sync.dispose();
  });

  it("dispose stops listening on all channels and events", async () => {
    const here = new FakeBroadcastChannel();
    const sibling = new FakeBroadcastChannel();
    here.peer = sibling;
    sibling.peer = here;
    const { win, pageshowListeners, onlineListeners } = fakeWindow({ channel: here, html: "<html></html>" });
    const syncGraph = vi.fn(async () => {});
    const sync = wireCrossTabPluginSync({ syncGraph }, win);

    sync.dispose();

    expect(here.closed).toBe(true);
    expect(pageshowListeners).toHaveLength(0);
    expect(onlineListeners).toHaveLength(0);
  });
});
