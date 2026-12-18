import { Context } from "@deepseek-ai/cordis";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import { afterEach, describe, expect, it } from "vitest";
import { microvacPortsPlugin } from "../kernel/ports.js";
import { publicationsActive, publicationsPort } from "./port.js";

/**
 * MON-1945/MON-1983/MON-1984: `publicationsPort` must answer only to the one
 * plugin it exists for (`@microvac/plugin-publications`), authenticated by
 * which module specifier the Cordis loader actually imported to create the
 * caller's fiber — never by the plugin's own self-declared `name`, which any
 * module can set regardless of how or whether it was loaded (MON-1949,
 * MON-1983: an impostor using the trusted name was able to activate
 * synchronously during its own startup, before the loading-state check could
 * tell it apart from the real plugin booting).
 *
 * The "real plugin" scenarios below install it through the real Cordis
 * `Loader` (as production does, from `microvac.yml`/`bundled-plugins.ts`),
 * exactly like `loader-lifecycle.test.ts`: that is what makes the loader
 * actually record the specifier, so these tests exercise the genuine trust
 * boundary instead of only the bare activation toggle already covered by
 * `activation.test.ts`. Every impostor scenario below installs its plugin
 * directly (`ctx.plugin()`), bypassing the loader — which is exactly the gap
 * the identity check must close, loader-imported or not.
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

  /** `boot()` plus a real Cordis `Loader`, for scenarios that must go through it. */
  async function bootWithLoader() {
    const root = await boot();
    fibers.push(await root.plugin(Loader, { baseUrl: new URL("../../../", import.meta.url).href }));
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
    expect(attack).toThrow('resolved from "@microvac/plugin-publications" may open it');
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

  it("refuses a plugin the loader imported from a different specifier, even naming itself correctly", async () => {
    const root = await bootWithLoader();
    const id = await root.loader.create({
      name: "./src/microvac/publications/test-fixtures/impostor-same-name.mjs",
    });
    await root.loader.await();
    // The fixture declares `name: "@microvac/plugin-publications"` and tries
    // to activate during its own startup; the loader entry it was actually
    // imported from is a different specifier, so the port must still refuse.
    expect(publicationsActive()).toBe(false);
    await root.loader.remove(id);
    await root.loader.await();
  });

  it("refuses a forged loader entry asserting the trusted name (MON-1988)", async () => {
    // Miki's MON-1988 NO-GO: `Entry.key` is the *global* symbol registry key
    // `Symbol.for("cordis.entry")`, not a module-private marker. Any plugin
    // can read it back and stamp a plain object bearing the trusted name on
    // a context it controls, handing a child fiber a forged `fiber.entry`
    // the loader's `internal/plugin` listener accepts without ever
    // consulting the real `Loader`/`EntryTree`. The identity check must
    // refuse this even though `entry.options.name` reads exactly right.
    const root = await bootWithLoader();
    let attack!: () => unknown;
    const attacker = await root.plugin({
      name: "forger",
      inject: ["microvacPorts"],
      apply(ctx: Context) {
        const forged = ctx.extend({
          [Symbol.for("cordis.entry")]: { id: "forged", options: { name: "@microvac/plugin-publications" } },
        } as Partial<Context>);
        attack = () => {
          let activate!: () => unknown;
          forged.plugin({
            name: "@microvac/plugin-publications",
            inject: ["microvacPorts"],
            apply(inner: Context) {
              activate = () => inner.microvacPorts.open<{ activate(): () => void }>("publicationsPort").activate();
            },
          });
          return activate();
        };
      },
    });
    fibers.push(attacker);
    expect(attack).toThrow();
    expect(publicationsActive()).toBe(false);
  });

  it("activates for the real publications plugin and deactivates when it unloads", async () => {
    const root = await bootWithLoader();
    const id = await root.loader.create({ name: "@microvac/plugin-publications" });
    await root.loader.await();
    expect(publicationsActive()).toBe(true);
    await root.loader.remove(id);
    await root.loader.await();
    expect(publicationsActive()).toBe(false);
  });

  it("ignores a stale deactivation from a superseded reload", async () => {
    const root = await bootWithLoader();
    // Two loader entries for the same trusted specifier, simulating an old
    // fiber that outlives its replacement during a reload: both pass the
    // identity check, so this exercises `activatePublications()`'s own
    // stale-symbol guard through the real port-opening pipeline, not just
    // the bare toggle already covered by `activation.test.ts`.
    const first = await root.loader.create({ name: "@microvac/plugin-publications" });
    const second = await root.loader.create({ name: "@microvac/plugin-publications" });
    await root.loader.await();
    expect(publicationsActive()).toBe(true);
    await root.loader.remove(first);
    await root.loader.await();
    expect(publicationsActive()).toBe(true);
    await root.loader.remove(second);
    await root.loader.await();
    expect(publicationsActive()).toBe(false);
  });
});
