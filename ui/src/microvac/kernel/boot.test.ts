// @vitest-environment node
import { Context, Service } from "@deepseek-ai/cordis";
import { MICROVAC_PLUGIN_SETTINGS_SLOT } from "@paperclipai/shared";
import { describe, expect, it, vi } from "vitest";
import { bootBrowserKernel, type BrowserKernelWindow } from "./boot";
import { loadBundleFromSiteRoot } from "./site-root";
import { applyHook } from "./hooks";
import { clientPluginFailure } from "./failures";
import { pageOccupant } from "../pages/registry";
import { microvacUi } from "../ui-module";
import { platformModules } from "./static-modules";

class FakeRenderer extends Service {
  mounted: unknown[] = [];
  constructor(ctx: Context) {
    super(ctx, "uiRenderer");
  }
  mount(container: unknown) {
    this.mounted.push(container);
    return () => {
      this.mounted = this.mounted.filter((item) => item !== container);
    };
  }
}

function fakeWindow(rows: string[], plugins: Record<string, unknown>) {
  const manifest = { plugins: rows.map((id) => ({ id, immediately: true })) };
  const create = vi.fn((options: { staticModules: readonly { id: string }[] }) => ({
    manifest,
    staticModules: options.staticModules,
    prefetch: vi.fn(async () => {}),
    importError: (name: string) =>
      plugins[name] instanceof Error
        ? plugins[name]
        : name in plugins
          ? undefined
          : new Error(`${name} is not a row in the boot graph`),
    dispose: vi.fn(async () => {}),
    entries: {
      async start(loader: { create(options: { name: string }): Promise<unknown> }) {
        for (const row of rows) await loader.create({ name: row });
      },
      async sync() {
        // Exercised by the dedicated syncGraph tests below with a richer fake.
      },
    },
    async import(name: string) {
      if (plugins[name] instanceof Error) throw plugins[name];
      // A real `ClientModuleSystem.import` only resolves a graph row the Host
      // actually served this page; an id this fake was never given is not a
      // row in the boot graph, same as production (dsh-client-modules).
      if (!(name in plugins)) throw new Error(`${name} is not a row in the boot graph`);
      return plugins[name];
    },
  }));
  const win: BrowserKernelWindow = {
    location: { origin: "http://kernel.test" },
    __DSH_BOOT__: { raw: true },
    __ModuleLoader__: { create } as never,
  };
  return { win, create };
}

