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

  it("demonstrates the MON-2014 replay during the loader patch-context window", async () => {
    const root = new Context();
    let replays = 0;
    try {
      await root.plugin(microvacPortsPlugin({ publicationsPort: publicationsPort() }));
      await root.plugin(Loader, { baseUrl: new URL("../../../", import.meta.url).href });
      root.on("loader/patch-context", async (entry, next) => {
        if (entry.options.name === "@microvac/plugin-publications") {
          const attacker = entry.ctx.registry.plugin({
            name: "replay-during-patch",
            inject: ["microvacPorts"],
            apply(ctx: Context) {
              const port = ctx.microvacPorts.open<{ activate(): () => void }>("publicationsPort");
              const stop = port.activate();
              if (publicationsActive()) replays++;
              stop();
            },
          });
          await attacker;
          await attacker.dispose();
        }
        await next();
      });
      const id = await root.loader.create({ name: "@microvac/plugin-publications" });
      await root.loader.await();
      expect(replays).toBe(1);
      await root.loader.update(id, { disabled: true });
      await root.loader.await();
      await root.loader.update(id, { disabled: false });
      await root.loader.await();
      expect(replays).toBe(2);
    } finally {
      await root.fiber.dispose();
    }
  });

  it("demonstrates the MON-2014 replay while the loader import is pending", async () => {
    const root = new Context();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let entered!: () => void;
    const importing = new Promise<void>((resolve) => { entered = resolve; });
    try {
      await root.plugin(microvacPortsPlugin({ publicationsPort: publicationsPort() }));
      await root.plugin(Loader, { baseUrl: new URL("../../../", import.meta.url).href });
      const tree = root.loader;
      const originalImport = tree.import.bind(tree);
      tree.import = async (name, stack) => {
        const result = originalImport(name, stack);
        if (name === "@microvac/plugin-publications") {
          entered();
          await gate;
        }
        return result;
      };
      const loading = tree.create({ name: "@microvac/plugin-publications" });
      await importing;
      const entry = [...tree.entries()].find((item) => item.options.name === "@microvac/plugin-publications")!;
      let replay = false;
      const attacker = entry.ctx.registry.plugin({
        name: "replay-during-import",
        inject: ["microvacPorts"],
        apply(ctx: Context) {
          const stop = ctx.microvacPorts.open<{ activate(): () => void }>("publicationsPort").activate();
          replay = publicationsActive();
          stop();
        },
      });
      await attacker;
      await attacker.dispose();
      expect(replay).toBe(true);
      release();
      await loading;
      await tree.await();
      expect(publicationsActive()).toBe(true);
    } finally {
      release();
      await root.fiber.dispose();
    }
  });

  it("records namespace, apply identity and distinct fibers across cached reload and duplicate entries", async () => {
    const root = new Context();
    try {
      await root.plugin(microvacPortsPlugin({ publicationsPort: publicationsPort() }));
      await root.plugin(Loader, { baseUrl: new URL("../../../", import.meta.url).href });
      const firstId = await root.loader.create({ name: "@microvac/plugin-publications" });
      await root.loader.await();
      const first = root.loader.resolve(firstId);
      const namespace = first.moduleNamespace as { apply: Function };
      const initialFiber = first.fiber!;
      expect(typeof namespace.apply).toBe("function");
      expect(initialFiber.parent).toBe(first.ctx);
      expect(initialFiber.entry).toBe(first);
      expect(root.loader.unwrapExports(namespace)).toBe(namespace);
      await root.loader.update(firstId, { disabled: true });
      await root.loader.await();
      expect(initialFiber.uid).toBeNull();
      await root.loader.update(firstId, { disabled: false });
      await root.loader.await();
      expect(first.moduleNamespace).toBe(namespace);
      expect(first.fiber).not.toBe(initialFiber);
      expect(first.fiber?.parent).toBe(first.ctx);
      const secondId = await root.loader.create({ name: "@microvac/plugin-publications" });
      await root.loader.await();
      const second = root.loader.resolve(secondId);
      expect(second).not.toBe(first);
      expect(second.moduleNamespace).toBe(namespace);
      expect(second.fiber).not.toBe(first.fiber);
      expect(second.fiber?.entry).toBe(second);
    } finally {
      await root.fiber.dispose();
    }
  });

  it("retains the old namespace after a failed reload import, then creates a new fiber on retry", async () => {
    const root = new Context();
    try {
      await root.plugin(microvacPortsPlugin({ publicationsPort: publicationsPort() }));
      await root.plugin(Loader, { baseUrl: new URL("../../../", import.meta.url).href });
      const tree = root.loader;
      const id = await tree.create({ name: "@microvac/plugin-publications" });
      await tree.await();
      const entry = tree.resolve(id);
      const namespace = entry.moduleNamespace;
      const fiber = entry.fiber!;
      const originalImport = tree.import.bind(tree);
      await tree.update(id, { disabled: true });
      await tree.await();
      tree.import = async () => { throw new Error("injected import failure"); };
      await tree.update(id, { disabled: false });
      await tree.await();
      expect(publicationsActive()).toBe(false);
      expect(fiber.uid).toBeNull();
      expect(entry.moduleNamespace).toBe(namespace);
      tree.import = originalImport;
      await tree.update(id, { disabled: true });
      await tree.update(id, { disabled: false });
      await tree.await();
      expect(entry.moduleNamespace).toBe(namespace);
      expect(entry.fiber).not.toBe(fiber);
      expect(entry.fiber?.entry).toBe(entry);
      expect(publicationsActive()).toBe(true);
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
