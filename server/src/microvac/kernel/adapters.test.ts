import { afterEach, describe, expect, it } from "vitest";
import { Context } from "@deepseek-ai/cordis";
import type { ServerAdapterModule } from "@paperclipai/adapter-utils";
import { findServerAdapter, provideBuiltinServerAdapter, registerServerAdapter, unregisterServerAdapter } from "../../adapters/index.js";
import { AdapterHost } from "./adapters.js";

function fakeAdapter(type: string, label: string): ServerAdapterModule {
  return { type, label, execute: async () => ({ exitCode: 0, signal: null, timedOut: false }) } as unknown as ServerAdapterModule;
}

describe("AdapterHost", () => {
  const roots: Context[] = [];
  afterEach(async () => {
    for (const root of roots.splice(0)) await root.fiber.dispose();
  });

  it("registers the adapters a plugin provides until that plugin stops", async () => {
    const root = new Context();
    roots.push(root);
    root.plugin(AdapterHost);
    const adapter = fakeAdapter("microvac_test_adapter", "provided");
    const fiber = root.plugin({
      name: "provider",
      inject: ["adapters"],
      apply(ctx: Context) {
        ctx.adapters.provide(adapter);
      },
    });
    await fiber.await();
    expect(findServerAdapter("microvac_test_adapter")).toBe(adapter);
    await fiber.dispose();
    expect(findServerAdapter("microvac_test_adapter")).toBeNull();
  });
});

describe("provideBuiltinServerAdapter", () => {
  it("restores what the type pointed to before", () => {
    const first = fakeAdapter("microvac_test_restore", "first");
    const removeFirst = provideBuiltinServerAdapter(first);
    const second = fakeAdapter("microvac_test_restore", "second");
    const removeSecond = provideBuiltinServerAdapter(second);
    expect(findServerAdapter("microvac_test_restore")).toBe(second);
    removeSecond();
    expect(findServerAdapter("microvac_test_restore")).toBe(first);
    removeFirst();
    expect(findServerAdapter("microvac_test_restore")).toBeNull();
  });

  it("keeps an external override of a built-in type in front", () => {
    const removeBuiltin = provideBuiltinServerAdapter(fakeAdapter("hermes_local", "kernel"));
    const builtin = findServerAdapter("hermes_local");
    const external = fakeAdapter("hermes_local", "external");
    registerServerAdapter(external);
    try {
      const removeReloaded = provideBuiltinServerAdapter(fakeAdapter("hermes_local", "reloaded kernel"));
      expect(findServerAdapter("hermes_local")).toBe(external);
      removeReloaded();
      expect(findServerAdapter("hermes_local")).toBe(external);
    } finally {
      unregisterServerAdapter("hermes_local");
    }
    expect(findServerAdapter("hermes_local")).toBe(builtin);
    removeBuiltin();
    expect(findServerAdapter("hermes_local")).toBeNull();
  });
});
