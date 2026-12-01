// @vitest-environment node
import { Context, Service } from "@deepseek-ai/cordis";
import { describe, expect, it, vi } from "vitest";
import { bootBrowserKernel, type BrowserKernelWindow } from "./boot";
import { loadBundleFromSiteRoot } from "./site-root";
import { applyHook } from "./hooks";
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
    importError: () => undefined,
    dispose: vi.fn(async () => {}),
    entries: {
      async start(loader: { create(options: { name: string }): Promise<unknown> }) {
        for (const row of rows) await loader.create({ name: row });
      },
    },
    async import(name: string) {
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

  it("rejects with the names of the client plugins that did not activate", async () => {
    const failing = { apply: () => { throw new Error("boom"); } };
    const { win } = fakeWindow(["broken"], { broken: failing });
    await expect(bootBrowserKernel({ win, container: {} as HTMLElement })).rejects.toThrow(/broken/);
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
});
