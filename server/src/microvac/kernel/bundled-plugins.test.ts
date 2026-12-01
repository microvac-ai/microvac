// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { BUNDLED_PLUGINS } from "./bundled-plugins.js";

const PLUGIN_PACKAGE_JSON = "@microvac/plugin-issue-defaults/package.json";

type Resolution = { cjs: string | null; esm: string | null };

/**
 * Resolves specifiers from a data directory in a fresh Node process without
 * NODE_PATH, the way the server runs in production. The test runner's own
 * process cannot be used: pnpm's bin shims put the hoisted workspace packages
 * on NODE_PATH, which `require.resolve` honours, so the bundled plugins would
 * resolve there without the hook. Both resolutions are probed:
 * `require.resolve` (dsh-client-modules reads the plugin's package.json) and
 * `import.meta.resolve` (the Cordis loader imports the plugin).
 * The hook is registered for the phases listed in `registered` and removed
 * before the next phase that is not.
 */
function resolveInFreshProcess(
  dir: string,
  phases: Record<string, string[]>,
  registered: string[],
): Record<string, Record<string, Resolution>> {
  writeFileSync(path.join(dir, "probe.mjs"), "export const resolve = (specifier) => import.meta.resolve(specifier);\n");
  const moduleUrl = pathToFileURL(path.join(import.meta.dirname, "bundled-plugins.ts")).href;
  const script = `
    import { createRequire } from "node:module";
    import { resolveBundledPlugins } from ${JSON.stringify(moduleUrl)};
    const probe = await import(${JSON.stringify(pathToFileURL(path.join(dir, "probe.mjs")).href)});
    const fromDataDir = createRequire(${JSON.stringify(pathToFileURL(path.join(dir, "microvac.yml")).href)});
    const attempt = (resolve) => { try { return resolve(); } catch { return null; } };
    const registered = new Set(${JSON.stringify(registered)});
    const result = {};
    let dispose;
    for (const [phase, specifiers] of Object.entries(${JSON.stringify(phases)})) {
      if (registered.has(phase)) dispose ??= resolveBundledPlugins();
      else if (dispose) { dispose(); dispose = undefined; }
      result[phase] = Object.fromEntries(specifiers.map((specifier) => [specifier, {
        cjs: attempt(() => fromDataDir.resolve(specifier)),
        esm: attempt(() => probe.resolve(specifier)),
      }]));
    }
    process.stdout.write(JSON.stringify(result));
  `;
  const env = { ...process.env };
  delete env.NODE_PATH;
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { encoding: "utf8", env });
  expect(child.stderr).toBe("");
  expect(child.status).toBe(0);
  return JSON.parse(child.stdout);
}

describe("resolveBundledPlugins", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  function dataDir() {
    const dir = mkdtempSync(path.join(tmpdir(), "microvac-bundled-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  it("lists the plugins Microvac ships", () => {
    expect(BUNDLED_PLUGINS).toContain("@microvac/plugin-issue-defaults");
  });

  it("resolves a bundled plugin from a data directory that has no node_modules", () => {
    const result = resolveInFreshProcess(
      dataDir(),
      { before: [PLUGIN_PACKAGE_JSON], hooked: [PLUGIN_PACKAGE_JSON] },
      ["hooked"],
    );
    expect(result.before[PLUGIN_PACKAGE_JSON]).toEqual({ cjs: null, esm: null });
    const { cjs, esm } = result.hooked[PLUGIN_PACKAGE_JSON];
    expect(cjs).toMatch(/microvac-issue-defaults[\\/]package\.json$/);
    expect(esm).toBe(pathToFileURL(cjs ?? "").href);
  });

  it("leaves every other specifier to Node", () => {
    const unknown = ["@microvac/plugin-unknown", "@microvac/plugin-issue-defaults-extra"];
    const result = resolveInFreshProcess(dataDir(), { hooked: unknown }, ["hooked"]);
    for (const specifier of unknown) {
      expect(result.hooked[specifier]).toEqual({ cjs: null, esm: null });
    }
  });

  it("stops resolving once disposed", () => {
    const result = resolveInFreshProcess(
      dataDir(),
      { hooked: [PLUGIN_PACKAGE_JSON], disposed: [PLUGIN_PACKAGE_JSON] },
      ["hooked"],
    );
    expect(result.hooked[PLUGIN_PACKAGE_JSON].cjs).not.toBeNull();
    expect(result.disposed[PLUGIN_PACKAGE_JSON]).toEqual({ cjs: null, esm: null });
  });
});
