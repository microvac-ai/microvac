import { Context } from "@deepseek-ai/cordis";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import { describe, expect, it } from "vitest";
import { microvacPortsPlugin } from "../kernel/ports.js";
import { publicationsActive, publicationsPort } from "./port.js";

describe("publications loader lifecycle", () => {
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
