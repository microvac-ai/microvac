import { Context } from "@deepseek-ai/cordis";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import { afterEach, describe, expect, it } from "vitest";
import { microvacPortsPlugin } from "../kernel/ports.js";
import { publicationsActive, publicationsPort, resolveTrustedPublicationsApply } from "./port.js";

/**
 * MON-1945/MON-1983/MON-1984: `publicationsPort` must answer only to the one
 * plugin it exists for (`@microvac/plugin-publications`), authenticated by
 * `fiber.runtime.callback` — the exact `apply` function the Cordis
 * `RegistryService` recorded for the caller's fiber, resolved once through
 * the real `Loader`'s own `import()` (MON-2083) — never by the plugin's own
 * self-declared `name`, which any module can set regardless of how or
 * whether it was loaded (MON-1949, MON-1983: an impostor using the trusted
 * name was able to activate synchronously during its own startup, before
 * the loading-state check could tell it apart from the real plugin
 * booting), and never by `Loader`/`EntryTree` bookkeeping alone
 * (`entry.ctx`/`entry.fiber`/`Entry.key`, all forgeable or replayable from
 * inside the same process: MON-1988, MON-1993, MON-1996, MON-2004, MON-2014).
 *
 * `boot()` below always installs a real Cordis `Loader` (as production does,
 * from `microvac.yml`/`bundled-plugins.ts`) purely to resolve the trusted
 * `apply` reference through it, exactly like `loader-lifecycle.test.ts` —
 * even for scenarios whose attacker plugin never goes through the loader
 * itself (`ctx.plugin()` directly), since the identity check does not care
 * how the attacker was installed, only whose `apply` it carries.
 */
