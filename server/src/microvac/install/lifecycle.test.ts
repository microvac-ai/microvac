import { describe, expect, it, vi } from "vitest";
import type { MicrovacPluginSettings } from "@paperclipai/shared";
import type { PluginPackageInfo } from "./installer.js";
import { changePluginVersion, PluginLifecycleError, removePlugin } from "./lifecycle.js";
import { PluginStartError } from "./probe.js";

function entry(overrides: Partial<MicrovacPluginSettings> = {}): MicrovacPluginSettings {
  return {
    id: "ci", name: "@acme/cordis-ci", displayName: "Cordis ci", description: null, version: "1.0.0", source: "npm",
    trustLevel: "custom", integrity: "sha512-old", lastError: null, disabled: false, restartRequired: false,
    state: "running", schema: null, config: { token: "" }, secretsSet: [], ...overrides,
  };
}

function fakes(plugins: MicrovacPluginSettings[], installed: Record<string, string> = { "@acme/cordis-ci": "1.0.0" }) {
  const list = [...plugins];
  const settings = {
    get: vi.fn((id: string) => list.find((plugin) => plugin.id === id)!),
    list: vi.fn(() => list),
    remove: vi.fn(async (id: string) => list.splice(list.findIndex((plugin) => plugin.id === id), 1)[0]),
    runtimeConfig: vi.fn(() => ({ token: "secret" })),
    markRestartRequired: vi.fn(),
  };
  const installer = {
    install: vi.fn(async (name: string, version: string): Promise<PluginPackageInfo> => {
      installed[name] = version;
      return { name, version, description: null, integrity: "sha512-new", installScripts: [], ecosystem: "custom", attestationsUrl: null };
    }),
    restore: vi.fn(async (name: string, version: string) => {
      installed[name] = version;
    }),
    uninstall: vi.fn(async (name: string) => {
      delete installed[name];
    }),
    installedVersion: vi.fn(async (name: string) => installed[name] ?? null),
  };
  return { settings, installer, installed };
}

describe("removePlugin", () => {
  it("drops the entry and its npm package", async () => {
    const { settings, installer, installed } = fakes([entry()]);
    expect(await removePlugin(settings, installer, "ci")).toEqual({ plugin: entry(), packageRemoved: true });
    expect(installer.uninstall).toHaveBeenCalledWith("@acme/cordis-ci");
    expect(installed).toEqual({});
  });

  it("keeps a package Microvac ships, and one another entry still loads", async () => {
    const bundled = entry({ id: "defaults", name: "@microvac/plugin-issue-defaults", source: "bundled" });
    const shipped = fakes([bundled], {});
    expect((await removePlugin(shipped.settings, shipped.installer, "defaults")).packageRemoved).toBe(false);
    const shared = fakes([entry(), entry({ id: "ci-2" })]);
    expect((await removePlugin(shared.settings, shared.installer, "ci")).packageRemoved).toBe(false);
    expect(shipped.installer.uninstall).not.toHaveBeenCalled();
    expect(shared.installer.uninstall).not.toHaveBeenCalled();
  });
});

describe("changePluginVersion", () => {
  it("installs the reviewed version, checks it starts with the running config and flags the restart", async () => {
    const { settings, installer, installed } = fakes([entry()]);
    const probe = vi.fn(async () => {});
    const change = await changePluginVersion(settings, installer, probe, "ci", "2.0.0", "sha512-new");
    expect(change.from).toBe("1.0.0");
    expect(installer.install).toHaveBeenCalledWith("@acme/cordis-ci", "2.0.0", "sha512-new");
    expect(probe).toHaveBeenCalledWith("@acme/cordis-ci", { token: "secret" });
    expect(settings.markRestartRequired).toHaveBeenCalledWith("ci");
    expect(installed["@acme/cordis-ci"]).toBe("2.0.0");
  });

  it("goes back to the previous version when the new one does not start", async () => {
    const { settings, installer, installed } = fakes([entry()]);
    const probe = vi.fn(async () => {
      throw new PluginStartError("@acme/cordis-ci does not start: Error: boom");
    });
    const change = changePluginVersion(settings, installer, probe, "ci", "2.0.0", "sha512-new");
    await expect(change).rejects.toMatchObject({ code: "version_rolled_back" });
    await expect(change).rejects.toThrow("@acme/cordis-ci@2.0.0 was not kept, back on 1.0.0. @acme/cordis-ci does not start: Error: boom");
    expect(installer.restore).toHaveBeenCalledWith("@acme/cordis-ci", "1.0.0");
    expect(installed["@acme/cordis-ci"]).toBe("1.0.0");
    expect(settings.markRestartRequired).not.toHaveBeenCalled();
  });

  it("says when the previous version cannot be installed back either", async () => {
    const { settings, installer } = fakes([entry()]);
    installer.restore.mockRejectedValueOnce(new Error("npm could not install @acme/cordis-ci@1.0.0: ETIMEDOUT"));
    const probe = async () => {
      throw new PluginStartError("@acme/cordis-ci does not start: Error: boom");
    };
    await expect(changePluginVersion(settings, installer, probe, "ci", "2.0.0", "x")).rejects.toThrow(
      /and 1\.0\.0 could not be installed back: npm could not install @acme\/cordis-ci@1\.0\.0: ETIMEDOUT/,
    );
  });

  it("refuses packages Microvac ships, missing packages and the same version, before installing anything", async () => {
    const cases: [MicrovacPluginSettings, Record<string, string>, string, PluginLifecycleError["code"]][] = [
      [entry({ source: "bundled" }), {}, "2.0.0", "ships_with_microvac"],
      [entry(), {}, "2.0.0", "not_installed"],
      [entry(), { "@acme/cordis-ci": "1.0.0" }, "1.0.0", "same_version"],
    ];
    for (const [plugin, installed, version, code] of cases) {
      const { settings, installer } = fakes([plugin], installed);
      await expect(changePluginVersion(settings, installer, vi.fn(), "ci", version, "x")).rejects.toMatchObject({ code });
      expect(installer.install).not.toHaveBeenCalled();
    }
  });
});
