import { describe, expect, it } from "vitest";
import type { MicrovacAvailableBundledPlugin, PluginRecord } from "@paperclipai/shared";
import { installedRows } from "./installed";

describe("installedRows", () => {
  it("ranks local-folder isolated plugins and adapters as custom, and skips uninstalled ones", () => {
    const local = { id: "a", packageName: "@paperclipai/plugin-x", version: "1.0.0", status: "ready", packagePath: "/srv/x", manifestJson: null } as unknown as PluginRecord;
    const official = { ...local, id: "b", packagePath: null } as PluginRecord;
    const gone = { ...official, id: "c", status: "uninstalled" } as PluginRecord;
    const rows = installedRows({
      microvac: [],
      isolated: [local, official, gone],
      adapters: [{ type: "t", label: "T", source: "external", isLocalPath: true, loaded: false, disabled: false } as never],
    });
    expect(rows.map((row) => [row.key, row.trustLevel, row.status])).toEqual([
      ["isolated:a", "custom", "Running"],
      ["isolated:b", "official-paperclip", "Running"],
      ["adapter:t", "custom", "Not loaded"],
    ]);
    expect(rows[0].name).toBe("X");
    expect(rows.every((row) => row.bundledName === null)).toBe(true);
  });

  it("lists a bundled plugin not yet in microvac.yml as Not enabled, with its package name for the toggle", () => {
    const bundled: MicrovacAvailableBundledPlugin = {
      name: "@microvac/plugin-wayfinder", displayName: "Wayfinder", description: "Guided initiatives", version: "0.2.0-rc.7",
    };
    const rows = installedRows({ microvac: [], availableBundled: [bundled] });
    expect(rows).toEqual([{
      key: "bundled:@microvac/plugin-wayfinder",
      kind: "microvac",
      name: "Wayfinder",
      packageName: "@microvac/plugin-wayfinder",
      description: "Guided initiatives",
      version: "0.2.0-rc.7",
      trustLevel: "internal",
      status: "Not enabled",
      failing: false,
      href: null,
      bundledName: "@microvac/plugin-wayfinder",
      disabled: null,
      toggleId: null,
    }]);
  });

  it("carries a disabled flag and toggle id for every kind that can be toggled in place", () => {
    const microvac = { id: "m", name: "@microvac/plugin-sales", displayName: "Sales", description: null, version: "1.0.0", trustLevel: "internal", state: "running", disabled: false, config: {}, secretsSet: [], schema: null, restartRequired: false, source: "bundled", integrity: null, lastError: null } as never;
    const isolated = { id: "i", packageName: "@paperclipai/plugin-x", version: "1.0.0", status: "disabled", packagePath: null, manifestJson: null } as unknown as PluginRecord;
    const adapter = { type: "slack", label: "Slack", source: "external", isLocalPath: false, loaded: true, disabled: true } as never;
    const rows = installedRows({ microvac: [microvac], isolated: [isolated], adapters: [adapter] });
    expect(rows.map((row) => [row.key, row.disabled, row.toggleId])).toEqual([
      ["microvac:m", false, "m"],
      ["isolated:i", true, "i"],
      ["adapter:slack", true, "slack"],
    ]);
  });
});
