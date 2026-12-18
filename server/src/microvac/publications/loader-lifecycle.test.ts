import { Context } from "@deepseek-ai/cordis";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import { describe, expect, it } from "vitest";
import { microvacPortsPlugin } from "../kernel/ports.js";
import { publicationsActive, publicationsPort } from "./port.js";

describe("publications loader lifecycle", () => {
  it("revokes a retained port handle when the real plugin unloads", async () => {
    const root = new Context();
    let handle!: { activate(): () => void };
    try {
      const factory = publicationsPort();
      await root.plugin(microvacPortsPlugin({ publicationsPort: (owner) => {
        handle = factory(owner);
        return handle;
      } }));
      await root.plugin(Loader, { baseUrl: new URL("../../../", import.meta.url).href });
      const id = await root.loader.create({ name: "@microvac/plugin-publications" });
      await root.loader.await();
      expect(publicationsActive()).toBe(true);
      await root.loader.update(id, { disabled: true });
      await root.loader.await();
      expect(publicationsActive()).toBe(false);
      expect(() => {
        const cleanup = handle.activate();
        cleanup();
      }).toThrow();
      expect(publicationsActive()).toBe(false);
    } finally {
      await root.fiber.dispose();
    }
  });

  it("loads the bundled plugin, unloads it, and reloads it", async () => {
    const root = new Context();
    try {
      await root.plugin(microvacPortsPlugin({ publicationsPort: publicationsPort() }));
      await root.plugin(Loader, { baseUrl: new URL("../../../", import.meta.url).href });
      const id = await root.loader.create({ name: "@microvac/plugin-publications" });
      await root.loader.await();
      expect(publicationsActive()).toBe(true);
      await root.loader.update(id, { disabled: true });
      await root.loader.await();
      expect(publicationsActive()).toBe(false);
      await root.loader.update(id, { disabled: false });
      await root.loader.await();
      expect(publicationsActive()).toBe(true);
    } finally {
      await root.fiber.dispose();
    }
    expect(publicationsActive()).toBe(false);
  });
});