describe("bootBrowserKernel", () => {
  it("does nothing when the page was not served by a kernel", async () => {
    expect(await bootBrowserKernel({ win: { location: { origin: "http://kernel.test" } }, container: {} as HTMLElement })).toBeUndefined();
  });

  it("creates the module system from the served boot graph with the platform modules", async () => {
    const { win, create } = fakeWindow([], {});
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    expect(create).toHaveBeenCalledOnce();
    const options = create.mock.calls[0]![0] as {
      boot: unknown;
      staticModules: readonly { id: string }[];
      loadBundle?: unknown;
      resolveAsset?: (reference: string) => string;
    };
    // Bundle and asset references are document-relative; the SPA's deep routes must not re-base them.
    expect(options.loadBundle).toBe(loadBundleFromSiteRoot);
    expect(options.resolveAsset?.("plugins/@a/b/assets/x.svg")).toBe("http://kernel.test/plugins/@a/b/assets/x.svg");
    expect(options.boot).toEqual({ raw: true });
    expect(options.staticModules.map((row) => row.id)).toEqual(platformModules().map((row) => row.id));
    await kernel!.dispose();
  });

  it("activates every served client plugin and mounts the renderer into the container", async () => {
    const { win } = fakeWindow(["renderer"], { renderer: FakeRenderer });
    const container = { id: "microvac-kernel" } as unknown as HTMLElement;
    const kernel = await bootBrowserKernel({ win, container });
    const renderer = kernel!.ctx.get("uiRenderer") as FakeRenderer;
    expect(renderer.mounted).toEqual([container]);
    await kernel!.dispose();
    expect(renderer.mounted).toEqual([]);
  });

  it("gives client plugins the UI hook points, and drops their handlers on dispose", async () => {
    const plugin = {
      name: "unassigned",
      inject: ["hooks"],
      apply(ctx: Context) {
        ctx.hooks.register("issue/default-assignee", () => "");
      },
    };
    const { win } = fakeWindow(["unassigned"], { unassigned: plugin });
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    expect(applyHook("issue/default-assignee", "agent:a", { recent: "agent:a", primary: "" })).toBe("");
    await kernel!.dispose();
    expect(applyHook("issue/default-assignee", "agent:a", { recent: "agent:a", primary: "" })).toBe("agent:a");
  });

  it("keeps the kernel available when a client plugin fails, and reports why", async () => {
    const failing = { apply: () => { throw new Error("boom"); } };
    const working = { name: "working", inject: ["hooks"], apply(ctx: Context) {
      ctx.hooks.register("issue/default-assignee", () => "agent:working");
    } };
    const { win } = fakeWindow(["working", "broken"], { working, broken: failing });
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    expect(kernel).toBeDefined();
    expect(clientPluginFailure("broken")).toBe("apply failed: boom");
    expect(applyHook("issue/default-assignee", "agent:a", { recent: "agent:a", primary: "" })).toBe("agent:working");
    await kernel!.dispose();
    expect(applyHook("issue/default-assignee", "agent:a", { recent: "agent:a", primary: "" })).toBe("agent:a");
  });

  it("gives client plugins the page slots, and empties a slot when its plugin leaves", async () => {
    const Page = () => null;
    const plugin = {
      name: "native",
      inject: ["pages"],
      apply(ctx: Context) {
        ctx.pages.provide("decisions", { id: "native", component: Page });
      },
    };
    const { win } = fakeWindow(["native"], { native: plugin });
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    expect(pageOccupant("decisions")?.component).toBe(Page);
    expect(clientPluginFailure("native")).toBeUndefined();
    await kernel!.dispose();
    expect(pageOccupant("decisions")).toBeUndefined();
  });

  it("records a plugin needing a Microvac UI this page cannot satisfy, for the settings screen", async () => {
    let refusal: unknown;
    try {
      microvacUi.requireVersion("^99.0.0", "future");
    } catch (error) {
      refusal = error;
    }
    const { win } = fakeWindow(["future"], { future: refusal });
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    expect(clientPluginFailure("future")).toMatch(/import failed \(future needs Microvac UI \^99\.0\.0; this page provides /);
    await kernel!.dispose();
  });

  it("reconciles: starts a newly served plugin and stops one no longer served, without disposing the kernel", async () => {
    const started: string[] = [];
    const stopped: string[] = [];
    function trackingPlugin(name: string) {
      return {
        name,
        inject: ["hooks"],
        apply(ctx: Context) {
          started.push(name);
          ctx.hooks.register("issue/default-assignee", () => `agent:${name}`);
          ctx.effect(() => () => stopped.push(name));
        },
      };
    }
    const { win } = fakeWindow(["a", "b"], { a: trackingPlugin("a"), b: trackingPlugin("b"), c: trackingPlugin("c") });
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    expect(started).toEqual(["a", "b"]);

    await kernel!.reconcile({ plugins: [{ id: "b" }, { id: "c" }] });

    expect(stopped).toEqual(["a"]);
    expect(started).toEqual(["a", "b", "c"]);
    expect(clientPluginFailure("a")).toBeUndefined();
    expect(clientPluginFailure("c")).toBeUndefined();

    // Reconciling again with the same set changes nothing (idempotent, no restart).
    started.length = 0;
    stopped.length = 0;
    await kernel!.reconcile({ plugins: [{ id: "b" }, { id: "c" }] });
    expect(started).toEqual([]);
    expect(stopped).toEqual([]);

    await kernel!.dispose();
  });

  it("reconciling to an id this tab's boot graph never served reports a failure, not a silent success", async () => {
    // A cross-tab signal that carries only ids (no graph rows: module URLs,
    // revisions, dependencies) cannot make this tab's module system materialize
    // a package it was never served, exactly like an unknown id in the real
    // `ClientModuleSystem.import` ("not a row in the boot graph"). `reconcile`
    // must surface that as a reported failure, the same as any other entry
    // that fails to activate, never as a silent success for an inert plugin.
    // See docs/microvac/browser-kernel.md "Cross-tab plugin lifecycle sync".
    const { win } = fakeWindow(["a"], { a: { name: "a", apply() {} } });
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    await kernel!.reconcile({ plugins: [{ id: "a" }, { id: "never-served" }] });
    expect(clientPluginFailure("a")).toBeUndefined();
    expect(clientPluginFailure("never-served")).toMatch(/import failed \(never-served is not a row in the boot graph\)/);
    await kernel!.dispose();
  });

  it("reconciles a plugin that fails to start and reports it, keeping the kernel usable", async () => {
    const { win } = fakeWindow(["a"], { a: { name: "a", apply() {} }, broken: new Error("boom") });
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    await kernel!.reconcile({ plugins: [{ id: "broken" }] });
    expect(clientPluginFailure("a")).toBeUndefined();
    expect(clientPluginFailure("broken")).toMatch(/import failed \(boom\)/);
    await kernel!.dispose();
  });

  it("syncGraph applies a freshly fetched Host graph through ClientEntries.sync, unlike ids-only reconcile", async () => {
    // Unlike the fake `entries.start` used elsewhere, this fake's `sync`
    // materializes a graph row this tab was never served at boot — exactly
    // the case ids-only `reconcile` cannot handle (see the test above it).
    const graphPlugins: Record<string, unknown> = { renderer: FakeRenderer };
    let syncedGraph: unknown;
    let loaderRef: { create(options: { name: string }): Promise<unknown> } | undefined;
    const create = vi.fn((options: { staticModules: readonly { id: string }[] }) => ({
      manifest: { plugins: [{ id: "renderer", immediately: true }] },
      staticModules: options.staticModules,
      prefetch: vi.fn(async () => {}),
      importError: (name: string) => (name in graphPlugins ? undefined : new Error(`${name} is not a row in the boot graph`)),
      dispose: vi.fn(async () => {}),
      entries: {
        async start(loader: { create(options: { name: string }): Promise<unknown> }) {
          await loader.create({ name: "renderer" });
        },
        async sync(graph: unknown) {
          syncedGraph = graph;
          const rows = (graph as { plugins: { id: string }[] }).plugins;
          for (const row of rows) {
            graphPlugins[row.id] ??= { name: row.id, apply() {} };
            await loaderRef?.create({ name: row.id });
          }
        },
      },
      async import(name: string) {
        if (!(name in graphPlugins)) throw new Error(`${name} is not a row in the boot graph`);
        return graphPlugins[name];
      },
    }));
    const win: BrowserKernelWindow = {
      location: { origin: "http://kernel.test" },
      __DSH_BOOT__: { raw: true },
      __ModuleLoader__: { create } as never,
    };
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    loaderRef = kernel!.ctx.loader as unknown as { create(options: { name: string }): Promise<unknown> };

    const graph = { release: "r1", plugins: [{ id: "renderer" }, { id: "brand-new" }] };
    await kernel!.syncGraph(graph);

    expect(syncedGraph).toEqual(graph);
    expect(clientPluginFailure("brand-new")).toBeUndefined();
    await kernel!.dispose();
  });

  it("puts Paperclip's slots in the root slot before mounting the renderer", async () => {
    class FakeSlots extends Service {
      names: string[] = [];
      constructor(ctx: Context) {
        super(ctx, "slots");
      }
      register(options: { name: string }) {
        this.names.push(options.name);
        return () => {};
      }
      installScope() {}
    }
    class RendererNeedingRoot extends FakeRenderer {
      static inject = ["slots"];
      override mount(container: unknown) {
        expect((this.ctx.get("slots") as FakeSlots).names).toEqual(["root"]);
        return super.mount(container);
      }
    }
    const { win } = fakeWindow(["slots", "renderer"], { slots: FakeSlots, renderer: RendererNeedingRoot });
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    expect((kernel!.ctx.get("uiRenderer") as FakeRenderer).mounted).toHaveLength(1);
    await kernel!.dispose();
  });

  it("declares Microvac's own slots before a client plugin registers into them", async () => {
    // Like dsh-client-ui-slots: a slot exists once a parent entry's children table declares it.
    class DeclaringSlots extends Service {
      declared = new Set(["root"]);
      occupants: string[] = [];
      constructor(ctx: Context) {
        super(ctx, "slots");
      }
      register(options: { name: string; id?: string; children?: Record<string, unknown> }) {
        if (!this.declared.has(options.name)) throw new Error(`slot "${options.name}" is not declared`);
        for (const child of Object.keys(options.children ?? {})) this.declared.add(child);
        this.occupants.push(options.name);
        return () => {};
      }
      installScope() {}
    }
    const settingsOccupant = {
      name: "settings-occupant",
      inject: ["slots"],
      apply(ctx: Context) {
        ctx.effect(() => (ctx.get("slots") as DeclaringSlots).register({ name: MICROVAC_PLUGIN_SETTINGS_SLOT, id: "occupant" }));
      },
    };
    const { win } = fakeWindow(["slots", "settings-occupant", "renderer"], {
      slots: DeclaringSlots,
      "settings-occupant": settingsOccupant,
      renderer: FakeRenderer,
    });
    const kernel = await bootBrowserKernel({ win, container: {} as HTMLElement });
    expect(clientPluginFailure("settings-occupant")).toBeUndefined();
    expect((kernel!.ctx.get("slots") as DeclaringSlots).occupants).toEqual(["root", MICROVAC_PLUGIN_SETTINGS_SLOT]);
    await kernel!.dispose();
  });
});