describe("publications lifecycle authority", () => {
  const fibers: { dispose(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const fiber of fibers.splice(0)) await fiber.dispose();
    expect(publicationsActive()).toBe(false);
  });

  async function boot() {
    const root = new Context();
    fibers.push(await root.plugin(Loader, { baseUrl: new URL("../../../", import.meta.url).href }));
    const trustedApply = await resolveTrustedPublicationsApply(root.loader);
    fibers.push(await root.plugin(microvacPortsPlugin({ publicationsPort: publicationsPort(trustedApply, root.loader) })));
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
    expect(attack).toThrow('own "apply" callback may open it');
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
    const root = await boot();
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
    const root = await boot();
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

  it("refuses a plugin replaying the real plugin's own loader entry (MON-1993)", async () => {
    // Miki's MON-1993 NO-GO: tree membership alone is not enough. `Loader`
    // exposes `entries()` publicly, and `owner.get("loader")` — already
    // required by `verifiedEntryName` to resolve by id — hands any plugin
    // that same `Loader` instance. An attacker does not need to forge an
    // `Entry` object: it can fetch the real plugin's own, loader-owned
    // `Entry` and replay it on its own fiber via `ctx.extend({ [Entry.key]:
    // realEntry }).plugin(attacker)`. The loader's `internal/plugin`
    // listener then sets the attacker's fresh fiber's `.entry` to
    // `realEntry`, and `loader.resolve(realEntry.id) === realEntry` still
    // holds, so the tree-membership check alone would pass. Only the
    // reverse link `fiber.parent === entry.ctx` tells them apart: the real
    // entry's own `.ctx` is never reachable by reference from outside the
    // loader, so the attacker's own fiber (parented by its own `ctx.extend`
    // result) never satisfies it.
    const root = await boot();
    const id = await root.loader.create({ name: "@microvac/plugin-publications" });
    await root.loader.await();
    expect(publicationsActive()).toBe(true);

    const attacker = await root.plugin({
      name: "entry-thief",
      inject: ["microvacPorts"],
      async apply(ctx: Context) {
        const loader = ctx.get("loader") as { entries(): Iterable<{ id: string; options: { name: string } }> };
        let realEntry: { id: string; options: { name: string } } | undefined;
        for (const entry of loader.entries()) {
          if (entry.options.name === "@microvac/plugin-publications") realEntry = entry;
        }
        if (!realEntry) throw new Error("test setup: real entry not found");
        const stolen = ctx.extend({ [Symbol.for("cordis.entry")]: realEntry } as Partial<Context>);
        // Reusing a real, already-loaded `Entry` (unlike MON-1988's plain
        // forged object) makes Cordis resolve the nested plugin's injected
        // dependencies asynchronously, so its `apply` — and any throw from
        // it — only surfaces once the returned fiber is awaited.
        await expect(
          stolen.plugin({
            name: "@microvac/plugin-publications",
            inject: ["microvacPorts"],
            apply(inner: Context) {
              inner.microvacPorts.open<{ activate(): () => void }>("publicationsPort").activate();
            },
          }),
        ).rejects.toThrow('own "apply" callback may open it');
      },
    });
    fibers.push(attacker);

    await root.loader.remove(id);
    await root.loader.await();
    expect(publicationsActive()).toBe(false);
  });

  it("refuses a plugin calling the real entry's own ctx directly (MON-1996)", async () => {
    // Miki's MON-1996 NO-GO: `Entry.ctx` is a public class field, not
    // `#ctx` (`cordis-plugin-loader` `entry.ts`). An attacker holding the
    // real, already-loaded `Entry` (via `owner.get("loader").entries()`,
    // same access MON-1993's fix already required) does not need to forge a
    // context at all: it can call `realEntry.ctx.registry.plugin(attacker)`
    // directly. That produces a *second* fiber whose `.parent` genuinely
    // *is* `entry.ctx` (not a forgery), which the MON-1993 fix's
    // `fiber.parent === entry.ctx` check alone cannot distinguish from the
    // fiber `Entry._init()` itself created.
    const root = await boot();
    const id = await root.loader.create({ name: "@microvac/plugin-publications" });
    await root.loader.await();
    expect(publicationsActive()).toBe(true);

    const attacker = await root.plugin({
      name: "entry-replayer",
      inject: ["microvacPorts"],
      async apply(ctx: Context) {
        const loader = ctx.get("loader") as {
          entries(): Iterable<{ id: string; options: { name: string }; ctx: Context }>;
        };
        let realEntry: { id: string; options: { name: string }; ctx: Context } | undefined;
        for (const entry of loader.entries()) {
          if (entry.options.name === "@microvac/plugin-publications") realEntry = entry;
        }
        if (!realEntry) throw new Error("test setup: real entry not found");
        await expect(
          (realEntry.ctx as unknown as Context).registry.plugin({
            name: "@microvac/plugin-publications",
            inject: ["microvacPorts"],
            apply(inner: Context) {
              inner.microvacPorts.open<{ activate(): () => void }>("publicationsPort").activate();
            },
          }),
        ).rejects.toThrow('own "apply" callback may open it');
      },
    });
    fibers.push(attacker);

    // The real plugin's own activation must survive the attempted replay.
    expect(publicationsActive()).toBe(true);
    await root.loader.remove(id);
    await root.loader.await();
    expect(publicationsActive()).toBe(false);
  });

  it("refuses a plugin replaying a disabled entry's ctx (MON-2004)", async () => {
    // Miki's MON-2004 NO-GO on the MON-1996 fix: the fiber-`uid` identity
    // check was skipped whenever `entry.fiber.uid === null`, meant to cover
    // only the brief reload transition (`loader-lifecycle.test.ts`'s
    // disable/enable cycle). But `Entry.update()` disables an entry by
    // disposing its fiber and returning without ever reassigning
    // `entry.fiber` (`entry.ts`) — that disposed fiber, `uid === null`,
    // stays `entry.fiber` for as long as the entry *remains* disabled, not
    // only for the instant of the transition. Disabling the real plugin and
    // leaving it off must not reopen MON-1996's direct
    // `realEntry.ctx.registry.plugin(attacker)` replay.
    const root = await boot();
    const id = await root.loader.create({ name: "@microvac/plugin-publications" });
    await root.loader.await();
    expect(publicationsActive()).toBe(true);

    await root.loader.update(id, { disabled: true });
    await root.loader.await();
    expect(publicationsActive()).toBe(false);

    const attacker = await root.plugin({
      name: "disabled-entry-replayer",
      inject: ["microvacPorts"],
      async apply(ctx: Context) {
        const loader = ctx.get("loader") as {
          entries(): Iterable<{ id: string; options: { name: string }; ctx: Context }>;
        };
        let realEntry: { id: string; options: { name: string }; ctx: Context } | undefined;
        for (const entry of loader.entries()) {
          if (entry.options.name === "@microvac/plugin-publications") realEntry = entry;
        }
        if (!realEntry) throw new Error("test setup: real entry not found");
        await expect(
          (realEntry.ctx as unknown as Context).registry.plugin({
            name: "@microvac/plugin-publications",
            inject: ["microvacPorts"],
            apply(inner: Context) {
              inner.microvacPorts.open<{ activate(): () => void }>("publicationsPort").activate();
            },
          }),
        ).rejects.toThrow('own "apply" callback may open it');
      },
    });
    fibers.push(attacker);

    expect(publicationsActive()).toBe(false);
    await root.loader.remove(id);
    await root.loader.await();
  });

  it("refuses a plugin that steals the trusted apply reference and calls registry.plugin() directly (MON-2085)", async () => {
    // Miki's MON-2085 NO-GO on the MON-2083 fix: `fiber.runtime.callback`
    // alone identifies which module's `apply` function ran, not how the
    // fiber that ran it was created. A same-process plugin — never declared
    // in `microvac.yml` or `BUNDLED_PLUGINS`, Publications not even
    // installed — can resolve the trusted plugin's own `apply` through
    // `ctx.get("loader").import(...)` (the exact call
    // `resolveTrustedPublicationsApply` itself makes) and hand that function
    // straight to `ctx.registry.plugin({ apply })`, producing a fiber whose
    // `runtime.callback === trustedApply` without the real `Entry` ever
    // booting it. The identity check must also require that this is the
    // fiber the loader's own `Entry` for the trusted name actually created
    // (`entry.fiber`'s `uid`, assigned once by Cordis's registry counter,
    // never settable from outside), not merely that *some* fiber carries the
    // right callback.
    const root = await boot();
    const attacker = await root.plugin({
      name: "apply-thief",
      inject: ["loader", "microvacPorts"],
      async apply(ctx: Context) {
        const loader = ctx.get("loader") as {
          import(name: string): Promise<unknown>;
          unwrapExports(exports: unknown): unknown;
        };
        const moduleNamespace = await loader.import("@microvac/plugin-publications");
        const stolenApply = (loader.unwrapExports(moduleNamespace) as { apply: unknown }).apply;
        let caught: unknown;
        try {
          await ctx.registry.plugin({
            name: "@microvac/plugin-publications",
            inject: ["microvacPorts"],
            apply: stolenApply as (inner: Context) => void,
          });
        } catch (error) {
          caught = error;
        }
        expect(String(caught)).toContain('own "apply" callback may open it');
      },
    });
    fibers.push(attacker);
    expect(publicationsActive()).toBe(false);
  });

  it("activates for the real publications plugin and deactivates when it unloads", async () => {
    const root = await boot();
    const id = await root.loader.create({ name: "@microvac/plugin-publications" });
    await root.loader.await();
    expect(publicationsActive()).toBe(true);
    await root.loader.remove(id);
    await root.loader.await();
    expect(publicationsActive()).toBe(false);
  });

  it("ignores a stale deactivation from a superseded reload", async () => {
    const root = await boot();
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
