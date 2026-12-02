import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nodePluginProbe, PluginStartError } from "./probe.js";

describe("nodePluginProbe", () => {
  let dir: string;

  const plugin = async (name: string, source: string) => {
    const root = path.join(dir, "node_modules", name);
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, "package.json"), JSON.stringify({ name, version: "1.0.0", type: "module", main: "index.js" }));
    await writeFile(path.join(root, "index.js"), source);
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "microvac-probe-"));
    await plugin("good-plugin", "export default { name: 'good', apply(ctx, config) { if (config.port !== 8080) throw new Error('no port'); } };\n");
    await plugin("crashing-plugin", "export default { name: 'crash', apply() { throw new TypeError('cannot read the token'); } };\n");
    await plugin("broken-import", "import 'missing-dependency-of-the-plugin';\nexport default { apply() {} };\n");
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("passes a plugin that starts with the entry's config", async () => {
    await expect(nodePluginProbe(dir)("good-plugin", { port: 8080 })).resolves.toBeUndefined();
  });

  it("reports the error of a plugin that throws while starting", async () => {
    const probe = nodePluginProbe(dir)("crashing-plugin", {});
    await expect(probe).rejects.toBeInstanceOf(PluginStartError);
    await expect(probe).rejects.toThrow("crashing-plugin does not start: TypeError: cannot read the token");
  });

  it("reports a plugin whose config the plugin refuses, and one that cannot be imported", async () => {
    await expect(nodePluginProbe(dir)("good-plugin", { port: 1 })).rejects.toThrow(/no port/);
    await expect(nodePluginProbe(dir)("broken-import", {})).rejects.toThrow(/missing-dependency-of-the-plugin/);
  });
});
