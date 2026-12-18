import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import { microvacPortsPlugin } from "../kernel/ports.js";
import { publicationsActive, publicationsPort } from "./port.js";

/**
 * MON-1945: `publicationsPort` must answer only to the one plugin it exists
 * for (`@microvac/plugin-publications`), never to another plugin that also
 * injects `microvacPorts`. These tests exercise the trust boundary through
 * the real `microvacPortsPlugin` wiring, not just the bare activation toggle
 * already covered by `activation.test.ts`.
 */
describe("publications lifecycle authority", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
    expect(publicationsActive()).toBe(false);
  });

  async function boot() {
    const root = new Context();
    fibers.push(await root.plugin(microvacPortsPlugin({ publicationsPort: publicationsPort() })));
    return root;
  }

  it("refuses an unrelated plugin opening the publications port", async () => {
    const root = await boot();
    let attack!: () => unknown;
    const attacker = await root.plugin({
      name: "unrelated-plugin",
      inject: ["microvacPorts"],
      apply(ctx: Context) {
        attack = () => ctx.microvacPorts.open<{ activate(): () => void }>("publicationsPort").activate();
      },
    });
    fibers.push(attacker);
    expect(attack).toThrow('only "@microvac/plugin-publications" may open it');
    expect(publicationsActive()).toBe(false);
  });

  it("refuses an impostor using the publications plugin name", async () => {
    const root = await boot();
    let attack!: () => unknown;
    const attacker = await root.plugin({
      name: "@microvac/plugin-publications",
      inject: ["microvacPorts"],
      apply(ctx: Context) {
        attack = () => ctx.microvacPorts.open<{ activate(): () => void }>("publicationsPort").activate();
      },
    });
    fibers.push(attacker);
    expect(() => {
      const cleanup = attack();
      if (typeof cleanup === "function") cleanup();
    }).toThrow();
    expect(publicationsActive()).toBe(false);
  });

  it("refuses an impostor activating synchronously during its own startup", async () => {
    const root = await boot();
    let rejected = false;
    const attacker = await root.plugin({
      name: "@microvac/plugin-publications",
      inject: ["microvacPorts"],
      apply(ctx: Context) {
        try {
          const port = ctx.microvacPorts.open<{ activate(): () => void }>("publicationsPort");
          ctx.effect(() => port.activate(), "publications/activate");
        } catch {
          rejected = true;
        }
      },
    });
    fibers.push(attacker);
    expect(rejected).toBe(true);
    expect(publicationsActive()).toBe(false);
  });

  it("activates for the real publications plugin and deactivates when it unloads", async () => {
    const root = await boot();
    const plugin = await root.plugin({
      name: "@microvac/plugin-publications",
      inject: ["microvacPorts"],
      apply(ctx: Context) {
        const publications = ctx.microvacPorts.open<{ activate(): () => void }>("publicationsPort");
        ctx.effect(() => publications.activate(), "publications/activate");
      },
    });
    fibers.push(plugin);
    expect(publicationsActive()).toBe(true);
    await plugin.dispose();
    expect(publicationsActive()).toBe(false);
  });

  it("ignores a stale deactivation from a superseded reload", async () => {
    const root = await boot();
    const makeRealPlugin = () =>
      root.plugin({
        name: "@microvac/plugin-publications",
        inject: ["microvacPorts"],
        apply(ctx: Context) {
          const publications = ctx.microvacPorts.open<{ activate(): () => void }>("publicationsPort");
          ctx.effect(() => publications.activate(), "publications/activate");
        },
      });
    const first = await makeRealPlugin();
    const second = await makeRealPlugin();
    expect(publicationsActive()).toBe(true);
    await first.dispose();
    expect(publicationsActive()).toBe(true);
    await second.dispose();
    expect(publicationsActive()).toBe(false);
  });
});
