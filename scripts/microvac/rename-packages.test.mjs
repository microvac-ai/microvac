import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { publishName, renamePackageDir, rewritePublishManifest } from "./rename-packages.mjs";

test("maps upstream package names to the Microvac scope", () => {
  assert.equal(publishName("@paperclipai/shared"), "@microvac/shared");
  assert.equal(publishName("@paperclipai/hermes-paperclip-adapter"), "@microvac/hermes-paperclip-adapter");
  assert.equal(publishName("paperclipai"), "@microvac/cli");
  assert.equal(publishName("react"), null);
  assert.equal(publishName("@paperclipaix/other"), null);
});

test("renames a library and aliases its workspace dependencies", () => {
  const pkg = {
    name: "@paperclipai/server",
    version: "1.2.3",
    dependencies: { "@paperclipai/shared": "1.2.3", express: "^5.0.0", paperclipai: "^1.2.3" },
    optionalDependencies: { "@paperclipai/adapter-utils": "~1.2.3" },
    peerDependencies: { "@paperclipai/db": "1.2.3" },
    peerDependenciesMeta: { "@paperclipai/db": { optional: true } },
    repository: { type: "git", url: "https://github.com/paperclipai/paperclip", directory: "server" },
    homepage: "https://github.com/paperclipai/paperclip",
    bugs: { url: "https://github.com/paperclipai/paperclip/issues" },
  };
  const out = rewritePublishManifest(pkg);
  assert.equal(out.name, "@microvac/server");
  assert.deepEqual(out.dependencies, {
    "@paperclipai/shared": "npm:@microvac/shared@1.2.3",
    express: "^5.0.0",
    paperclipai: "npm:@microvac/cli@^1.2.3",
  });
  assert.deepEqual(out.optionalDependencies, { "@paperclipai/adapter-utils": "npm:@microvac/adapter-utils@~1.2.3" });
  assert.deepEqual(out.peerDependencies, { "@paperclipai/db": "npm:@microvac/db@1.2.3" });
  assert.deepEqual(out.peerDependenciesMeta, { "@paperclipai/db": { optional: true } });
  assert.deepEqual(out.repository, { type: "git", url: "https://github.com/microvac-ai/microvac", directory: "server" });
  assert.equal(out.homepage, "https://github.com/microvac-ai/microvac");
  assert.deepEqual(out.bugs, { url: "https://github.com/microvac-ai/microvac/issues" });
  assert.equal(pkg.name, "@paperclipai/server", "input manifest is not mutated");
});

test("publishes the CLI as @microvac/cli with a microvac bin and the paperclipai alias", () => {
  const out = rewritePublishManifest({ name: "paperclipai", version: "1.0.0", bin: { paperclipai: "./dist/index.js" } });
  assert.equal(out.name, "@microvac/cli");
  assert.deepEqual(out.bin, { microvac: "./dist/index.js", paperclipai: "./dist/index.js" });
});

test("keeps the microvac bin a source manifest already declares", () => {
  const bin = { microvac: "./dist/index.js", paperclipai: "./dist/index.js" };
  const out = rewritePublishManifest({ name: "paperclipai", version: "1.0.0", bin });
  assert.deepEqual(out.bin, { microvac: "./dist/index.js", paperclipai: "./dist/index.js" });
});

test("keeps the bins of other packages unchanged", () => {
  const bin = { "paperclip-mcp-server": "./dist/stdio.js" };
  const out = rewritePublishManifest({ name: "@paperclipai/mcp-server", version: "1.0.0", bin });
  assert.deepEqual(out.bin, bin);
});

test("refuses manifests whose workspace ranges are not resolved yet", () => {
  assert.throws(
    () => rewritePublishManifest({ name: "@paperclipai/server", version: "1.0.0", dependencies: { "@paperclipai/shared": "workspace:*" } }),
    /workspace:\* .*@paperclipai\/shared/,
  );
});

test("refuses packages outside the upstream scope", () => {
  assert.throws(() => rewritePublishManifest({ name: "left-pad", version: "1.0.0" }), /not a publishable package/);
});

test("rewrites package.json inside a prepared publish directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "microvac-rename-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@paperclipai/shared", version: "1.0.0" }, null, 2));
    const result = renamePackageDir(dir);
    assert.deepEqual(result, { from: "@paperclipai/shared", to: "@microvac/shared" });
    const written = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    assert.equal(written.name, "@microvac/shared");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("publishes packages already in the Microvac scope under their own name", () => {
  assert.equal(publishName("@microvac/plugin-blocked"), "@microvac/plugin-blocked");
  const out = rewritePublishManifest({
    name: "@microvac/plugin-blocked",
    version: "0.1.0-rc.16",
    dependencies: { "@paperclipai/shared": "0.1.0-rc.16", "@microvac/plugin-bottom-bar": "0.1.0-rc.16", react: "^19.0.0" },
  });
  assert.equal(out.name, "@microvac/plugin-blocked");
  assert.deepEqual(out.dependencies, {
    "@paperclipai/shared": "npm:@microvac/shared@0.1.0-rc.16",
    "@microvac/plugin-bottom-bar": "0.1.0-rc.16",
    react: "^19.0.0",
  });
});
