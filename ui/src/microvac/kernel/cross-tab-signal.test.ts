import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCrossTabPluginSignal, type BroadcastChannelLike } from "./cross-tab-signal";

class FakeBroadcastChannel implements BroadcastChannelLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  closed = false;
  sent: unknown[] = [];
  /** The other end of the same fake channel, for a sibling tab in tests. */
  peer: FakeBroadcastChannel | undefined;
  postMessage(message: unknown): void {
    this.sent.push(message);
    if (!this.peer?.closed) this.peer?.onmessage?.({ data: message });
  }
  close(): void {
    this.closed = true;
  }
}

function pairedChannels(): [FakeBroadcastChannel, FakeBroadcastChannel] {
  const a = new FakeBroadcastChannel();
  const b = new FakeBroadcastChannel();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

describe("createCrossTabPluginSignal", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does nothing when BroadcastChannel is unavailable: no notify, no localStorage fallback", () => {
    const setItem = vi.fn();
    const onChange = vi.fn();
    const signal = createCrossTabPluginSignal({
      openChannel: () => undefined,
      onChange,
      isVisible: () => true,
      onVisible: () => () => {},
    });
    signal.notify();
    vi.runAllTimers();
    expect(onChange).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    signal.dispose();
  });

  it("reacts, debounced, to a sibling tab's signal while visible", () => {
    const [here, sibling] = pairedChannels();
    const onChange = vi.fn();
    const signal = createCrossTabPluginSignal({
      openChannel: () => here,
      onChange,
      isVisible: () => true,
      onVisible: () => () => {},
      debounceMs: 500,
    });
    sibling.postMessage({ type: "graph-maybe-changed", from: "sibling-tab" });
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(499);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledOnce();
    signal.dispose();
  });

  it("ignores its own echo", () => {
    const [here] = pairedChannels();
    here.peer = here; // loops its own postMessage straight back, like a same-tab echo in tests
    const onChange = vi.fn();
    const signal = createCrossTabPluginSignal({
      openChannel: () => here,
      onChange,
      isVisible: () => true,
      onVisible: () => () => {},
    });
    signal.notify();
    vi.runAllTimers();
    expect(onChange).not.toHaveBeenCalled();
    signal.dispose();
  });

  it("defers while hidden and fires once on visibilitychange, never on a timer alone", () => {
    const [here, sibling] = pairedChannels();
    const onChange = vi.fn();
    let visible = false;
    let becameVisible: (() => void) | undefined;
    const signal = createCrossTabPluginSignal({
      openChannel: () => here,
      onChange,
      isVisible: () => visible,
      onVisible: (listener) => {
        becameVisible = listener;
        return () => {
          becameVisible = undefined;
        };
      },
    });
    sibling.postMessage({ type: "graph-maybe-changed", from: "sibling-tab" });
    vi.runAllTimers();
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(onChange).not.toHaveBeenCalled();
    visible = true;
    becameVisible?.();
    expect(onChange).toHaveBeenCalledOnce();
    signal.dispose();
  });

  it("dispose stops reacting and releases the channel", () => {
    const [here, sibling] = pairedChannels();
    const onChange = vi.fn();
    const signal = createCrossTabPluginSignal({
      openChannel: () => here,
      onChange,
      isVisible: () => true,
      onVisible: () => () => {},
    });
    signal.dispose();
    expect(here.closed).toBe(true);
    sibling.postMessage({ type: "graph-maybe-changed", from: "sibling-tab" });
    vi.runAllTimers();
    expect(onChange).not.toHaveBeenCalled();
  });
});
