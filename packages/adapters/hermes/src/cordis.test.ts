import { describe, expect, it } from "vitest";
import type { ServerAdapterModule } from "@paperclipai/adapter-utils";
import * as plugin from "./cordis.js";

describe("Hermes Cordis plugin", () => {
  it("is a Cordis plugin that needs the kernel's adapters service", () => {
    expect(plugin.name).toBe("@paperclipai/hermes-paperclip-adapter");
    expect(plugin.inject).toEqual(["adapters"]);
    expect(typeof plugin.apply).toBe("function");
  });

  it("provides hermes_local and hermes_gateway to the kernel", () => {
    const provided: ServerAdapterModule[] = [];
    plugin.apply({ adapters: { provide: (adapter) => { provided.push(adapter); return () => {}; } } });
    expect(provided.map((adapter) => [adapter.type, adapter.runtimeToolDelivery])).toEqual([
      ["hermes_local", "environment"],
      ["hermes_gateway", "invocation_context"],
    ]);
    expect(provided[0]!.runSettings?.effortKey).toBe("reasoningEffort");
    expect(typeof provided[1]!.execute).toBe("function");
  });
});
