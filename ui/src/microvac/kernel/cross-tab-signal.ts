/**
 * Payload-free cross-tab signal for "this browser profile's client plugin
 * graph may have changed" (docs/microvac/browser-kernel.md, "Cross-tab plugin
 * lifecycle sync"). Only a `{type, from}` marker ever crosses the channel: no
 * graph, ids, revision or config. A receiving tab must refetch its own shell
 * to learn anything, so principal isolation stays enforced by the server,
 * never by trusting a sibling tab's payload.
 *
 * No `BroadcastChannel` falls back to doing nothing, never to persisting
 * anything to `localStorage` (a same-origin disk relay would leak an owner's
 * config indefinitely across logout, and could hand a signed-out or
 * differently-typed tab another principal's data).
 */

const MESSAGE_TYPE = "graph-maybe-changed";

interface SignalMessage {
  readonly type: typeof MESSAGE_TYPE;
  readonly from: string;
}

function isSignalMessage(data: unknown): data is SignalMessage {
  return typeof data === "object" && data !== null && (data as { type?: unknown }).type === MESSAGE_TYPE && typeof (data as { from?: unknown }).from === "string";
}

/** The slice of `BroadcastChannel` this module drives. */
export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface CrossTabPluginSignal {
  /** Tells sibling tabs the graph may have changed; a no-op without a channel. */
  notify(): void;
  /** Stops listening and releases the channel. Idempotent. */
  dispose(): void;
}

export interface CrossTabPluginSignalOptions {
  /** Opens the channel, or returns undefined when `BroadcastChannel` is unavailable. Never falls back to `localStorage`. */
  openChannel(): BroadcastChannelLike | undefined;
  /** Debounced (while visible) or deferred (while hidden) reaction to an accepted sibling signal. */
  onChange(): void;
  /** Whether the tab is currently visible. */
  isVisible(): boolean;
  /** Subscribes to the tab becoming visible; returns an unsubscribe. */
  onVisible(listener: () => void): () => void;
  /** Debounce window while visible, in ms. Default 500. */
  debounceMs?: number;
}

/** Random per-tab id, only ever used to ignore this tab's own broadcast echo. */
function randomTabId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createCrossTabPluginSignal(options: CrossTabPluginSignalOptions): CrossTabPluginSignal {
  const tabId = randomTabId();
  const channel = options.openChannel();
  const debounceMs = options.debounceMs ?? 500;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let pendingWhileHidden = false;
  let unsubscribeVisible: (() => void) | undefined;

  const fireOrDefer = () => {
    if (options.isVisible()) {
      pendingWhileHidden = false;
      options.onChange();
    } else {
      pendingWhileHidden = true;
    }
  };

  const scheduleDebounced = () => {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      fireOrDefer();
    }, debounceMs);
  };

  if (channel) {
    channel.onmessage = (event) => {
      const data = event.data as unknown;
      if (!isSignalMessage(data) || data.from === tabId) return;
      scheduleDebounced();
    };
    unsubscribeVisible = options.onVisible(() => {
      if (pendingWhileHidden) fireOrDefer();
    });
  }

  return {
    notify() {
      channel?.postMessage({ type: MESSAGE_TYPE, from: tabId } satisfies SignalMessage);
    },
    dispose() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      unsubscribeVisible?.();
      channel?.close();
    },
  };
}
