/**
 * Regression test for MON-1235.
 *
 * `enable()` used to reject plugins sitting in the `installed` status (a
 * freshly-installed plugin that was never activated), even though the
 * Plugin Manager UI shows an "Enable" button for any non-`ready` plugin,
 * `installed` included. Clicking it threw a 400 and the plugin could never
 * be turned on from the list. `enable()` must accept `installed` the same
 * way it already accepts `disabled`, `error`, and `upgrade_pending`.
 */
import { describe, expect, it, vi } from "vitest";

const mockRegistry = vi.hoisted(() => ({
  getById: vi.fn(),
  getByKey: vi.fn(),
  update: vi.fn(),
  updateStatus: vi.fn(),
  upsertConfig: vi.fn(),
  getConfig: vi.fn(),
  list: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("../services/plugin-registry.js", () => ({
  pluginRegistryService: () => mockRegistry,
}));

import { pluginLifecycleManager } from "../services/plugin-lifecycle.js";
import type { PluginLoader } from "../services/plugin-loader.js";

function makePlugin(status: string) {
  return {
    id: "plugin-1",
    pluginKey: "example.plugin",
    status,
    manifestJson: { id: "example.plugin", capabilities: [] },
    packageName: "@example/plugin",
    version: "1.0.0",
    packagePath: "/tmp/example-plugin",
  };
}

function makeLoaderStub(): Partial<PluginLoader> {
  return {
    hasRuntimeServices: vi.fn().mockReturnValue(false) as PluginLoader["hasRuntimeServices"],
    loadSingle: vi.fn() as PluginLoader["loadSingle"],
    unloadSingle: vi.fn().mockResolvedValue(undefined) as PluginLoader["unloadSingle"],
  };
}

describe("pluginLifecycleManager.enable", () => {
  it.each(["installed", "disabled", "error", "upgrade_pending"])(
    "allows enabling a plugin from the '%s' status",
    async (status) => {
      const plugin = makePlugin(status);
      mockRegistry.getById.mockResolvedValue(plugin);
      mockRegistry.updateStatus.mockResolvedValue({ ...plugin, status: "ready" });

      const lifecycle = pluginLifecycleManager({} as never, { loader: makeLoaderStub() as PluginLoader });

      await expect(lifecycle.enable(plugin.id)).resolves.toMatchObject({ status: "ready" });
      expect(mockRegistry.updateStatus).toHaveBeenCalledWith(plugin.id, { status: "ready", lastError: null });
    },
  );

  it("rejects enabling a plugin that is already ready", async () => {
    const plugin = makePlugin("ready");
    mockRegistry.getById.mockResolvedValue(plugin);

    const lifecycle = pluginLifecycleManager({} as never, { loader: makeLoaderStub() as PluginLoader });

    await expect(lifecycle.enable(plugin.id)).rejects.toThrow(/Cannot enable plugin in status 'ready'/);
  });
});
