import { describe, expect, it, vi } from "vitest";
import type { MicrovacHermesAdapterActor } from "@paperclipai/shared";
import type { HermesAdapterSettingsStore } from "./settings-store.js";
import { activeHermesAdapter, HermesAdapterLifecycle, mountHermesAdapterLifecycle } from "./lifecycle.js";

function fakeFiber(onDispose: () => void) {
  return { dispose: vi.fn(async () => onDispose()) } as unknown as import("@deepseek-ai/cordis").Fiber;
}

function fakeStore(initial: { enabled: boolean }): HermesAdapterSettingsStore {
  let state = { enabled: initial.enabled, changedAt: null as string | null, changedBy: null as MicrovacHermesAdapterActor | null };
  return {
    isEnabled: () => state.enabled,
    changedAt: () => state.changedAt,
    changedBy: () => state.changedBy,
    setEnabled: vi.fn(async (enabled: boolean, actor: MicrovacHermesAdapterActor) => {
      if (state.enabled === enabled) return { changed: false };
      state = { enabled, changedAt: "2026-12-16T00:00:00.000Z", changedBy: actor };
      return { changed: true };
    }),
  } as unknown as HermesAdapterSettingsStore;
}

describe("HermesAdapterLifecycle", () => {
  it("mounts at construction when the store starts enabled", () => {
    const mount = vi.fn(() => fakeFiber(() => {}));
    const unmount = vi.fn();
    new HermesAdapterLifecycle({ store: fakeStore({ enabled: true }), mount, unmount });
    expect(mount).toHaveBeenCalledTimes(1);
  });

  it("does not mount at construction when the store starts disabled", () => {
    const mount = vi.fn(() => fakeFiber(() => {}));
    const unmount = vi.fn();
    const lifecycle = new HermesAdapterLifecycle({ store: fakeStore({ enabled: false }), mount, unmount });
    expect(mount).not.toHaveBeenCalled();
    expect(lifecycle.enabled).toBe(false);
    expect(lifecycle.describe().state).toBe("stopped");
  });

  it("unmounts (disposes the fiber) when switched off, and re-mounts a fresh fiber when switched back on", async () => {
    let disposed = false;
    const mount = vi.fn(() => fakeFiber(() => {
      disposed = true;
    }));
    const unmount = vi.fn(async (fiber: { dispose: () => Promise<void> }) => {
      await fiber.dispose();
    });
    const lifecycle = new HermesAdapterLifecycle({ store: fakeStore({ enabled: true }), mount, unmount });
    expect(mount).toHaveBeenCalledTimes(1);

    const actor = { type: "user", id: "u1" };
    const result = await lifecycle.setEnabled(false, actor);
    expect(result.changed).toBe(true);
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(disposed).toBe(true);
    expect(lifecycle.enabled).toBe(false);

    const result2 = await lifecycle.setEnabled(true, actor);
    expect(result2.changed).toBe(true);
    expect(mount).toHaveBeenCalledTimes(2);
    expect(lifecycle.enabled).toBe(true);
  });

  it("is a no-op when asked to switch to its current state, and does not touch the fiber", async () => {
    const mount = vi.fn(() => fakeFiber(() => {}));
    const unmount = vi.fn();
    const lifecycle = new HermesAdapterLifecycle({ store: fakeStore({ enabled: true }), mount, unmount });
    const result = await lifecycle.setEnabled(true, { type: "user", id: "u1" });
    expect(result.changed).toBe(false);
    expect(mount).toHaveBeenCalledTimes(1);
    expect(unmount).not.toHaveBeenCalled();
  });

  it("registers and clears the active singleton", () => {
    const lifecycle = new HermesAdapterLifecycle({ store: fakeStore({ enabled: false }), mount: () => fakeFiber(() => {}), unmount: vi.fn() });
    expect(activeHermesAdapter()).toBeNull();
    const unregister = mountHermesAdapterLifecycle(lifecycle);
    expect(activeHermesAdapter()).toBe(lifecycle);
    unregister();
    expect(activeHermesAdapter()).toBeNull();
  });

  it("describe() reports the package identity and current toggle metadata", async () => {
    const lifecycle = new HermesAdapterLifecycle({
      store: fakeStore({ enabled: true }),
      mount: () => fakeFiber(() => {}),
      unmount: vi.fn(async (fiber: { dispose: () => Promise<void> }) => fiber.dispose()),
    });
    const before = lifecycle.describe();
    expect(before.id).toBe("hermes-adapter");
    expect(before.name).toBe("@paperclipai/hermes-paperclip-adapter");
    expect(before.trustLevel).toBe("internal");
    expect(before.enabled).toBe(true);
    expect(before.changedAt).toBeNull();

    await lifecycle.setEnabled(false, { type: "user", id: "u1" });
    const after = lifecycle.describe();
    expect(after.enabled).toBe(false);
    expect(after.changedAt).not.toBeNull();
    expect(after.changedBy).toEqual({ type: "user", id: "u1" });
  });
});
