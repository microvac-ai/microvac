// @vitest-environment jsdom
// Boots every bundled Microvac client plugin (the committed `lib/client.js` the
// published packages ship) together with the real slot registry, the way a
// Microvac page does. rc.30-rc.33 shipped a task-routing bundle that registered
// its settings panel without an `id`: the registry threw, the kernel stopped,
// and every client plugin page fell back to upstream with no test failing.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Context, Service } from "@deepseek-ai/cordis";
import { describe, expect, it, vi } from "vitest";
import { bootBrowserKernel, type BrowserKernelWindow } from "./boot";
import { clientPluginFailures } from "./failures";
import { platformModules } from "./static-modules";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const packagesDir = path.join(repoRoot, "packages");

/** The client plugins every Microvac page boots first (`BUILTIN_CLIENT_PLUGINS` minus the module system). */
const BUILTIN_BUNDLES = ["@deepseek-ai/dsh-client-ui-slots", "@deepseek-ai/dsh-client-ui-renderer"];

function builtinBundle(name: string): string {
  const fromServer = createRequire(path.join(repoRoot, "server/package.json"));
  return path.join(path.dirname(fromServer.resolve(`${name}/package.json`)), "lib/client.js");
}

/** Every package under packages/ that ships a committed client bundle. */
function microvacBundles(): string[] {
  return readdirSync(packagesDir)
    .map((dir) => path.join(packagesDir, dir))
    .filter((dir) => existsSync(path.join(dir, "lib/client.js")) && existsSync(path.join(dir, "package.json")))
    .map((dir) => path.join(dir, "lib/client.js"));
}

/**
 * Runs the bundles like the page's module system: each `__ModuleLoader__.load`
 * row's factory gets a `require` serving the platform modules and the bundles
 * loaded before it (`<id>` and `<id>/client`). Returns plugin id → exports, in order.
 */
function loadBundles(files: string[]): Record<string, unknown> {
  const modules = new Map(platformModules().map((row) => [row.id, row.factory()]));
  const require = (id: string) => {
    if (!modules.has(id)) throw new Error(`client bundle requires ${id}, which the page does not provide`);
    return modules.get(id);
  };
  const plugins: Record<string, unknown> = {};
  for (const file of files) {
    const rows: { id: string; factory: (req: typeof require) => unknown }[] = [];
    // Page globals (queueMicrotask, timers...) stay visible, like a <script> in the page.
    new Function("window", readFileSync(file, "utf8"))({ __ModuleLoader__: { load: (row: never) => rows.push(row) } });
    expect(rows, `${file} must call __ModuleLoader__.load once`).toHaveLength(1);
    const { id, factory } = rows[0]!;
    plugins[id] = factory(require);
    modules.set(id, plugins[id]).set(`${id}/client`, plugins[id]);
  }
  return plugins;
}

/** The `modules` service of dsh-client-modules, as far as the renderer uses it before mounting. */
class ModulesStub extends Service {
  constructor(ctx: Context) {
    super(ctx, "modules");
  }
  subscribeModules() {
    return () => {};
  }
  activeRecords() {
    return [];
  }
  resolveAsset(reference: string) {
    return reference;
  }
}

function pageWindow(plugins: Record<string, unknown>): BrowserKernelWindow {
  const rows = Object.keys(plugins);
  return {
    location: { origin: "http://kernel.test" },
    __DSH_BOOT__: {},
    __ModuleLoader__: {
      create: () => ({
        manifest: { plugins: rows.map((id) => ({ id, immediately: true })) },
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
      }),
    } as never,
  };
}

describe("bundled client plugins", () => {
  it("all activate together with the real slot registry", async () => {
    const bundles = microvacBundles();
    expect(bundles.length).toBeGreaterThan(0);
    const plugins = { modules: ModulesStub, ...loadBundles([...BUILTIN_BUNDLES.map(builtinBundle), ...bundles]) };
    const kernel = await bootBrowserKernel({ win: pageWindow(plugins), container: document.createElement("div") });
    expect(Object.fromEntries(clientPluginFailures())).toEqual({});
    await kernel!.dispose();
  });
});
