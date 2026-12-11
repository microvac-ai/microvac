import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkBundledPluginPolicy, readBundledPluginPolicy } from "./bundled-plugin-policy.mjs";

const valid = () => ({
  packages: [{ dir: "packages/microvac-example", name: "@microvac/plugin-example", private: false }],
  published: [{ name: "@microvac/plugin-example", dir: "packages/microvac-example" }],
  dependencies: { "@microvac/plugin-example": "workspace:*" },
  bundled: ["@microvac/plugin-example"],
  misplaced: [],
});

test("bundled Microvac plugins must be public, published, installed and resolvable", () => {
  assert.deepEqual(checkBundledPluginPolicy(valid()), []);
  for (const [field, change, expected] of [
    ["private", (v) => { v.packages[0].private = true; }, /private/],
    ["publish", (v) => { v.published = []; }, /publish/],
    ["dependency", (v) => { v.dependencies = {}; }, /dependencies/],
    ["resolution", (v) => { v.bundled = []; }, /BUNDLED_PLUGINS/],
    ["location", (v) => { v.misplaced = ["packages/plugins/microvac-example"]; }, /packages\/plugins/],
  ]) {
    const input = valid();
    change(input);
    assert.match(checkBundledPluginPolicy(input).join("\n"), expected, field);
  }
});

test("a published package with the same name at another path does not satisfy the policy", () => {
  const input = valid();
  input.published = [{ name: "@microvac/plugin-example", dir: "packages/another-example" }];
  assert.match(checkBundledPluginPolicy(input).join("\n"), /not published/);
});

test("discovers misplaced scoped plugins from package manifests", (t) => {
  const root = mkdtempSync(join(tmpdir(), "bundled-plugin-policy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const misplaced = join(root, "packages/plugins/plugin-example");
  mkdirSync(misplaced, { recursive: true });
  mkdirSync(join(root, "server/src/microvac/kernel"), { recursive: true });
  writeFileSync(join(misplaced, "package.json"), JSON.stringify({ name: "@microvac/plugin-example" }));
  writeFileSync(join(root, "server/package.json"), JSON.stringify({ dependencies: {} }));
  writeFileSync(join(root, "server/src/microvac/kernel/bundled-plugins.ts"), 'export const BUNDLED_PLUGINS: readonly string[] = [];');
  assert.deepEqual(readBundledPluginPolicy(root).misplaced, ["packages/plugins/plugin-example"]);
});

test("the repository satisfies the bundled plugin policy", () => {
  assert.deepEqual(checkBundledPluginPolicy(readBundledPluginPolicy()), []);
});
