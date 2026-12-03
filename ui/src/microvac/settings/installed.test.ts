import { describe, expect, it } from "vitest";
import type { PluginRecord } from "@paperclipai/shared";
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
  });
});
